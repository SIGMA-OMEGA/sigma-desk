import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packageEntry } from './package-files';
import { PI_CLI_NOT_FOUND, resolvePiLaunchSpec } from './pi-launch';
import { discoverLocalModels } from './local-models';

import { piUserQuestion, readQuestionAnswers } from './user-question';
import { terminateChildProcessTree } from './process-utils';
import type { AppStore } from './store';
import type { PermissionMode, PiRuntimeStatus, UserQuestion } from './types';

const PI_IDLE_RELEASE_MS = process.platform === 'win32' ? 3500 : 15000;

const PI_LIVE_PROGRESS_PROMPT = [
  '[Live Progress Narration]',
  'Always respond in the user\'s language (or the language explicitly requested by the user/rules):',
  '1. Opening sentence (MANDATORY on every turn that calls tools): Before your very first tool call, ALWAYS write 1–2 concise sentences stating your plan/approach — never start a turn silently with a tool call.',
  '2. For multi-step work, publish the whole initial checklist with `update_steps` as the first tool call when available. Mark step 1 in_progress and the rest pending. Include preliminary reads, directory checks and setup in the plan and publish it before doing them. Update the active step at each substantive phase change. Use optional `commentary` when visible assistant text is unavailable. Mark completed steps before the final reply.',
  '3. Phase cadence: Stay silent during intermediate tool calls within the same phase. Write 1–2 concise sentences only when transitioning between phases or reporting a key finding.',
].join('\n');

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
  waitForCompaction?: (active: boolean) => void;
  command: string;
}

interface ManagedRuntime {
  threadId: string;
  projectId: string;
  cwd: string;
  sessionFile: string;
  permissionMode: PermissionMode;
  skillsSignature: string;
  pendingQuestions: Map<string, UserQuestion[]>;
  enabledSkillCount: number;
  agentTeamLoaded?: boolean;
  proc: ChildProcessWithoutNullStreams;
  state: PiRuntimeStatus['state'];
  error?: string;
  stderrTail: string[];
  stdoutBuffer: Buffer;
  pending: Map<string, PendingRequest>;
  reqSeq: number;
  idleReleaseTimer?: NodeJS.Timeout;
}

export interface PiEventPayload {
  threadId: string;
  event: Record<string, any>;
}

export interface PiStatusPayload {
  status: PiRuntimeStatus;
}

export interface PiInstallInfo {
  found: boolean;
  version: string | null;
  commandLabel: string;
  resolvedPath: string | null;
  error?: string;
}

export class PiRpcManager {
  private readonly runtimes = new Map<string, ManagedRuntime>();
  private readonly runtimeStarts = new Map<string, Promise<ManagedRuntime>>();
  private discovery?: Promise<{ found: number; added: number; error?: string }>;
  private scanned = false;

  constructor(
    private readonly store: AppStore,
    private readonly onEvent: (payload: PiEventPayload) => void,
    private readonly onStatus: (payload: PiStatusPayload) => void,
    private readonly getBridgeInfo?: () => { url: string; token: string } | null
  ) {}

  public checkInstallation(): PiInstallInfo {
    const settings = this.store.getSettings();
    const spec = resolvePiLaunchSpec(settings.piBinaryPath);
    try {
      if (spec.missing) throw new Error(PI_CLI_NOT_FOUND);
      const out = execFileSync(spec.command, [...spec.prefixArgs, '--version'], {
        encoding: 'utf-8',
        windowsHide: true,
        shell: spec.shell,
        timeout: 6000,
        env: { ...process.env, ...(spec.envExtra ?? {}) },
      }).trim();
      return {
        found: true,
        version: out || 'installed',
        commandLabel: spec.displayLabel,
        resolvedPath: spec.prefixArgs[0] ?? spec.command,
      };
    } catch (err: any) {
      return {
        found: false,
        version: null,
        commandLabel: spec.displayLabel,
        resolvedPath: null,
        error: err?.message || '无法检测到 pi CLI',
      };
    }
  }

