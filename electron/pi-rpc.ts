import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packageEntry } from './package-files';

import { piUserQuestion, readQuestionAnswers } from './user-question';
import type { AppStore } from './store';
import type { PermissionMode, PiRuntimeStatus, UserQuestion } from './types';

const PI_LIVE_PROGRESS_PROMPT = [
  '[Live Progress Narration]',
  'During multi-step tasks that invoke tools, do not stay silent until the very end. Always respond in the user\'s language (or the language explicitly requested by the user/rules):',
  '1. Before your first tool batch, write 1–2 concise sentences in your visible response explaining what you are about to inspect or do.',
  '2. Whenever you finish a phase, find the root cause, or move to the next step, write 1–2 concise sentences alongside the tool calls summarizing what you did and what comes next.',
  '3. For tasks with 3+ distinct phases, maintain a concise goal checklist via `update_steps` in the user\'s language and mark all steps `done` before your final reply.',
].join('\n');

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
  command: string;
}

interface LaunchSpec {
  command: string;
  prefixArgs: string[];
  envExtra?: Record<string, string>;
  shell?: boolean;
  displayLabel: string;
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

export function resolvePiLaunchSpec(customBinaryPath?: string): LaunchSpec {
  const isWin = process.platform === 'win32';
  const trimmed = customBinaryPath?.trim();
  if (trimmed) {
    if (trimmed.toLowerCase().endsWith('.js') || trimmed.toLowerCase().endsWith('.mjs')) {
      const nodeBin = findExecutable('node') ?? process.execPath;
      const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
      return {
        command: nodeBin,
        prefixArgs: [trimmed],
        envExtra,
        displayLabel: `${nodeBin} ${trimmed}`,
      };
    }
    return {
      command: trimmed,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat|ps1)$/i.test(trimmed),
      displayLabel: trimmed,
    };
  }

  // On Windows, prefer invoking the underlying cli.js directly with node.exe
  // to avoid cmd.exe quoting issues with Chinese paths, spaces, and clean signal handling.
  const piBin = findExecutable('pi');
  if (piBin) {
    const binDir = path.dirname(piBin);
    const candidates = [
      path.join(binDir, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js'),
      path.join(binDir, '..', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js'),
    ];
    for (const cliJs of candidates) {
      if (fs.existsSync(cliJs)) {
        const nodeBin = findExecutable('node') ?? process.execPath;
        const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
        return {
          command: nodeBin,
          prefixArgs: [cliJs],
          envExtra,
          displayLabel: cliJs,
        };
      }
    }
    return {
      command: piBin,
      prefixArgs: [],
      shell: isWin && /\.(cmd|bat)$/i.test(piBin),
      displayLabel: piBin,
    };
  }

  return {
    command: isWin ? 'pi.cmd' : 'pi',
    prefixArgs: [],
    shell: isWin,
    displayLabel: 'pi',
  };
}

export function resolvePiPackageIndexPath(customBinaryPath?: string): {
  nodeBin: string;
  indexPath: string;
  envExtra?: Record<string, string>;
} | null {
  const nodeBin = findExecutable('node') ?? process.execPath;
  const envExtra = nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
  const candidates: string[] = [];

  const spec = resolvePiLaunchSpec(customBinaryPath);
  const firstArg = spec.prefixArgs[0];
  if (firstArg && /\.(js|mjs)$/i.test(firstArg)) {
    candidates.push(path.join(path.dirname(firstArg), 'index.js'));
  }

  const piBin = customBinaryPath?.trim() || findExecutable('pi');
  if (piBin) {
    const binDir = path.dirname(piBin);
    candidates.push(
      path.join(binDir, 'index.js'),
      path.join(binDir, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js'),
      path.join(binDir, '..', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js'),
      path.join(binDir, '..', 'lib', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js')
    );
    try {
      const real = fs.realpathSync(piBin);
      candidates.push(path.join(path.dirname(real), 'index.js'));
    } catch {
      // ignore realpath errors
    }
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return { nodeBin, indexPath: candidate, envExtra };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function findExecutable(name: string): string | null {
  try {
    const isWin = process.platform === 'win32';
    const out = execFileSync(isWin ? 'where.exe' : 'which', [name], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 3000,
    });
    const lines = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (isWin) {
      const preferred =
        lines.find((l) => l.toLowerCase().endsWith('.exe')) ??
        lines.find((l) => l.toLowerCase().endsWith('.cmd')) ??
        lines[0];
      return preferred ?? null;
    }
    return lines[0] ?? null;
  } catch {
    return null;
  }
}

export class PiRpcManager {
  private readonly runtimes = new Map<string, ManagedRuntime>();
  private readonly runtimeStarts = new Map<string, Promise<ManagedRuntime>>();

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

  public async listAvailableModels(): Promise<any[]> {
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
      return existing;
    }

    if (existing) {
      await this.stopRuntime(threadId);
    }

    const settings = this.store.getSettings();
    const spec = resolvePiLaunchSpec(settings.piBinaryPath);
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

    // Track streaming state transitions
    if (record.type === 'agent_start') {
      rt.state = 'streaming';
      this.emitStatus(rt);
    } else if (record.type === 'agent_settled') {
      rt.pendingQuestions.clear();
      rt.state = 'ready';
      this.emitStatus(rt);
    } else if (record.type === 'extension_ui_request' && record.method === 'select' && typeof record.id === 'string') {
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
      const timer = setTimeout(() => {
        rt.pending.delete(id);
        reject(new Error(`RPC 命令超时: ${payload.type}`));
      }, timeoutMs);

      rt.pending.set(id, { resolve, reject, timer, command: String(payload.type) });
      const line = `${JSON.stringify({ ...payload, id })}\n`;
      rt.proc.stdin.write(line, 'utf-8', (err) => {
        if (err) {
          clearTimeout(timer);
          rt.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  public async sendCommand(
    threadId: string,
    payload: Record<string, any>,
    timeoutMs = 60000
  ): Promise<any> {
    const rt = await this.ensureRuntime(threadId);
    const res = await this.sendCommandInternal(rt, payload, timeoutMs);
    if (payload?.type === 'get_available_models' && Array.isArray(res?.models)) {
      return { ...res, models: this.filterModelsByModelsJson(res.models) };
    }
    return res;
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
    this.runtimes.delete(threadId);
    this.rejectAllPending(rt, new Error('Pi 运行时已关闭'));

    await new Promise<void>((resolve) => {
      if (rt.proc.exitCode !== null) {
        resolve();
        return;
      }
      const killTimer = setTimeout(() => {
        try {
          rt.proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 2500);

      rt.proc.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });

      try {
        rt.proc.stdin.end();
      } catch {
        // ignore
      }
    });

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
