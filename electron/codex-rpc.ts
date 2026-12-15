import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AppStore } from './store';
import { getSafeNeutralCwd, terminateChildProcessTree } from './process-utils';
import type { PiEventPayload, PiStatusPayload } from './pi-rpc';
import type { BrowserToolLaunch } from './browser-protocol';
import type { CliProviderConfig, PermissionMode, PiRuntimeStatus, UserQuestion } from './types';

import { normalizeUserQuestions, readQuestionAnswers } from './user-question';
import { ExternalTurnContent, LIVE_PROGRESS_INSTRUCTIONS } from './external-turn-content';
import {
  appendLocalSessionMessage,
  findProviderConfig,
  getConfiguredProviders,
  readLocalSessionMessages,
  resolveCodexLaunchSpec,
} from './cli-engines';
import {
  buildExternalCliSkillInjection,
  getSkillSlashCommandsForEngine,
} from './skills-manager';

interface PendingJsonRpc {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
  method: string;
}

interface PendingApproval {
  rpcId: string | number;
  kind: 'command' | 'file';
}

interface CodexModelItem {
  id: string;
  name?: string;
  provider: string;
  reasoning?: boolean;
  supportedEfforts?: string[];
}

interface CodexToolState {
  id: string;
  name: string;
  args: Record<string, any>;
  output: string;
  startedAt: number;
  finished: boolean;
  isError?: boolean;
  durationMs?: number;
}

interface CodexRuntime {
  threadId: string;
  providerId: string;
  projectId: string;
  cwd: string;
  sessionFile: string;
  permissionMode: PermissionMode;
  proc: ChildProcessWithoutNullStreams;
  state: PiRuntimeStatus['state'];
  error?: string;
  stderrTail: string[];
  stdoutBuffer: Buffer;
  pending: Map<string | number, PendingJsonRpc>;
  pendingApprovals: Map<string, PendingApproval>;
  pendingQuestions: Map<string, { rpcId: string | number; questions: UserQuestion[] }>;

  reqSeq: number;
  codexThreadId: string | null;
  activeTurnId: string | null;
  injectedSkillsSignature: string;
  availableModels: CodexModelItem[];
  currentModel: CodexModelItem | null;
  thinkingLevel: string;
  availableThinkingLevels: string[];
  isStreaming: boolean;
  // Current turn buffers
  turnContent: ExternalTurnContent;
  turnTools: Map<string, CodexToolState>;
  // Session stats
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  contextWindow: number;
  contextUsedTokens: number | null;
}

function mapPermissionToCodex(mode: PermissionMode): {
  approvalPolicy: 'never' | 'on-request';
  sandbox: 'read-only' | 'workspace-write';
} {
  if (mode === 'readonly') {
    return { approvalPolicy: 'never', sandbox: 'read-only' };
  }
  if (mode === 'approve') {
    return { approvalPolicy: 'on-request', sandbox: 'workspace-write' };
  }
  return { approvalPolicy: 'never', sandbox: 'workspace-write' };
}

function hasRateLimitWindow(rl: any): boolean {
  return Boolean(rl && typeof rl === 'object' && (rl.primary || rl.secondary));
}

function normalizeResetMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 10_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function isRateLimitStale(rl: any, updatedAt: number): boolean {
  if (!updatedAt || Date.now() - updatedAt > 120_000) return true;
  const primaryReset = normalizeResetMs(rl?.primary?.resetsAt ?? rl?.primary?.resets_at);
  if (primaryReset && primaryReset <= Date.now()) return true;
  const secondaryReset = normalizeResetMs(rl?.secondary?.resetsAt ?? rl?.secondary?.resets_at);
  if (secondaryReset && secondaryReset <= Date.now()) return true;
  return false;
}

export class CodexRpcManager {
  private readonly runtimes = new Map<string, CodexRuntime>();
  private lastRateLimits: any = null;
  private lastRateLimitsAt = 0;
  private rateLimitProbePromise: Promise<{
    rateLimits: any;
    updatedAt: number;
    source: 'live';
  }> | null = null;

  constructor(
    private readonly store: AppStore,
    private readonly onEvent: (payload: PiEventPayload) => void,
    private readonly onStatus: (payload: PiStatusPayload) => void,
    private readonly browserTool?: (threadId: string) => BrowserToolLaunch | undefined,
  ) {}