  /**
   * When a user explicitly lists models for a provider in ~/.pi/agent/models.json,
   * Pi CLI merges them on top of built-in models for built-in provider IDs (e.g. `minimax`).
   * Filter so the dropdown strictly reflects the models explicitly configured for that provider.
   */
  private filterModelsByModelsJson(models: any[]): any[] {
    if (!Array.isArray(models) || models.length === 0) return models;
    try {
      const piDir =
        process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
      const modelsPath = path.join(piDir, 'models.json');
      if (!fs.existsSync(modelsPath)) return models;
      const parsed = JSON.parse(fs.readFileSync(modelsPath, 'utf-8'));
      const providers = parsed?.providers;
      if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return models;

      const explicitProviderModels = new Map<string, string[]>();
      for (const [pid, cfg] of Object.entries(providers as Record<string, any>)) {
        if (cfg && typeof cfg === 'object' && Array.isArray(cfg.models) && cfg.models.length > 0) {
          const ids = cfg.models
            .map((m: any) => (typeof m?.id === 'string' ? m.id.trim() : ''))
            .filter(Boolean);
          if (ids.length > 0) {
            explicitProviderModels.set(pid, ids);
          }
        }
      }

      if (explicitProviderModels.size === 0) return models;

      const filtered = models.filter((m) => {
        const providerId = typeof m?.provider === 'string' ? m.provider : '';
        const allowed = explicitProviderModels.get(providerId);
        if (!allowed) return true;
        return allowed.includes(String(m?.id ?? '').trim());
      });

      // Preserve configured order for providers with explicit lists
      return filtered.sort((a, b) => {
        if (a?.provider === b?.provider) {
          const allowed = explicitProviderModels.get(String(a?.provider ?? ''));
          if (allowed) {
            return allowed.indexOf(String(a?.id ?? '')) - allowed.indexOf(String(b?.id ?? ''));
          }
        }
        return 0;
      });
    } catch {
      return models;
    }
  }

  public async scanLocalModels(manual = false): Promise<{ found: number; added: number; error?: string }> {
    if (this.discovery && !manual) return this.discovery;
    // A manual scan may include ports just saved while the startup scan was running.
    if (this.discovery && !this.scanned) await this.discovery;
    const settings = this.store.getSettings();
    if (!manual && settings.autoDiscoverLocalModels === false) return { found: 0, added: 0 };
    if (resolvePiLaunchSpec(settings.piBinaryPath).missing) {
      return { found: 0, added: 0, error: '未找到 Pi CLI，请先安装或检查路径' };
    }
    const dir = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
    this.scanned = false;
    this.discovery = discoverLocalModels(dir, undefined, settings.localModelPorts)
      .catch(() => ({ found: 0, added: 0, error: '无法更新 models.json，请检查格式和写入权限' }))
      .finally(() => { this.scanned = true; });
    return this.discovery;
  }