  private async runOneShotAppServer(
    provider: CliProviderConfig | undefined,
    method: string,
    params: Record<string, any>,
    timeoutMs = 12000
  ): Promise<{ ok: boolean; userAgent?: string; result?: any; error?: string }> {
    const settings = this.store.getSettings();
    const spec = resolveCodexLaunchSpec(provider?.binaryPath || settings.codexBinaryPath);
    const apiKeyEnv = provider?.apiKey?.trim() ? { OPENAI_API_KEY: provider.apiKey.trim() } : {};
    return new Promise((resolve) => {
      let settled = false;
      let stderrText = '';
      let userAgent = 'Codex App Server';
      const finish = (res: { ok: boolean; userAgent?: string; result?: any; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve(res);
      };

      let proc: ChildProcessWithoutNullStreams;
      try {
        proc = spawn(spec.command, [...spec.prefixArgs, 'app-server'], {
          shell: spec.shell,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, ...(spec.envExtra ?? {}), ...apiKeyEnv },
        });
      } catch (err: any) {
        settled = true;
        resolve({ ok: false, error: err?.message || String(err) });
        return;
      }

      const timer = setTimeout(() => {
        finish({
          ok: false,
          error: stderrText.trim() || `连接 codex app-server 超时（${Math.round(timeoutMs / 1000)} 秒）`,
        });
      }, timeoutMs);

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
          const raw = line.toString('utf-8').trim();
          if (raw) {
            try {
              const msg = JSON.parse(raw);
              if (msg.id === 1) {
                if (msg.error) {
                  finish({ ok: false, error: msg.error.message || JSON.stringify(msg.error) });
                  return;
                }
                userAgent = String(msg.result?.userAgent || 'Codex App Server');
                proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
                proc.stdin.write(
                  `${JSON.stringify({ jsonrpc: '2.0', id: 2, method, params })}\n`
                );
              } else if (msg.id === 2) {
                if (msg.error) {
                  finish({ ok: false, error: msg.error.message || JSON.stringify(msg.error) });
                  return;
                }
                finish({ ok: true, userAgent, result: msg.result });
                return;
              }
            } catch {
              // ignore non-json
            }
          }
          idx = buf.indexOf(0x0a);
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrText += chunk.toString('utf-8');
      });
      proc.on('error', (err) => finish({ ok: false, error: err.message }));
      proc.on('exit', (code) => {
        if (!settled) {
          finish({
            ok: false,
            error: stderrText.trim() || `codex app-server 提前退出 (code=${code ?? 'null'})`,
          });
        }
      });

      try {
        proc.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              clientInfo: { name: 'pi-desk', title: 'Pi Desk', version: '0.1.0' },
              capabilities: { experimentalApi: true },
            },
          })}\n`,
          'utf-8'
        );
      } catch (err: any) {
        finish({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  private async probeRateLimits(provider?: CliProviderConfig): Promise<{
    rateLimits: any;
    updatedAt: number;
    source: 'live';
  }> {
    if (this.rateLimitProbePromise) return this.rateLimitProbePromise;
    const run = (async () => {
      const res = await this.runOneShotAppServer(provider, 'account/rateLimits/read', {}, 9000);
      if (!res.ok) {
        throw new Error(res.error || 'Codex 实时配额查询失败');
      }
      const rl = res.result?.rateLimits ?? res.result?.rate_limits ?? res.result;
      if (!hasRateLimitWindow(rl)) {
        throw new Error('Codex 未返回有效的配额窗口数据');
      }
      this.lastRateLimits = rl;
      this.lastRateLimitsAt = Date.now();
      return { rateLimits: rl, updatedAt: this.lastRateLimitsAt, source: 'live' as const };
    })();
    this.rateLimitProbePromise = run;
    try {
      return await run;
    } finally {
      if (this.rateLimitProbePromise === run) {
        this.rateLimitProbePromise = null;
      }
    }
  }

  public async readLiveRateLimits(options?: { forceRefresh?: boolean }): Promise<{
    rateLimits: any;
    updatedAt: number;
    source: 'live' | 'cached';
    error?: string;
  } | null> {
    let probeError: string | undefined;
    const activeRt = Array.from(this.runtimes.values()).find(
      (rt) => rt.state === 'ready' || rt.state === 'streaming'
    );
    if (activeRt) {
      try {
        const res = await this.sendJsonRpc(activeRt, 'account/rateLimits/read', {}, 4500);
        const rl = res?.rateLimits ?? res?.rate_limits ?? res;
        if (hasRateLimitWindow(rl)) {
          this.lastRateLimits = rl;
          this.lastRateLimitsAt = Date.now();
          return { rateLimits: rl, updatedAt: this.lastRateLimitsAt, source: 'live' };
        }
      } catch (err: any) {
        probeError = err?.message || String(err);
      }
    }

    const codexProvider = getConfiguredProviders(this.store).find(
      (p) => p.enabled && (p.presetId === 'codex' || p.protocol === 'codex-app-server')
    );
    const shouldProbe =
      Boolean(codexProvider) &&
      (Boolean(options?.forceRefresh) ||
        !hasRateLimitWindow(this.lastRateLimits) ||
        isRateLimitStale(this.lastRateLimits, this.lastRateLimitsAt));

    if (shouldProbe) {
      try {
        return await this.probeRateLimits(codexProvider);
      } catch (err: any) {
        probeError = err?.message || String(err);
      }
    }

    if (hasRateLimitWindow(this.lastRateLimits)) {
      return {
        rateLimits: this.lastRateLimits,
        updatedAt: this.lastRateLimitsAt,
        source: 'cached',
        ...(probeError ? { error: probeError } : {}),
      };
    }
    if (probeError) {
      return {
        rateLimits: null,
        updatedAt: 0,
        source: 'cached',
        error: probeError,
      };
    }
    return null;
  }

  public getStatus(threadId: string): PiRuntimeStatus {
    const rt = this.runtimes.get(threadId);
    if (!rt) {
      return {
        threadId,
        engine: 'codex',
        state: 'stopped',
        enabledSkillCount: 0,
        stderrTail: [],
      };
    }
    return {
      threadId: rt.threadId,
      engine: rt.providerId,
      state: rt.state,
      error: rt.error,
      pid: rt.proc.pid,
      enabledSkillCount: this.store.getEffectiveSkillsForProject(rt.projectId, rt.providerId).length,
      stderrTail: [...rt.stderrTail],
    };
  }

  public refreshSkillsStatus(): void {
    for (const rt of this.runtimes.values()) {
      this.emitStatus(rt);
    }
  }

  private emitStatus(rt: CodexRuntime): void {
    this.onStatus({ status: this.getStatus(rt.threadId) });
  }

  public async testConnection(provider?: CliProviderConfig): Promise<{
    ok: boolean;
    agentName?: string;
    version?: string;
    detail?: string;
    error?: string;
  }> {
    const res = await this.runOneShotAppServer(provider, 'account/read', { refreshToken: false }, 7000);
    if (!res.ok) {
      return { ok: false, error: '无法读取 Codex CLI 账号状态，请检查本机 Codex 配置。' };
    }
    const accountType = res.result?.account?.type;
    const requiresAuth = res.result?.requiresOpenaiAuth;
    if (requiresAuth !== false && !accountType) {
      return { ok: false, error: 'Codex CLI 尚未登录。请先登录账号或配置 API Key。' };
    }

    let detail = '本机 Codex 已连接 · 模型请求时验证服务';
    if (accountType === 'chatgpt') {
      const rateLimits = await this.runOneShotAppServer(provider, 'account/rateLimits/read', {}, 8000);
      if (!rateLimits.ok) {
        const refused = /\b401\b|unauthorized|invalid token|token.*expired|refresh token.*(?:failed|invalid|expired)|not logged in/i.test(rateLimits.error ?? '');
        return {
          ok: false,
          error: refused ? 'ChatGPT 凭据未通过服务验证，请重新登录。' : '已读取本机登录状态，暂时无法验证 ChatGPT 服务连接。',
        };
      }
      detail = 'ChatGPT 服务已通过验证';
    } else if (accountType === 'apiKey') {
      detail = '本机 Codex 已连接 · API Key 在模型请求时验证';
    }
    return {
      ok: true,
      agentName: 'Codex App Server',
      version: res.userAgent || 'Codex App Server',
      detail,
    };
  }

  public async ensureRuntime(threadId: string, forceRestart = false): Promise<CodexRuntime> {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new Error(`找不到会话: ${threadId}`);
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new Error(`找不到所属项目: ${thread.projectId}`);
    if (!fs.existsSync(project.path)) {
      throw new Error(`项目目录不存在: ${project.path}`);
    }

    const existing = this.runtimes.get(threadId);
    if (
      existing &&
      !forceRestart &&
      existing.proc.exitCode === null &&
      !existing.proc.killed &&
      existing.permissionMode === thread.permissionMode &&

      existing.codexThreadId
    ) {
      return existing;
    }

    if (existing) {
      await this.stopRuntime(threadId);
    }

    const settings = this.store.getSettings();
    const provider = findProviderConfig(this.store, thread.engine ?? 'codex');
    const spec = resolveCodexLaunchSpec(provider.binaryPath || settings.codexBinaryPath);
    const apiKeyEnv = provider.apiKey?.trim() ? { OPENAI_API_KEY: provider.apiKey.trim() } : {};
    const overrides = ['-c', 'features.default_mode_request_user_input=true'];
    const browserMcp = this.browserTool?.(threadId);
    const browserEnv = browserMcp ? {
      SIGMA_BROWSER_URL: browserMcp.env.SIGMA_BROWSER_URL,
      SIGMA_BROWSER_TOKEN: browserMcp.env.SIGMA_BROWSER_TOKEN,
    } : {};
    if (browserMcp) {
      const config = '{command=' + JSON.stringify(browserMcp.command) + ',args=' + JSON.stringify(browserMcp.args) +
        ',env_vars=["SIGMA_BROWSER_URL","SIGMA_BROWSER_TOKEN"],env={ELECTRON_RUN_AS_NODE="1"}}';
      overrides.push('-c', 'mcp_servers.' + browserMcp.name + '=' + config);
    }

    const proc = spawn(spec.command, [...spec.prefixArgs, 'app-server', ...overrides], {
      cwd: getSafeNeutralCwd(),
      shell: spec.shell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(spec.envExtra ?? {}), ...apiKeyEnv, ...browserEnv },
    });
    if (browserMcp) {
      proc.once('exit', browserMcp.revoke);
      proc.once('error', browserMcp.revoke);
    }

    const cachedMsgs = readLocalSessionMessages(thread.sessionFile);
    const rt: CodexRuntime = {
      threadId,
      providerId: provider.id,
      projectId: project.id,
      cwd: project.path,
      sessionFile: thread.sessionFile,
      permissionMode: thread.permissionMode,
      proc,
      state: 'starting',
      stderrTail: [],
      stdoutBuffer: Buffer.alloc(0),
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),

      reqSeq: 0,
      codexThreadId: null,
      activeTurnId: null,
      injectedSkillsSignature: '',
      availableModels: [],
      currentModel: null,
      thinkingLevel: 'medium',
      availableThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
      isStreaming: false,
      turnContent: new ExternalTurnContent(),
      turnTools: new Map(),
      userMessages: cachedMsgs.filter((m) => m?.role === 'user').length,
      assistantMessages: cachedMsgs.filter((m) => m?.role === 'assistant').length,
      toolCalls: 0,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      contextWindow: 258_000,
      contextUsedTokens: null,
    };

    this.runtimes.set(threadId, rt);
    this.emitStatus(rt);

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
          this.handleStdoutLine(rt, lineStr);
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
      const reason = `Codex App Server 已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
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

    try {
      await this.sendJsonRpc(
        rt,
        'initialize',
        {
          clientInfo: { name: 'pi-desk', title: 'Pi Desk', version: '0.1.0' },
          capabilities: { experimentalApi: true },
        },
        15000
      );
      this.sendNotification(rt, 'initialized', {});

      const policy = mapPermissionToCodex(thread.permissionMode);

      // Run model/list and thread/start (or thread/resume) in parallel to cut cold startup latency in half
      void this.sendJsonRpc(rt, 'account/rateLimits/read', {}, 6000)
        .then((rlRes) => {
          const rl = rlRes?.rateLimits ?? rlRes?.rate_limits ?? rlRes;
          if (hasRateLimitWindow(rl)) {
            this.lastRateLimits = rl;
            this.lastRateLimitsAt = Date.now();
          }
        })
        .catch(() => {});

      const [modelRes, initialThreadRes] = await Promise.all([
        this.sendJsonRpc(rt, 'model/list', { limit: 100 }, 10000).catch(() => null),
        thread.externalSessionId
          ? this.sendJsonRpc(
              rt,
              'thread/resume',
              {
                threadId: thread.externalSessionId,
                cwd: project.path,
                approvalPolicy: policy.approvalPolicy,
                sandbox: policy.sandbox,
              },
              15000
            ).catch(() => null)
          : this.sendJsonRpc(
              rt,
              'thread/start',
              {
                cwd: project.path,
                approvalPolicy: policy.approvalPolicy,
                sandbox: policy.sandbox,
              },
              15000
            ),
      ]);

      const rawModels = Array.isArray(modelRes?.data)
        ? modelRes.data
        : Array.isArray(modelRes?.models)
          ? modelRes.models
          : [];
      if (rawModels.length > 0) {
        rt.availableModels = rawModels
          .map((m: any) => {
            const id = String(m.model || m.id || '');
            const efforts: string[] = Array.isArray(m.supportedReasoningEfforts)
              ? m.supportedReasoningEfforts
                  .map((e: any) => String(e?.reasoningEffort || e || ''))
                  .filter(Boolean)
              : ['low', 'medium', 'high'];
            return {
              id,
              name: String(m.displayName || m.name || id),
              provider: 'openai-codex',
              reasoning: efforts.length > 0,
              supportedEfforts: efforts,
            };
          })
          .filter((m: CodexModelItem) => Boolean(m.id));
        const defaultEntry =
          rawModels.find((m: any) => m.isDefault) ?? rawModels[0];
        const defaultId = String(defaultEntry?.model || defaultEntry?.id || '');
        rt.currentModel =
          rt.availableModels.find((m) => m.id === defaultId) ?? rt.availableModels[0] ?? null;
        if (rt.currentModel?.supportedEfforts?.length) {
          rt.availableThinkingLevels = rt.currentModel.supportedEfforts;
        }
        if (defaultEntry?.defaultReasoningEffort) {
          rt.thinkingLevel = String(defaultEntry.defaultReasoningEffort);
        }
      } else {
        rt.availableModels = [
          {
            id: 'gpt-5.3-codex',
            name: 'GPT-5.3 Codex',
            provider: 'openai-codex',
            reasoning: true,
            supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
          },
          {
            id: 'gpt-5.4',
            name: 'GPT-5.4',
            provider: 'openai-codex',
            reasoning: true,
            supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
          },
        ];
        rt.currentModel = rt.availableModels[0];
      }

      let threadRes: any = initialThreadRes;
      if (!threadRes) {
        threadRes = await this.sendJsonRpc(
          rt,
          'thread/start',
          {
            cwd: project.path,
            approvalPolicy: policy.approvalPolicy,
            sandbox: policy.sandbox,
            ...(rt.currentModel ? { model: rt.currentModel.id } : {}),
          },
          15000
        );
      }

      const resolvedCodexThreadId = String(
        threadRes?.thread?.id || threadRes?.threadId || thread.externalSessionId || ''
      );
      if (!resolvedCodexThreadId) {
        throw new Error('codex app-server 未返回有效 threadId');
      }
      rt.codexThreadId = resolvedCodexThreadId;
      if (thread.externalSessionId !== resolvedCodexThreadId) {
        this.store.updateThread(threadId, { externalSessionId: resolvedCodexThreadId });
      }
      if (threadRes?.model && typeof threadRes.model === 'string') {
        const matched = rt.availableModels.find((m) => m.id === threadRes.model);
        if (matched) rt.currentModel = matched;
      }
      if (threadRes?.reasoningEffort && typeof threadRes.reasoningEffort === 'string') {
        rt.thinkingLevel = threadRes.reasoningEffort;
      }

      rt.state = 'ready';
      rt.error = undefined;
      this.emitStatus(rt);
      return rt;
    } catch (err: any) {
      rt.state = 'error';
      rt.error = rt.stderrTail.at(-1) || err?.message || 'Codex App Server 启动失败';
      this.emitStatus(rt);
      await this.stopRuntime(threadId);
      throw new Error(rt.error);
    }
  }

  private handleStdoutLine(rt: CodexRuntime, rawLine: string): void {
    let msg: any;
    try {
      msg = JSON.parse(rawLine);
    } catch {
      return;
    }

    // 1. JSON-RPC response
    if (msg.id !== undefined && !msg.method) {
      const pending = rt.pending.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        rt.pending.delete(msg.id);
        if (msg.error) {
          pending.reject(
            new Error(msg.error.message || `Codex RPC 失败 (${pending.method})`)
          );
        } else {
          pending.resolve(msg.result);
        }
      }
      return;
    }

    // 2. Server-to-client approval request
    if (msg.id !== undefined && typeof msg.method === 'string') {
      this.handleServerRequest(rt, msg.id, msg.method, msg.params ?? {});
      return;
    }

    // 3. Server notification
    if (typeof msg.method === 'string') {
      this.handleServerNotification(rt, msg.method, msg.params ?? {});
    }
  }

  private handleServerRequest(
    rt: CodexRuntime,
    rpcId: string | number,
    method: string,
    params: Record<string, any>
  ): void {
    if (method === 'item/tool/requestUserInput') {
      const questions = normalizeUserQuestions(params.questions);
      if (!questions.length) {
        this.writeJsonRpcResponse(rt, rpcId, { answers: {} });
        return;
      }
      const id = randomUUID();
      rt.pendingQuestions.set(id, { rpcId, questions });
      this.onEvent({ threadId: rt.threadId, event: { type: 'extension_ui_request', id, method: 'question', questions } });
      return;
    }
    const isCommand = method === 'item/commandExecution/requestApproval';
    const isFile = method === 'item/fileChange/requestApproval';
    if (isCommand || isFile) {
      if (rt.permissionMode === 'full') {
        this.writeJsonRpcResponse(rt, rpcId, { decision: 'accept' });
        return;
      }
      if (rt.permissionMode === 'readonly') {
        this.writeJsonRpcResponse(rt, rpcId, { decision: 'decline' });
        return;
      }
      const dialogId = `codex_perm_${Date.now()}_${++rt.reqSeq}`;
      rt.pendingApprovals.set(dialogId, { rpcId, kind: isCommand ? 'command' : 'file' });
      const title = isCommand
        ? `Codex 请求执行命令：${String(params.command || params.reason || 'Shell 命令')}`
        : `Codex 请求修改文件：${String(params.reason || '工作区文件变更')}`;
      this.onEvent({
        threadId: rt.threadId,
        event: {
          type: 'extension_ui_request',
          id: dialogId,
          method: 'select',
          title,
          message: params.cwd ? `目录：${params.cwd}` : undefined,
          options: ['允许本次', '本会话始终允许', '拒绝'],
        },
      });
      return;
    }

    this.writeJsonRpcError(rt, rpcId, -32601, `Unsupported client method: ${method}`);
  }

  private handleServerNotification(
    rt: CodexRuntime,
    method: string,
    params: Record<string, any>
  ): void {
    switch (method) {
      case 'serverRequest/resolved': {
        for (const [id, pending] of rt.pendingQuestions) {
          if (pending.rpcId !== params.requestId) continue;
          rt.pendingQuestions.delete(id);
          this.onEvent({ threadId: rt.threadId, event: { type: 'extension_ui_resolved', id } });
          break;
        }
        break;
      }
      case 'item/agentMessage/delta': {
        const delta = String(params.delta ?? params.textDelta ?? '');
        if (delta) {
          const itemId = String(params.itemId ?? 'agent_message');
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'message_update',
              assistantMessageEvent: rt.turnContent.appendText(delta, itemId),
            },
          });
        }
        break;
      }

      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        const delta = String(params.delta ?? params.textDelta ?? '');
        if (delta) {
          rt.turnContent.appendThinking(delta);
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'message_update',
              assistantMessageEvent: { type: 'thinking_delta', delta },
            },
          });
        }
        break;
      }

      case 'turn/plan/updated':
      case 'plan/updated': {
        const rawPlan = Array.isArray(params.plan)
          ? params.plan
          : Array.isArray(params.steps)
            ? params.steps
            : Array.isArray(params.entries)
              ? params.entries
              : [];
        const steps = rawPlan
          .map((e: any) => {
            const title = String(e?.step || e?.title || e?.content || '').trim();
            if (!title) return null;
            const rawSt = String(e?.status || 'pending').toLowerCase();
            const status =
              rawSt === 'completed' || rawSt === 'done'
                ? 'done'
                : rawSt === 'inprogress' || rawSt === 'in_progress' || rawSt === 'running'
                  ? 'in_progress'
                  : rawSt === 'failed' || rawSt === 'error'
                    ? 'failed'
                    : rawSt === 'skipped' || rawSt === 'cancelled'
                      ? 'skipped'
                      : 'pending';
            return { title, status };
          })
          .filter(Boolean);
        if (steps.length > 0) {
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'plan_update',
              steps,
            },
          });
        }
        break;
      }

      case 'item/started': {
        const item = params.item;
        if (!item || typeof item !== 'object') break;
        const itemType = String(item.type || '');
        if (itemType === 'agentMessage') {
          rt.turnContent.startMessage(String(item.id ?? 'agent_message'), item.phase);
          break;
        }
        const isImageGen = /image[_-]?gen|generate[_-]?image|imageCreation/i.test(itemType);
        const isImageView = /^(?:imageView|localImageView|viewImage|image_view|view_image)$/i.test(itemType);
        if (
          itemType === 'commandExecution' ||
          itemType === 'fileChange' ||
          itemType === 'mcpToolCall' ||
          itemType === 'webSearch' ||
          itemType === 'dynamicToolCall' ||
          itemType === 'customToolCall' ||
          itemType === 'toolCall' ||
          isImageView ||
          isImageGen
        ) {
          const id = String(item.id || `codex_item_${Date.now()}`);
          if (rt.turnTools.has(id)) break;
          const name = isImageGen
            ? 'image_generation'
            : isImageView
              ? 'view_image'
              : itemType === 'commandExecution'
                ? 'bash'
                : itemType === 'fileChange'
                  ? 'edit'
                  : itemType === 'mcpToolCall'
                    ? String(item.tool || item.server || 'mcp')
                    : itemType === 'webSearch'
                      ? 'web_search'
                      : String(item.tool || item.name || itemType);
          const args = isImageGen
            ? {
                prompt: item.prompt || item.revisedPrompt || '',
                size: item.size || '',
              }
            : isImageView
              ? {
                  path: item.path || item.filePath || item.imagePath || item.file || '',
                }
              : itemType === 'commandExecution'
                ? { command: item.command || '' }
                : itemType === 'fileChange'
                  ? { changes: item.changes ?? [] }
                  : itemType === 'mcpToolCall' || itemType === 'dynamicToolCall' || itemType === 'customToolCall' || itemType === 'toolCall'
                    ? item.arguments ?? item.input ?? {}
                    : { query: item.query || '' };
          const toolState: CodexToolState = {
            id,
            name,
            args,
            output: '',
            startedAt: Date.now(),
            finished: false,
          };
          rt.turnTools.set(id, toolState);
          rt.turnContent.addTool(toolState);
          rt.toolCalls += 1;
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'tool_execution_start',
              toolCallId: id,
              toolName: name,
              args,
            },
          });
        }
        break;
      }

      case 'item/commandExecution/outputDelta':
      case 'item/fileChange/outputDelta': {
        const itemId = String(params.itemId || '');
        const delta = String(params.delta || '');
        if (itemId && delta) {
          const tool = rt.turnTools.get(itemId);
          if (tool) {
            tool.output += delta;
            this.onEvent({
              threadId: rt.threadId,
              event: {
                type: 'tool_execution_update',
                toolCallId: itemId,
                partialResult: { content: [{ type: 'text', text: tool.output }] },
              },
            });
          }
        }
        break;
      }

      case 'item/completed': {
        const item = params.item;
        if (!item || typeof item !== 'object') break;
        const itemType = String(item.type || '');
        if (itemType === 'agentMessage') {
          const assistantMessageEvent = rt.turnContent.completeMessage(
            String(item.id ?? 'agent_message'),
            typeof item.text === 'string' ? item.text : '',
            item.phase
          );
          if (assistantMessageEvent) {
            this.onEvent({
              threadId: rt.threadId,
              event: { type: 'message_update', assistantMessageEvent },
            });
          }
          break;
        }
        const id = String(item.id || '');
        const tool = id ? rt.turnTools.get(id) : undefined;
        if (tool && !tool.finished) {
          tool.finished = true;
          const isImageGen = /image[_-]?gen|generate[_-]?image|imageCreation/i.test(itemType);
          const contentBlocks: Array<Record<string, any>> = [];
          let out = '';

          if (isImageGen && typeof item.result === 'string' && item.result.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(item.result.slice(0, 128))) {
            contentBlocks.push({
              type: 'image',
              data: item.result.replace(/\s+/g, ''),
              mimeType: 'image/png',
            });
            out = item.savedPath ? `已生成图片：${item.savedPath}` : '已生成图片';
          } else {
            out =
              typeof item.aggregatedOutput === 'string'
                ? item.aggregatedOutput
                : typeof item.output === 'string'
                  ? item.output
                  : item.result
                    ? JSON.stringify(item.result, null, 2)
                    : tool.output;
          }
          if (isImageGen && item.savedPath && !out.includes(item.savedPath)) {
            out = [out, `已生成图片：${item.savedPath}`].filter(Boolean).join('\n');
          }
          if (out) contentBlocks.push({ type: 'text', text: out });

          tool.output = out;
          const isError =
            item.status === 'failed' ||
            item.status === 'declined' ||
            (typeof item.exitCode === 'number' && item.exitCode !== 0);
          tool.isError = isError;
          tool.durationMs = typeof item.durationMs === 'number'
            ? item.durationMs
            : Math.max(10, Date.now() - tool.startedAt);
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'tool_execution_end',
              toolCallId: id,
              isError,
              durationMs: tool.durationMs,
              result: { content: contentBlocks },
            },
          });
        }
        break;
      }

      case 'account/rateLimits/updated': {
        const rl = params?.rateLimits ?? params?.rate_limits ?? params;
        if (hasRateLimitWindow(rl)) {
          this.lastRateLimits = rl;
          this.lastRateLimitsAt = Date.now();
        }
        break;
      }

      case 'thread/tokenUsage/updated': {
        const usage = params.tokenUsage ?? params;
        const total = usage?.total ?? usage?.last;
        if (total) {
          rt.tokens.input = Number(total.inputTokens ?? rt.tokens.input);
          rt.tokens.output = Number(total.outputTokens ?? rt.tokens.output);
          rt.tokens.cacheRead = Number(total.cachedInputTokens ?? rt.tokens.cacheRead);
          rt.tokens.total = Number(
            total.totalTokens ?? rt.tokens.input + rt.tokens.output + rt.tokens.cacheRead
          );
        }
        if (typeof usage?.modelContextWindow === 'number' && usage.modelContextWindow > 0) {
          rt.contextWindow = usage.modelContextWindow;
        }
        const lastTotal = Number(usage?.last?.totalTokens ?? 0);
        if (lastTotal > 0) {
          rt.contextUsedTokens = lastTotal;
        }
        break;
      }

      case 'turn/completed': {
        const turn = params.turn ?? {};
        const status = String(turn.status || 'completed');
        const isError = status === 'failed';
        const errMsg = turn.error?.message || (isError ? 'Codex 执行失败' : undefined);
        rt.activeTurnId = null;
        this.finalizeTurn(rt, isError, errMsg);
        break;
      }

      default:
        break;
    }
  }

  private finalizeTurn(rt: CodexRuntime, isError: boolean, errorMessage?: string): void {
    rt.pendingQuestions.clear();
    for (const tool of rt.turnTools.values()) {
      if (!tool.finished) {
        tool.finished = true;
        tool.isError = isError;
        this.onEvent({
          threadId: rt.threadId,
          event: {
            type: 'tool_execution_end',
            toolCallId: tool.id,
            isError,
            result: { content: tool.output ? [{ type: 'text', text: tool.output }] : [] },
          },
        });
      }
    }

    const now = Date.now();
    const modelLabel = rt.currentModel?.name || rt.currentModel?.id || 'codex';
    const inTok = Number(rt.tokens.input) || 0;
    const outTok = Number(rt.tokens.output) || 0;
    const cacheRead = Number(rt.tokens.cacheRead) || 0;
    const cacheWrite = Number(rt.tokens.cacheWrite) || 0;
    const totalTokens = Number(rt.tokens.total) || inTok + outTok + cacheRead + cacheWrite;
    const assistantMsg: Record<string, any> = {
      role: 'assistant',
      api: 'openai-codex-responses',
      provider: 'openai-codex',
      model: rt.currentModel?.id || 'codex',
      responseModel: modelLabel,
      content: rt.turnContent.toContent(),
      usage: {
        input: inTok,
        output: outTok,
        cacheRead,
        cacheWrite,
        totalTokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: now,
      stopReason: isError ? 'error' : 'stop',
      ...(errorMessage ? { errorMessage } : {}),
    };

    appendLocalSessionMessage(rt.sessionFile, rt.cwd, assistantMsg);
    for (const tool of rt.turnTools.values()) {
      appendLocalSessionMessage(rt.sessionFile, rt.cwd, {
        role: 'toolResult',
        toolCallId: tool.id,
        toolName: tool.name,
        content: [{ type: 'text', text: tool.output || '' }],
        isError: Boolean(tool.isError),
        sigmaDurationMs: tool.durationMs,
        timestamp: now,
      });
    }
    rt.assistantMessages += 1;
    rt.isStreaming = false;
    rt.state = 'ready';
    this.emitStatus(rt);

    this.onEvent({
      threadId: rt.threadId,
      event: { type: 'message_end', message: assistantMsg },
    });
    this.onEvent({
      threadId: rt.threadId,
      event: { type: 'agent_settled' },
    });
  }

  private writeJsonRpcResponse(rt: CodexRuntime, id: string | number, result: any): void {
    if (rt.proc.exitCode !== null || !rt.proc.stdin.writable) return;
    rt.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`, 'utf-8');
  }

  private writeJsonRpcError(
    rt: CodexRuntime,
    id: string | number,
    code: number,
    message: string
  ): void {
    if (rt.proc.exitCode !== null || !rt.proc.stdin.writable) return;
    rt.proc.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`,
      'utf-8'
    );
  }

  private sendJsonRpc(
    rt: CodexRuntime,
    method: string,
    params: Record<string, any>,
    timeoutMs = 30000
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      if (rt.proc.exitCode !== null || rt.proc.killed || !rt.proc.stdin.writable) {
        reject(new Error('Codex App Server 未连接'));
        return;
      }
      const id = ++rt.reqSeq;
      const timer = setTimeout(() => {
        rt.pending.delete(id);
        reject(new Error(`Codex RPC 请求超时: ${method}`));
      }, timeoutMs);
      rt.pending.set(id, { resolve, reject, timer, method });
      rt.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`, 'utf-8', (err) => {
        if (err) {
          clearTimeout(timer);
          rt.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private sendNotification(rt: CodexRuntime, method: string, params: Record<string, any>): void {
    if (rt.proc.exitCode !== null || rt.proc.killed || !rt.proc.stdin.writable) return;
    rt.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`, 'utf-8');
  }

  private rejectAllPending(rt: CodexRuntime, err: Error): void {
    for (const [, req] of rt.pending) {
      clearTimeout(req.timer);
      req.reject(err);
    }
    rt.pending.clear();
    rt.pendingApprovals.clear();
    rt.pendingQuestions.clear();
  }

  public async sendCommand(
    threadId: string,
    payload: Record<string, any>,
    _timeoutMs = 60000
  ): Promise<any> {
    const rt = await this.ensureRuntime(threadId);
    const type = String(payload.type || '');

    switch (type) {
      case 'get_state':
        return {
          model: rt.currentModel,
          thinkingLevel: rt.thinkingLevel,
          isStreaming: rt.isStreaming,
          isCompacting: false,
        };

      case 'get_messages':
        return { messages: readLocalSessionMessages(rt.sessionFile) };

      case 'get_available_models':
        return { models: rt.availableModels };

      case 'get_available_thinking_levels':
        return { levels: rt.availableThinkingLevels };

      case 'get_commands':
        return {
          commands: getSkillSlashCommandsForEngine(this.store, rt.projectId, rt.providerId),
        };

      case 'get_session_stats': {
        const used = rt.contextUsedTokens ?? (rt.tokens.total || null);
        const pct =
          used != null && rt.contextWindow > 0
            ? Math.min(100, Math.round((used / rt.contextWindow) * 100))
            : null;
        return {
          userMessages: rt.userMessages,
          assistantMessages: rt.assistantMessages,
          toolCalls: rt.toolCalls,
          tokens: { ...rt.tokens },
          contextUsage: {
            tokens: used,
            contextWindow: rt.contextWindow,
            percent: pct,
          },
        };
      }

      case 'set_model': {
        const modelId = String(payload.modelId || '');
        const matched = rt.availableModels.find((m) => m.id === modelId);
        rt.currentModel = matched ?? {
          id: modelId,
          name: modelId,
          provider: 'openai-codex',
          reasoning: true,
        };
        if (matched?.supportedEfforts?.length) {
          rt.availableThinkingLevels = matched.supportedEfforts;
          if (!rt.availableThinkingLevels.includes(rt.thinkingLevel)) {
            rt.thinkingLevel = rt.availableThinkingLevels[0];
          }
        }
        return rt.currentModel;
      }

      case 'set_thinking_level': {
        rt.thinkingLevel = String(payload.level || 'medium');
        return { thinkingLevel: rt.thinkingLevel };
      }

      case 'prompt': {
        const messageText = String(payload.message || '');
        const images: Array<{ data: string; mimeType?: string }> = Array.isArray(payload.images)
          ? payload.images
          : [];
        const userTimestamp = Date.now();
        const userContentBlocks: any[] = [];
        if (messageText) userContentBlocks.push({ type: 'text', text: messageText });
        for (const img of images) {
          if (img?.data) {
            userContentBlocks.push({
              type: 'image',
              data: img.data,
              mimeType: img.mimeType || 'image/png',
            });
          }
        }
        const skillInjection = buildExternalCliSkillInjection({
          store: this.store,
          projectId: rt.projectId,
          engineId: rt.providerId,
          userMessage: messageText,
          lastInjectedSignature: rt.injectedSkillsSignature,
          codeReview: this.store.getThread(rt.threadId)?.codeReview,
        });
        rt.injectedSkillsSignature = skillInjection.nextSignature;

        const userMessage = {
          role: 'user',
          content: userContentBlocks,
          timestamp: userTimestamp,
          sigmaInvokedSkill: skillInjection.invokedSkill,
        };
        appendLocalSessionMessage(rt.sessionFile, rt.cwd, userMessage);
        rt.userMessages += 1;

        const codexInput: any[] = [];
        codexInput.push({
          type: 'text',
          text: `<ui_progress_preference>${LIVE_PROGRESS_INSTRUCTIONS}</ui_progress_preference>\n\n${skillInjection.promptText}`.trimEnd(),
        });
        for (const img of images) {
          if (img?.data) {
            codexInput.push({
              type: 'image',
              url: `data:${img.mimeType || 'image/png'};base64,${img.data}`,
            });
          }
        }

        rt.isStreaming = true;
        rt.state = 'streaming';
        rt.turnContent = new ExternalTurnContent();
        rt.turnTools.clear();
        this.emitStatus(rt);

        this.onEvent({ threadId: rt.threadId, event: { type: 'agent_start' } });
        if (userMessage.sigmaInvokedSkill) {
          this.onEvent({ threadId: rt.threadId, event: { type: 'message_start', message: userMessage } });
        }
        this.onEvent({
          threadId: rt.threadId,
          event: {
            type: 'message_start',
            message: {
              role: 'assistant',
              model: rt.currentModel?.name || rt.currentModel?.id || 'codex',
            },
          },
        });

        try {
          const policy = mapPermissionToCodex(rt.permissionMode);
          const turnRes = await this.sendJsonRpc(
            rt,
            'turn/start',
            {
              threadId: rt.codexThreadId,
              input: codexInput,
              cwd: rt.cwd,
              approvalPolicy: policy.approvalPolicy,
              ...(rt.currentModel ? { model: rt.currentModel.id } : {}),
              ...(rt.thinkingLevel && rt.thinkingLevel !== 'off'
                ? { effort: rt.thinkingLevel }
                : {}),
            },
            30000
          );
          rt.activeTurnId = String(turnRes?.turn?.id || turnRes?.turnId || '');
        } catch (err: any) {
          this.finalizeTurn(rt, true, err?.message || String(err));
          throw err;
        }
        return { ok: true };
      }

      case 'abort': {
        if (rt.codexThreadId && rt.activeTurnId) {
          await this.sendJsonRpc(
            rt,
            'turn/interrupt',
            { threadId: rt.codexThreadId, turnId: rt.activeTurnId },
            5000
          ).catch(() => {});
        }
        return { ok: true };
      }

      case 'clear_queue':
      case 'set_session_name':
      case 'set_auto_compaction':
      case 'set_auto_retry':
        return { ok: true };

      default:
        throw new Error(`Codex CLI 模式暂不支持命令：${type}`);
    }
  }

  public sendExtensionUIResponse(threadId: string, response: Record<string, any>): boolean {
    const rt = this.runtimes.get(threadId);
    if (!rt || rt.proc.exitCode !== null || !rt.proc.stdin.writable) return false;
    const dialogId = String(response.id || '');
    const question = rt.pendingQuestions.get(dialogId);
    if (question) {
      const answers = response.cancelled ? {} : readQuestionAnswers(question.questions, response.answers);
      if (!answers) throw new Error('回答无效');
      rt.pendingQuestions.delete(dialogId);
      this.writeJsonRpcResponse(rt, question.rpcId, { answers });
      return true;
    }
    const pending = rt.pendingApprovals.get(dialogId);
    if (!pending) return false;
    rt.pendingApprovals.delete(dialogId);

    if (response.cancelled || !response.value) {
      this.writeJsonRpcResponse(rt, pending.rpcId, { decision: 'decline' });
      return true;
    }

    const val = String(response.value);
    const decision =
      val.includes('acceptForSession') || val.includes('始终允许')
        ? 'acceptForSession'
        : val.includes('accept') || val.includes('允许')
          ? 'accept'
          : 'decline';
    this.writeJsonRpcResponse(rt, pending.rpcId, { decision });
    return true;
  }

  public async stopRuntime(threadId: string): Promise<void> {
    const rt = this.runtimes.get(threadId);
    if (!rt) return;
    this.runtimes.delete(threadId);
    this.rejectAllPending(rt, new Error('Codex App Server 已关闭'));

    await terminateChildProcessTree(rt.proc, 500);

    this.onStatus({
      status: {
        threadId,
        engine: 'codex',
        state: 'stopped',
        enabledSkillCount: 0,
        stderrTail: [],
      },
    });
  }

  public async shutdownAll(): Promise<void> {
    const ids = Array.from(this.runtimes.keys());
    await Promise.all(ids.map((id) => this.stopRuntime(id)));
  }
}