  public async listAvailableModels(): Promise<any[]> {
    await this.scanLocalModels();
    // 1. Prefer querying an already-running ready runtime (instant)
    for (const rt of this.runtimes.values()) {
      if (rt.state === 'ready' && rt.proc.exitCode === null && !rt.proc.killed) {
        try {
          const res = await this.sendCommandInternal(rt, { type: 'get_available_models' }, 8000);
          if (Array.isArray(res?.models)) return this.filterModelsByModelsJson(res.models);
        } catch {
          // fallback below
        }
      }
    }

    // 2. Fallback: quick ephemeral RPC query so Settings works before opening a chat
    const settings = this.store.getSettings();
    const spec = resolvePiLaunchSpec(settings.piBinaryPath);
    if (spec.missing) return [];
    return new Promise<any[]>((resolve) => {
      let settled = false;
      const done = (models: any[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve(models);
      };

      const proc = spawn(
        spec.command,
        [...spec.prefixArgs, '--mode', 'rpc', '--no-session', '--no-extensions', '--no-skills', '--no-mcp'],
        {
          shell: spec.shell,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
          env: { ...process.env, ...(spec.envExtra ?? {}) },
        }
      );

      const timer = setTimeout(() => done([]), 10000);
      let buf = Buffer.alloc(0);

      proc.stdout.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        let idx = buf.indexOf(0x0a);
        while (idx !== -1) {
          let line = buf.subarray(0, idx);
          buf = buf.subarray(idx + 1);
          if (line.length > 0 && line[line.length - 1] === 0x0d) {
            line = line.subarray(0, line.length - 1);
          }
          try {
            const rec = JSON.parse(line.toString('utf-8'));
            if (rec?.type === 'response' && rec?.id === 'list_models') {
              done(
                Array.isArray(rec.data?.models)
                  ? this.filterModelsByModelsJson(rec.data.models)
                  : []
              );
              return;
            }
          } catch {
            // ignore non-json
          }
          idx = buf.indexOf(0x0a);
        }
      });

      proc.on('error', () => done([]));
      proc.on('exit', () => done([]));

      try {
        proc.stdin.write(`${JSON.stringify({ id: 'list_models', type: 'get_available_models' })}\n`);
      } catch {
        done([]);
      }
    });
  }

  public getStatus(threadId: string): PiRuntimeStatus {
    const rt = this.runtimes.get(threadId);
    if (!rt) {
      return {
        threadId,
        state: 'stopped',
        enabledSkillCount: 0,
        stderrTail: [],
      };
    }
    return {
      threadId: rt.threadId,
      state: rt.state,
      error: rt.error,
      pid: rt.proc.pid,
      enabledSkillCount: rt.enabledSkillCount,
      agentTeamLoaded: rt.agentTeamLoaded,
      stderrTail: [...rt.stderrTail],
    };
  }

  private emitStatus(rt: ManagedRuntime): void {
    this.onStatus({
      status: {
        threadId: rt.threadId,
        state: rt.state,
        error: rt.error,
        pid: rt.proc.pid,
        enabledSkillCount: rt.enabledSkillCount,
        agentTeamLoaded: rt.agentTeamLoaded,
        stderrTail: [...rt.stderrTail],
      },
    });
  }

  private computeSkillsArgs(projectId: string): { args: string[]; signature: string; count: number } {
    const enabled = this.store.getEffectiveSkillsForProject(projectId, 'pi');
    // CRITICAL: Always pass --no-skills so existing global skills are NEVER auto-injected.
    // Only universal skills or Pi-targeted skills toggled ON in our app are loaded.
    const args: string[] = ['--no-skills'];
    for (const s of enabled) {
      args.push('--skill', s.path);
    }
    const signature = enabled
      .map((s) => `${s.id}:${s.path}:${s.updatedAt}:${s.cliScope ?? 'all'}:${(s.targetEngines ?? []).join(',')}`)
      .join('|');
    return { args, signature, count: enabled.length };
  }

  private buildCliArgs(
    sessionFile: string,
    permissionMode: PermissionMode,
    projectId: string,
    codeReview?: true,
  ): { args: string[]; skillsSignature: string; enabledSkillCount: number } {
    const settings = this.store.getSettings();
    const args: string[] = ['--mode', 'rpc', '--session', sessionFile];
    if (codeReview) {
      args.push('--tools', 'read,grep,find,ls', '--no-skills', '--no-context-files', '--no-mcp', '--no-extensions');
      return { args, skillsSignature: 'code-review', enabledSkillCount: 0 };
    }

    // Permission / tools mode
    if (permissionMode === 'readonly') {
      args.push('--tools', 'read,grep,find,ls');
    } else if (permissionMode === 'approve') {
      args.push('--approve');
    }

    // Antigravity-style isolated skills
    const skillInfo = this.computeSkillsArgs(projectId);
    args.push(...skillInfo.args);

    if (settings.disableContextFiles) args.push('--no-context-files');
    if (settings.disableMcp) args.push('--no-mcp');
    if (settings.disableExtensions) args.push('--no-extensions');

    const pluginExtensions: string[] = [];
    if (!settings.disableExtensions && permissionMode !== 'readonly') {
      for (const plugin of this.store.getPlugins().filter((item) => item.enabled)) {
        for (const relative of plugin.extensions) {
          try {
            const entry = packageEntry(plugin.path, relative);
            if (fs.statSync(entry).isFile()) pluginExtensions.push(entry);
          } catch {
            // An entry removed from disk should not prevent the session from opening.
          }
        }
      }
    }
    for (const entry of pluginExtensions) args.push('--extension', entry);

    // Built-in Sigma Desk Core extension (update_steps live checklist + self-evolving skills/rules bridge)
    let coreExtLoaded = false;
    if (!settings.disableExtensions) {
      const coreExtPath = path.join(__dirname, 'pi-desk-core-extension.mjs');
      if (fs.existsSync(coreExtPath)) {
        args.push('--extension', coreExtPath);
        coreExtLoaded = true;
      }
    }

    // Built-in Agent Team Collaboration extension
    const roleModels = settings.agentTeamRoleModels ?? {};
    const allowDynamic = settings.agentTeamAllowDynamicModels !== false;
    const roleLines = Object.entries(roleModels)
      .filter(([, m]) => typeof m === 'string' && m.trim())
      .map(([r, m]) => `${r}=${m}`)
      .join(', ');
    const teamExtensionPath = path.join(__dirname, 'pi-team-extension.mjs');
    const loadTeam = settings.agentTeamEnabled && !settings.disableExtensions && permissionMode !== 'readonly'
      && fs.existsSync(teamExtensionPath);
    if (loadTeam) args.push('--extension', teamExtensionPath);
    const teamPrompt = loadTeam
      ? [
          '【智能体团队协作模式已启用】复杂任务可委派给独立子智能体。用户明确要求使用智能体团队时，请实际调用 `agent_team` 委派任务，而不要只描述分工。支持单任务、多智能体并行（tasks）和流水线接力（chain）。',
          roleLines ? `用户预设角色模型：${roleLines}（未指定的角色默认跟随当前会话模型）。` : '',
          allowDynamic
            ? '允许动态多模型协作：你可以在 `agent_team` 的任务项中传入 `model: "provider/model-id"`，为不同子任务动态分配当前已接入的不同模型并行工作。'
            : '请按用户预设的角色模型或当前会话模型调度子智能体，不要自行覆盖 model 字段。',
        ]
          .filter(Boolean)
          .join(' ')
      : '';

    const rulesInfo = this.store.formatRulesPromptForProject(projectId);
    const memoryInfo = this.store.formatMemoryPromptForProject(projectId);
    const mergedPrompt = [
      settings.appendSystemPrompt.trim(),
      PI_LIVE_PROGRESS_PROMPT,
      memoryInfo.text,
      rulesInfo.text,
      teamPrompt,

    ]
      .filter(Boolean)
      .join('\n\n');
    if (mergedPrompt) {
      args.push('--append-system-prompt', mergedPrompt);
    }

    return {
      args,
      skillsSignature: `${skillInfo.signature}|rules:${rulesInfo.signature}|mem:${memoryInfo.signature}|plugins:${JSON.stringify(pluginExtensions)}|core:${coreExtLoaded ? '1' : '0'}|team:${loadTeam ? '1' : '0'}|dyn:${allowDynamic ? '1' : '0'}|roles:${JSON.stringify(roleModels)}`,
      enabledSkillCount: skillInfo.count,
    };
  }

  /**
   * Ensures cross-CLI session files (e.g. threads originally run in Codex or Antigravity
   * and later switched to Pi) have valid `usage.totalTokens` and `usage.cost` objects on
   * every assistant message so Pi CLI never crashes with "Cannot read properties of undefined (reading 'totalTokens')".
   */
  private sanitizeSessionFileForPi(sessionFile: string): void {
    try {
      if (!fs.existsSync(sessionFile)) return;
      const raw = fs.readFileSync(sessionFile, 'utf-8');
      if (!raw.trim()) return;
      const lines = raw.split(/\r?\n/);
      let mutated = false;
      const nextLines = lines.map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        try {
          const obj = JSON.parse(trimmed);
          if (obj?.type === 'message' && obj.message?.role === 'assistant') {
            const msg = obj.message;
            let rowChanged = false;
            // Strip giant base64 image blobs from assistant messages that already reference saved local image files
            // so Pi CLI doesn't inflate contextTokens to 100% on 1-2 image turns while UI still loads local files.
            if (Array.isArray(msg.content)) {
              const textJoined = msg.content
                .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
                .map((b: any) => b.text)
                .join('\n');
              const hasLocalImageRef =
                Boolean(msg.imageUsage) ||
                /[A-Za-z]:[\\/][^\n\r"'<>|*?\t]+?\.(?:png|jpe?g|webp|gif|bmp)/i.test(textJoined);
              if (hasLocalImageRef && msg.content.some((b: any) => b?.type === 'image' && typeof b.data === 'string' && b.data.length > 4096)) {
                msg.content = msg.content.filter(
                  (b: any) => !(b?.type === 'image' && typeof b.data === 'string' && b.data.length > 4096)
                );
                rowChanged = true;
              }
            }
            if (!msg.api) {
              msg.api = 'openai-completions';
              rowChanged = true;
            }
            const u = msg.usage;
            if (!u || typeof u !== 'object') {
              msg.usage = {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              };
              rowChanged = true;
            } else {
              if (typeof u.totalTokens !== 'number') {
                u.input = Number(u.input) || 0;
                u.output = Number(u.output) || 0;
                u.cacheRead = Number(u.cacheRead) || 0;
                u.cacheWrite = Number(u.cacheWrite) || 0;
                u.totalTokens = u.input + u.output + u.cacheRead + u.cacheWrite;
                rowChanged = true;
              }
              if (!u.cost || typeof u.cost !== 'object') {
                u.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
                rowChanged = true;
              }
            }
            if (rowChanged) {
              mutated = true;
              return JSON.stringify(obj);
            }
          }
        } catch {
          // leave malformed line untouched
        }
        return line;
      });
      if (mutated) {
        const tmp = `${sessionFile}.tmp`;
        fs.writeFileSync(tmp, nextLines.join('\n'), 'utf-8');
        fs.renameSync(tmp, sessionFile);
      }
    } catch (err) {
      console.warn('[pi-rpc] failed to sanitize session file for Pi:', err);
    }
  }

  public ensureRuntime(threadId: string, forceRestart = false): Promise<ManagedRuntime> {
    // A settings-triggered reconnect and an incoming prompt must not start two CLIs
    // against the same session file. Recheck the signature after the preceding start.
    const previous = this.runtimeStarts.get(threadId);
    const next = (previous ? previous.catch(() => {}) : Promise.resolve())
      .then(() => this.ensureRuntimeInternal(threadId, forceRestart))
      .finally(() => {
        if (this.runtimeStarts.get(threadId) === next) this.runtimeStarts.delete(threadId);
      });
    this.runtimeStarts.set(threadId, next);
    return next;
  }

  private async ensureRuntimeInternal(threadId: string, forceRestart: boolean): Promise<ManagedRuntime> {
    await this.scanLocalModels();
    const thread = this.store.getThread(threadId);
    if (!thread) {
      throw new Error(`找不到会话: ${threadId}`);
    }
    const project = this.store.getProject(thread.projectId);
    if (!project) {
      throw new Error(`找不到所属项目: ${thread.projectId}`);
    }
    if (!fs.existsSync(project.path)) {
      throw new Error(`项目目录不存在: ${project.path}`);
    }

    const { args, skillsSignature, enabledSkillCount } = this.buildCliArgs(
      thread.sessionFile,
      thread.permissionMode,
      project.id,
      thread.codeReview,
    );

    const existing = this.runtimes.get(threadId);
    if (
      existing &&
      !forceRestart &&
      existing.proc.exitCode === null &&
      !existing.proc.killed &&
      existing.permissionMode === thread.permissionMode &&
      (existing.state === 'streaming' || existing.skillsSignature === skillsSignature)
    ) {
      this.clearIdleRelease(existing);
      return existing;
    }

    if (existing) {
      await this.stopRuntime(threadId);
    }

    // Release idle Pi runtimes from other threads so their Windows folder locks do not linger
    void this.releaseIdleRuntimes(threadId).catch(() => {});

    const settings = this.store.getSettings();
    const spec = resolvePiLaunchSpec(settings.piBinaryPath);
    if (spec.missing) throw new Error(PI_CLI_NOT_FOUND);
    fs.mkdirSync(path.dirname(thread.sessionFile), { recursive: true });
    this.sanitizeSessionFileForPi(thread.sessionFile);

    const bridge = this.getBridgeInfo?.();

    const proc = spawn(spec.command, [...spec.prefixArgs, ...args], {
      cwd: project.path,
      shell: spec.shell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...(spec.envExtra ?? {}),
        PI_DESK_LAUNCH_SPEC: JSON.stringify({
          command: spec.command,
          prefixArgs: spec.prefixArgs,
          envExtra: spec.envExtra ?? {},
        }),
        PI_TEAM_ROLE_MODELS: JSON.stringify(settings.agentTeamRoleModels ?? {}),
        PI_TEAM_ALLOW_DYNAMIC_MODELS:
          settings.agentTeamAllowDynamicModels !== false ? '1' : '0',
        PI_DESK_PROJECT_ID: project.id,
        PI_DESK_THREAD_ID: thread.id,
        PI_DESK_PROJECT_PATH: project.path,
        PI_DESK_ENGINE_ID: thread.engine || 'pi',
        PI_DESK_PERMISSION_MODE: thread.permissionMode,
        ...(bridge
          ? {
              PI_DESK_BRIDGE_URL: bridge.url,
              PI_DESK_BRIDGE_TOKEN: bridge.token,
            }
          : {}),
      },
    });

    const rt: ManagedRuntime = {
      threadId,
      projectId: project.id,
      cwd: project.path,
      sessionFile: thread.sessionFile,
      permissionMode: thread.permissionMode,
      skillsSignature,
      pendingQuestions: new Map(),
      enabledSkillCount,
      proc,
      state: 'starting',
      stderrTail: [],
      stdoutBuffer: Buffer.alloc(0),
      pending: new Map(),
      reqSeq: 0,
    };

    this.runtimes.set(threadId, rt);
    this.emitStatus(rt);

    // Strict LF-only JSONL framing (per Pi RPC spec: do NOT use readline!)
    proc.stdout.on('data', (chunk: Buffer) => {
      rt.stdoutBuffer = Buffer.concat([rt.stdoutBuffer, chunk]);
      let lfIdx = rt.stdoutBuffer.indexOf(0x0a);
      while (lfIdx !== -1) {
        let lineBuf = rt.stdoutBuffer.subarray(0, lfIdx);
        rt.stdoutBuffer = rt.stdoutBuffer.subarray(lfIdx + 1);
        if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
          lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
        }
        const lineStr = lineBuf.toString('utf-8').trim();
        if (lineStr) {
          this.handleStdoutRecord(rt, lineStr);
        }
        lfIdx = rt.stdoutBuffer.indexOf(0x0a);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const lines = chunk
        .toString('utf-8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const l of lines) {
        rt.stderrTail.push(l);
        if (rt.stderrTail.length > 40) rt.stderrTail.shift();
      }
      this.emitStatus(rt);
    });

    proc.on('error', (err) => {
      rt.state = 'error';
      rt.error = err.message;
      this.rejectAllPending(rt, err);
      this.emitStatus(rt);
    });

    proc.on('exit', (code, signal) => {
      const reason = `Pi 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
      if (this.runtimes.get(threadId) === rt) {
        rt.state = code === 0 ? 'stopped' : 'error';
        if (code !== 0) {
          rt.error = rt.stderrTail.at(-1) || reason;
        }
        this.rejectAllPending(rt, new Error(rt.error || reason));
        this.emitStatus(rt);
        this.runtimes.delete(threadId);
      }
    });

    // Verify readiness via get_state
    try {
      await this.sendCommandInternal(rt, { type: 'get_state' }, 15000);
      // Apply app settings for auto compaction / auto retry
      await this.sendCommandInternal(
        rt,
        { type: 'set_auto_compaction', enabled: settings.autoCompaction },
        5000
      ).catch(() => {});
      await this.sendCommandInternal(
        rt,
        { type: 'set_auto_retry', enabled: settings.autoRetry },
        5000
      ).catch(() => {});
      rt.state = 'ready';
      rt.error = undefined;
      this.emitStatus(rt);
      this.scheduleIdleRelease(rt);
      return rt;
    } catch (err: any) {
      rt.state = 'error';
      rt.error = rt.stderrTail.at(-1) || err?.message || 'Pi 启动失败';
      this.emitStatus(rt);
      await this.stopRuntime(threadId);
      throw new Error(rt.error);
    }
  }

  private handleStdoutRecord(rt: ManagedRuntime, rawLine: string): void {
    let record: Record<string, any>;
    try {
      record = JSON.parse(rawLine);
    } catch {
      return;
    }

    if (record.type === 'response') {
      const id = record.id as string | undefined;
      if (id && rt.pending.has(id)) {
        const entry = rt.pending.get(id)!;
        clearTimeout(entry.timer);
        rt.pending.delete(id);
        if (record.success) {
          entry.resolve(record.data);
        } else {
          entry.reject(new Error(record.error || `RPC command failed: ${record.command}`));
        }
      }
      return;
    }

    if (record.type === 'extension_ui_request' && record.method === 'setStatus'
        && record.statusKey === 'sigma-agent-team') {
      if (this.runtimes.get(rt.threadId) !== rt) return;
      rt.agentTeamLoaded = record.statusText === 'ready';
      this.emitStatus(rt);
      return;
    }

    // Pi acknowledges prompt only after preflight (including automatic compaction).
    if (record.type === 'extension_ui_request' && record.method === 'setStatus' &&
        record.statusKey === 'sigma-compaction' && record.statusText) {
      for (const request of rt.pending.values()) {
        request.waitForCompaction?.(true);
      }
    }
    if (record.type === 'compaction_start' || record.type === 'compaction_end') {
      for (const request of rt.pending.values()) {
        request.waitForCompaction?.(record.type === 'compaction_start');
      }
    }
    // Track streaming state transitions
    if (record.type === 'agent_start') {
      this.clearIdleRelease(rt);
      rt.state = 'streaming';
      this.emitStatus(rt);
    } else if (record.type === 'agent_settled') {
      rt.pendingQuestions.clear();
      rt.state = 'ready';
      this.emitStatus(rt);
      this.scheduleIdleRelease(rt);
    } else if (record.type === 'extension_ui_request' && record.method === 'select' && typeof record.id === 'string') {
      this.clearIdleRelease(rt);
      const questions = piUserQuestion(record.title);
      if (questions.length) {
        rt.pendingQuestions.set(record.id, questions);
        record = { ...record, method: 'question', title: '需要你的回答', questions };
      }
    }

    this.onEvent({ threadId: rt.threadId, event: record });
  }

  private rejectAllPending(rt: ManagedRuntime, err: Error): void {
    for (const [, req] of rt.pending) {
      clearTimeout(req.timer);
      req.reject(err);
    }
    rt.pending.clear();
  }

  private sendCommandInternal(
    rt: ManagedRuntime,
    payload: Record<string, any>,
    timeoutMs = 30000
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      if (rt.proc.exitCode !== null || rt.proc.killed || !rt.proc.stdin.writable) {
        reject(new Error('Pi 运行时未连接'));
        return;
      }
      const id = `req_${++rt.reqSeq}_${Date.now()}`;
      const expire = () => {
        rt.pending.delete(id);
        reject(new Error(payload.type === 'prompt'
          ? '尚未收到 Pi 的发送确认。请检查会话状态，避免重复发送。'
          : `RPC 命令超时: ${payload.type}`));
      };
      const entry: PendingRequest = { resolve, reject, timer: setTimeout(expire, timeoutMs), command: String(payload.type) };
      if ((payload.type === 'prompt' && !payload.streamingBehavior) || payload.type === 'compact') {
        let paused = false;
        entry.waitForCompaction = (active) => {
          if (!active && !paused) return;
          paused = active;
          clearTimeout(entry.timer);
          // A stuck CLI must still have a finite deadline. Never retry a prompt.
          entry.timer = setTimeout(expire, active ? Math.max(timeoutMs, 30 * 60_000) : timeoutMs);
        };
      }
      rt.pending.set(id, entry);
      const line = `${JSON.stringify({ ...payload, id })}\n`;
      rt.proc.stdin.write(line, 'utf-8', (err) => {
        if (err) {
          clearTimeout(entry.timer);
          rt.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private clearIdleRelease(rt: ManagedRuntime): void {
    if (rt.idleReleaseTimer) {
      clearTimeout(rt.idleReleaseTimer);
      rt.idleReleaseTimer = undefined;
    }
  }

  private scheduleIdleRelease(rt: ManagedRuntime, delayMs = PI_IDLE_RELEASE_MS): void {
    this.clearIdleRelease(rt);
    if (rt.state !== 'ready' || rt.pending.size > 0 || rt.pendingQuestions.size > 0) return;
    rt.idleReleaseTimer = setTimeout(() => {
      rt.idleReleaseTimer = undefined;
      if (
        this.runtimes.get(rt.threadId) === rt &&
        rt.state === 'ready' &&
        rt.pending.size === 0 &&
        rt.pendingQuestions.size === 0
      ) {
        void this.stopRuntime(rt.threadId);
      }
    }, delayMs);
  }

  public async releaseIdleRuntimes(exceptThreadId?: string): Promise<void> {
    const idleIds: string[] = [];
    for (const [id, rt] of this.runtimes) {
      if (exceptThreadId && id === exceptThreadId) continue;
      if (rt.state === 'ready' && rt.pending.size === 0 && rt.pendingQuestions.size === 0) {
        idleIds.push(id);
      }
    }
    if (idleIds.length === 0) return;
    await Promise.all(idleIds.map((id) => this.stopRuntime(id).catch(() => {})));
  }

  public async sendCommand(
    threadId: string,
    payload: Record<string, any>,
    timeoutMs = 60000
  ): Promise<any> {
    const rt = await this.ensureRuntime(threadId);
    this.clearIdleRelease(rt);
    try {
      const res = await this.sendCommandInternal(rt, payload, timeoutMs);
      if (payload?.type === 'get_available_models' && Array.isArray(res?.models)) {
        return { ...res, models: this.filterModelsByModelsJson(res.models) };
      }
      return res;
    } finally {
      if (this.runtimes.get(threadId) === rt && rt.state === 'ready') {
        this.scheduleIdleRelease(rt);
      }
    }
  }

  public sendExtensionUIResponse(threadId: string, response: Record<string, any>): boolean {
    const rt = this.runtimes.get(threadId);
    if (!rt || rt.proc.exitCode !== null || !rt.proc.stdin.writable) return false;
    const questions = rt.pendingQuestions.get(response.id);
    if (questions) {
      if (!response.cancelled) {
        const answers = readQuestionAnswers(questions, response.answers);
        if (!answers) throw new Error('回答无效');
        const value = answers.answer
          ? answers.answer.answers[0] ?? ''
          : JSON.stringify({
              answers: questions.map(({ id, question }) => ({ question, answer: answers[id].answers[0] ?? null })),
            });
        response = { id: response.id, value };
      }
      rt.pendingQuestions.delete(response.id);
    } else if (response.answers) {
      return false;
    }
    const line = `${JSON.stringify({ type: 'extension_ui_response', ...response })}\n`;
    rt.proc.stdin.write(line, 'utf-8');
    return true;
  }

  public async stopRuntime(threadId: string): Promise<void> {
    const rt = this.runtimes.get(threadId);
    if (!rt) return;
    this.clearIdleRelease(rt);
    this.runtimes.delete(threadId);
    this.rejectAllPending(rt, new Error('Pi 运行时已关闭'));

    await terminateChildProcessTree(rt.proc, 600);

    this.onStatus({
      status: {
        threadId,
        state: 'stopped',
        enabledSkillCount: 0,
        stderrTail: [],
      },
    });
  }

  public async restartAllActiveForSkillsChange(forceRestart = true): Promise<void> {
    const activeIds = Array.from(this.runtimes.keys());
    for (const id of activeIds) {
      const rt = this.runtimes.get(id);
      if (rt && rt.state !== 'streaming') {
        await this.ensureRuntime(id, forceRestart).catch(() => {});
      }
    }
  }

  public async shutdownAll(): Promise<void> {
    const ids = Array.from(this.runtimes.keys());
    await Promise.all(ids.map((id) => this.stopRuntime(id)));
  }
}
