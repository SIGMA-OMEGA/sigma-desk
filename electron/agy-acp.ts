import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import type { AppStore } from './store';
import type { PiEventPayload, PiStatusPayload } from './pi-rpc';
import type { BrowserToolLaunch } from './browser-protocol';
import type { CliProviderConfig, PermissionMode, PiRuntimeStatus } from './types';

import {
  appendLocalSessionMessage,
  findProviderConfig,
  readLocalSessionMessages,
  resolveGenericAcpLaunchSpec,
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

interface PendingPermission {
  rpcId: string | number;
  options: Array<{ optionId: string; name: string; displayLabel: string; kind?: string }>;
}

interface AcpModelItem {
  id: string;
  name?: string;
  provider: string;
  reasoning?: boolean;
}

interface AcpToolState {
  id: string;
  name: string;
  args: Record<string, any>;
  output: string;
  startedAt: number;
  finished: boolean;
}

interface AgyRuntime {
  threadId: string;
  providerId: string;
  providerName: string;
  presetId: string;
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
  pendingPermissions: Map<string, PendingPermission>;

  reqSeq: number;
  sessionId: string | null;
  injectedSkillsSignature: string;
  sentChineseLocaleHint: boolean;
  supportsImages: boolean;
  availableModels: AcpModelItem[];
  currentModel: AcpModelItem | null;
  thinkingLevel: string;
  availableThinkingLevels: string[];
  modelConfigId: string | null;
  thinkingConfigId: string | null;
  commands: Array<{ name: string; description?: string; source: 'extension' | 'prompt' | 'skill' }>;
  isStreaming: boolean;
  // Current turn buffers
  turnText: string;
  turnThinking: string;
  turnTools: Map<string, AcpToolState>;
  // Cumulative session stats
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

function extractTextFromAcpContent(content: any): string {
  if (typeof content === 'string') return content;
  if (!content) return '';
  if (Array.isArray(content)) {
    return content.map(extractTextFromAcpContent).filter(Boolean).join('\n');
  }
  if (typeof content === 'object') {
    if (typeof content.text === 'string') return content.text;
    if (content.content) return extractTextFromAcpContent(content.content);
    if (typeof content.output === 'string') return content.output;
    if (typeof content.newText === 'string') {
      return content.path ? `[diff] ${content.path}\n${content.newText}` : content.newText;
    }
  }
  return '';
}

function localizeAcpPermissionOption(opt: {
  optionId: string;
  name: string;
  kind?: string;
}): string {
  const rawName = (opt.name || '').trim();
  const lower = rawName.toLowerCase();
  const kind = (opt.kind || '').toLowerCase();

  // If already contains Chinese characters, keep it as-is
  if (/[\u4e00-\u9fa5]/.test(rawName)) {
    return rawName;
  }

  // Pattern-based translations for specific scopes (e.g. "Always allow `git status`")
  const alwaysAllowPrefix = rawName.match(/^always\s+allow\s+(.+)$/i);
  if (alwaysAllowPrefix && alwaysAllowPrefix[1] && !/^(this|for|in|session|workspace|all)$/i.test(alwaysAllowPrefix[1].trim())) {
    const rest = alwaysAllowPrefix[1]
      .replace(/^for\s+(this\s+)?session$/i, '本会话')
      .replace(/^for\s+(this\s+)?workspace$/i, '当前工作区')
      .replace(/^in\s+(this\s+)?workspace$/i, '当前工作区');
    if (rest === '本会话') return '本会话始终允许';
    if (rest === '当前工作区') return '当前工作区始终允许';
    return `始终允许：${rest}`;
  }

  const allowForPattern = rawName.match(/^allow\s+(?:for\s+)?(this\s+)?(session|workspace|project|conversation|command|domain|host|tool)(.*)$/i);
  if (allowForPattern) {
    const scopeMap: Record<string, string> = {
      session: '本会话始终允许',
      conversation: '本对话始终允许',
      workspace: '当前工作区始终允许',
      project: '当前项目始终允许',
      command: '始终允许此类命令',
      domain: '始终允许此域名',
      host: '始终允许此主机',
      tool: '始终允许此工具',
    };
    const key = allowForPattern[2].toLowerCase();
    const tail = (allowForPattern[3] || '').trim();
    return tail ? `${scopeMap[key] || '允许'} (${tail})` : scopeMap[key] || '允许';
  }

  // Exact common English phrases
  if (/^(allow\s+once|allow|approve|accept|yes|confirm|ok|permit|grant)$/i.test(lower)) {
    return '允许本次';
  }
  if (/^(allow\s+always|always\s+allow|allow\s+all|approve\s+all|always\s+approve|always\s+accept|yes,?\s*always|trust)$/i.test(lower)) {
    return '本会话始终允许';
  }
  if (/^(allow\s+outside\s+sandbox|run\s+outside\s+sandbox|bypass\s+sandbox)$/i.test(lower)) {
    return '允许在沙箱外执行';
  }
  if (/^(reject\s+once|reject|deny|decline|no|disallow|refuse|block\s+once)$/i.test(lower)) {
    return '拒绝本次';
  }
  if (/^(reject\s+always|always\s+reject|always\s+deny|always\s+decline|never\s+allow|block\s+always|deny\s+all)$/i.test(lower)) {
    return '始终拒绝';
  }
  if (/^(cancel|abort|stop|dismiss)$/i.test(lower)) {
    return '取消';
  }
  if (/^(continue|proceed|resume)$/i.test(lower)) {
    return '继续执行';
  }
  if (/^skip$/i.test(lower)) {
    return '跳过';
  }
  if (/^retry$/i.test(lower)) {
    return '重试';
  }
  if (/^(ask\s+every\s+time|ask\s+me)$/i.test(lower)) {
    return '每次询问';
  }
  if (/^(read[\s-]?only)$/i.test(lower)) {
    return '仅只读模式';
  }

  // Fallback to ACP standard option `kind`
  if (kind === 'allow_once') return rawName ? `允许本次 (${rawName})` : '允许本次';
  if (kind === 'allow_always') return rawName ? `始终允许 (${rawName})` : '本会话始终允许';
  if (kind === 'reject_once') return rawName ? `拒绝本次 (${rawName})` : '拒绝本次';
  if (kind === 'reject_always') return rawName ? `始终拒绝 (${rawName})` : '始终拒绝';

  return rawName || '确认';
}

function localizeAcpToolTitle(rawTitle: string, rawKind: string): string {
  const title = (rawTitle || '').trim();
  const kind = (rawKind || '').toLowerCase();
  if (/[\u4e00-\u9fa5]/.test(title)) return title;

  const exactMap: Record<string, string> = {
    bash: '执行终端命令',
    shell: '执行终端命令',
    terminal: '执行终端命令',
    run_command: '执行终端命令',
    execute: '执行命令',
    'run command': '执行终端命令',
    'execute command': '执行终端命令',
    'execute shell command': '执行终端命令',
    read: '读取文件',
    read_file: '读取文件',
    'read file': '读取文件',
    'view file': '查看文件',
    write: '写入文件',
    write_file: '写入文件',
    'write file': '写入文件',
    'create file': '创建文件',
    edit: '编辑文件',
    edit_file: '编辑文件',
    'edit file': '编辑文件',
    'modify file': '修改文件',
    'patch file': '修改文件',
    delete: '删除文件',
    delete_file: '删除文件',
    'delete file': '删除文件',
    'remove file': '删除文件',
    search: '搜索代码',
    grep: '搜索文件内容',
    find: '查找文件',
    'search files': '搜索文件',
    'list directory': '浏览目录',
    web_search: '联网搜索',
    search_web: '联网搜索',
    'web search': '联网搜索',
    fetch: '访问网页',
    'fetch url': '访问网页',
    browser: '浏览器操作',
    ask_question: '向你提问确认',
    ask_user: '向你提问确认',
  };

  const lower = title.toLowerCase();
  if (exactMap[lower]) return exactMap[lower];

  // Translate common English verb prefixes while preserving target path/command
  const prefixRules: Array<[RegExp, string]> = [
    [/^run\s+command[:\s]+/i, '执行命令：'],
    [/^run\s+/i, '运行：'],
    [/^execute\s+/i, '执行：'],
    [/^edit\s+/i, '编辑：'],
    [/^write\s+/i, '写入：'],
    [/^create\s+/i, '创建：'],
    [/^delete\s+/i, '删除：'],
    [/^remove\s+/i, '移除：'],
    [/^read\s+/i, '读取：'],
    [/^open\s+/i, '打开：'],
    [/^fetch\s+/i, '访问：'],
    [/^search\s+/i, '搜索：'],
    [/^allow\s+/i, '允许：'],
    [/^install\s+/i, '安装：'],
  ];
  for (const [re, zh] of prefixRules) {
    if (re.test(title)) {
      return title.replace(re, zh);
    }
  }

  const kindMap: Record<string, string> = {
    execute: '执行命令',
    edit: '编辑文件',
    delete: '删除文件',
    read: '读取文件',
    search: '搜索内容',
    fetch: '网络请求',
    think: '深度思考',
    move: '移动文件',
    other: '执行工具操作',
  };
  if (title) return title;
  return kindMap[kind] || '执行工具操作';
}

function formatAcpPermissionMessage(toolCall: Record<string, any>): string | undefined {
  const raw = toolCall?.rawInput;
  if (!raw) return undefined;
  if (typeof raw === 'string') return raw.slice(0, 600);
  if (typeof raw !== 'object') return undefined;

  const lines: string[] = [];
  const cmd = raw.command || raw.CommandLine || raw.cmd;
  if (cmd) lines.push(`执行命令：${String(cmd)}`);
  const summary = raw.toolSummary || raw.reason || raw.description || raw.message || raw.question;
  if (summary) lines.push(`操作说明：${String(summary)}`);
  const targetPath = raw.path || raw.Path || raw.filePath || raw.file_path || raw.TargetFile;
  if (targetPath) lines.push(`目标路径：${String(targetPath)}`);
  const cwd = raw.cwd || raw.Cwd;
  if (cwd) lines.push(`工作目录：${String(cwd)}`);
  const url = raw.url || raw.Url || raw.uri;
  if (url) lines.push(`访问地址：${String(url)}`);
  const query = raw.query || raw.Query;
  if (query) lines.push(`搜索内容：${String(query)}`);
  if (raw.BypassSandbox === true) {
    lines.push('执行环境：沙箱外运行（需访问本机网络或系统权限）');
  }

  if (lines.length > 0) return lines.join('\n').slice(0, 700);
  const serialized = JSON.stringify(raw, null, 2);
  return serialized && serialized !== '{}' ? serialized.slice(0, 600) : undefined;
}

function localizeAcpCommandDesc(name: string, desc?: string): string | undefined {
  if (desc && /[\u4e00-\u9fa5]/.test(desc)) return desc;
  const map: Record<string, string> = {
    help: '查看可用命令与使用帮助',
    clear: '清空当前对话上下文',
    compact: '压缩当前对话上下文，释放 Token 空间',
    status: '查看当前会话与连接状态',
    model: '切换当前使用的模型',
    plan: '进入分步规划模式',
    review: '审查当前代码变更',
    init: '初始化项目规则与工作区配置',
    login: '登录或切换账户',
    logout: '退出当前账户登录',
    mcp: '查看或管理 MCP 工具服务',
    skills: '查看当前已加载的 Skills 技能',
    goal: '开启长任务目标模式，持续执行直至完成',
    schedule: '设置定时或周期性执行任务',
    browser: '调用内置浏览器执行网页操作',
    boost: '开启深度思考与多角度验证模式',
    learn: '记录并持久化本次经验规则',
    teamwork: '多智能体协作完成大型任务',
    'grill-me': '通过交互问答梳理需求与方案设计',
  };
  const key = name.replace(/^\//, '').toLowerCase();
  return map[key] || desc;
}

export class AgyAcpManager {
  private readonly runtimes = new Map<string, AgyRuntime>();

  constructor(
    private readonly store: AppStore,
    private readonly onEvent: (payload: PiEventPayload) => void,
    private readonly onStatus: (payload: PiStatusPayload) => void,
    private readonly browserTool?: (threadId: string) => BrowserToolLaunch | undefined,
  ) {}

  public getStatus(threadId: string): PiRuntimeStatus {
    const rt = this.runtimes.get(threadId);
    if (!rt) {
      const thread = this.store.getThread(threadId);
      return {
        threadId,
        engine: thread?.engine ?? 'agy',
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

  private emitStatus(rt: AgyRuntime): void {
    this.onStatus({ status: this.getStatus(rt.threadId) });
  }

  public async testConnection(provider?: CliProviderConfig): Promise<{
    ok: boolean;
    agentName?: string;
    version?: string;
    error?: string;
  }> {
    const resolvedProvider = provider ?? findProviderConfig(this.store, 'agy');
    const { spec, acpArgs } = resolveGenericAcpLaunchSpec(resolvedProvider, this.store);
    return new Promise((resolve) => {
      let settled = false;
      let stderrText = '';
      const finish = (res: { ok: boolean; agentName?: string; version?: string; error?: string }) => {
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

      const proc = spawn(spec.command, [...spec.prefixArgs, ...acpArgs], {
        shell: spec.shell,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(spec.envExtra ?? {}) },
      });

      const timer = setTimeout(() => {
        finish({
          ok: false,
          error:
            stderrText.trim() ||
            `连接 ${resolvedProvider.displayName} ACP 握手超时（15 秒），请确认已安装并完成登录`,
        });
      }, 15000);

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
                const info = msg.result?.agentInfo;
                finish({
                  ok: true,
                  agentName: info?.title || info?.name || `${resolvedProvider.displayName} ACP`,
                  version: info?.version || `ACP v${msg.result?.protocolVersion ?? 1}`,
                });
                return;
              }
            } catch {
              // ignore non-json banner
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
            error:
              stderrText.trim() ||
              `${resolvedProvider.displayName} ACP 进程提前退出 (code=${code ?? 'null'})`,
          });
        }
      });

      const initReq = {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'sigma-desk', title: 'Sigma Desk', version: '0.1.0' },
        },
      };
      try {
        proc.stdin.write(`${JSON.stringify(initReq)}\n`, 'utf-8');
      } catch (err: any) {
        finish({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  public async ensureRuntime(threadId: string, forceRestart = false): Promise<AgyRuntime> {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new Error(`找不到会话: ${threadId}`);
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new Error(`找不到所属项目: ${thread.projectId}`);
    if (!fs.existsSync(project.path)) {
      throw new Error(`项目目录不存在: ${project.path}`);
    }

    const provider = findProviderConfig(this.store, thread.engine ?? 'agy');
    const existing = this.runtimes.get(threadId);
    if (
      existing &&
      !forceRestart &&
      existing.proc.exitCode === null &&
      !existing.proc.killed &&
      existing.providerId === provider.id &&
      existing.permissionMode === thread.permissionMode &&

      existing.sessionId
    ) {
      return existing;
    }

    if (existing) {
      await this.stopRuntime(threadId);
    }

    const { spec, acpArgs: baseArgs } = resolveGenericAcpLaunchSpec(provider, this.store);
    const acpArgs = [...baseArgs];
    if (provider.presetId === 'agy') {
      if (thread.permissionMode === 'full' && !acpArgs.includes('--dangerously-skip-permissions')) {
        acpArgs.push('--dangerously-skip-permissions');
      } else if (thread.permissionMode === 'readonly' && !acpArgs.includes('--sandbox')) {
        acpArgs.push('--sandbox');
      }
    }

    const proc = spawn(spec.command, [...spec.prefixArgs, ...acpArgs], {
      cwd: project.path,
      shell: spec.shell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(spec.envExtra ?? {}) },
    });

    const browserMcp = this.browserTool?.(threadId);
    const mcpServers = browserMcp ? [{
      name: browserMcp.name, command: browserMcp.command, args: browserMcp.args,
      env: Object.entries(browserMcp.env).map(([name, value]) => ({ name, value })),
    }] : [];
    if (browserMcp) {
      proc.once('exit', browserMcp.revoke);
      proc.once('error', browserMcp.revoke);
    }
    const cachedMsgs = readLocalSessionMessages(thread.sessionFile);
    const rt: AgyRuntime = {
      threadId,
      providerId: provider.id,
      providerName: provider.displayName || provider.id,
      presetId: provider.presetId,
      projectId: project.id,
      cwd: project.path,
      sessionFile: thread.sessionFile,
      permissionMode: thread.permissionMode,
      proc,
      state: 'starting',
      stderrTail: [],
      stdoutBuffer: Buffer.alloc(0),
      pending: new Map(),
      pendingPermissions: new Map(),

      reqSeq: 0,
      sessionId: null,
      injectedSkillsSignature: '',
      sentChineseLocaleHint: false,
      supportsImages: true,
      availableModels: [],
      currentModel: null,
      thinkingLevel: 'medium',
      availableThinkingLevels: ['off', 'low', 'medium', 'high'],
      modelConfigId: null,
      thinkingConfigId: null,
      commands: [],
      isStreaming: false,
      turnText: '',
      turnThinking: '',
      turnTools: new Map(),
      userMessages: cachedMsgs.filter((m) => m?.role === 'user').length,
      assistantMessages: cachedMsgs.filter((m) => m?.role === 'assistant').length,
      toolCalls: 0,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      contextWindow: 1_000_000,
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
      const reason = `Antigravity ACP 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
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
      const initRes = await this.sendJsonRpc(
        rt,
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'sigma-desk', title: 'Sigma Desk', version: '0.1.0' },
        },
        15000
      );

      if (initRes?.agentCapabilities?.promptCapabilities?.image === false) {
        rt.supportsImages = false;
      }

      let sessionRes: any = null;
      const canLoad = Boolean(initRes?.agentCapabilities?.loadSession);
      if (thread.externalSessionId && canLoad) {
        try {
          sessionRes = await this.sendJsonRpc(
            rt,
            'session/load',
            {
              sessionId: thread.externalSessionId,
              cwd: project.path,
              mcpServers,
            },
            15000
          );
          rt.sessionId = thread.externalSessionId;
        } catch {
          sessionRes = null;
        }
      }

      if (!rt.sessionId) {
        sessionRes = await this.sendJsonRpc(
          rt,
          'session/new',
          {
            cwd: project.path,
            mcpServers,
          },
          20000
        );
        rt.sessionId = String(sessionRes?.sessionId || '');
        if (!rt.sessionId) {
          throw new Error('agy acp 未返回有效 sessionId');
        }
        this.store.updateThread(threadId, { externalSessionId: rt.sessionId });
      }

      this.ingestSessionMetadata(rt, sessionRes);
      if (rt.availableModels.length === 0) {
        rt.availableModels = [
          {
            id: 'auto',
            name: `${rt.providerName} 默认模型`,
            provider: rt.providerId,
            reasoning: true,
          },
        ];
        rt.currentModel = rt.availableModels[0];
      }

      rt.state = 'ready';
      rt.error = undefined;
      this.emitStatus(rt);
      return rt;
    } catch (err: any) {
      rt.state = 'error';
      rt.error = rt.stderrTail.at(-1) || err?.message || 'Antigravity ACP 启动失败';
      this.emitStatus(rt);
      await this.stopRuntime(threadId);
      throw new Error(rt.error);
    }
  }

  private ingestSessionMetadata(rt: AgyRuntime, meta: any): void {
    if (!meta || typeof meta !== 'object') return;

    // 1. Standard ACP models block (unstable/stable ACP schema)
    const modelsBlock = meta.models;
    if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
      rt.availableModels = modelsBlock.availableModels.map((m: any) => ({
        id: String(m.modelId || m.id || ''),
        name: String(m.name || m.title || m.modelId || m.id || ''),
        provider: rt.providerId,
        reasoning: true,
      })).filter((m: AcpModelItem) => Boolean(m.id));
      const curId = String(modelsBlock.currentModelId || '');
      rt.currentModel =
        rt.availableModels.find((m) => m.id === curId) ?? rt.availableModels[0] ?? null;
    }

    // 2. Standard ACP configOptions block (models / thought_level / mode)
    const configOptions = Array.isArray(meta.configOptions) ? meta.configOptions : [];
    for (const opt of configOptions) {
      if (!opt || typeof opt !== 'object') continue;
      const cat = String(opt.category || '').toLowerCase();
      const id = String(opt.id || '').toLowerCase();
      const rawOptions = Array.isArray(opt.options) ? opt.options : [];
      const flatOptions: Array<{ value: string; name: string }> = [];
      for (const item of rawOptions) {
        if (Array.isArray(item?.options)) {
          for (const sub of item.options) {
            if (sub?.value != null) {
              flatOptions.push({ value: String(sub.value), name: String(sub.name || sub.value) });
            }
          }
        } else if (item?.value != null) {
          flatOptions.push({ value: String(item.value), name: String(item.name || item.value) });
        }
      }

      if ((cat === 'model' || id === 'model') && flatOptions.length > 0) {
        rt.modelConfigId = String(opt.id);
        rt.availableModels = flatOptions.map((o) => ({
          id: o.value,
          name: o.name,
          provider: rt.providerId,
          reasoning: true,
        }));
        const curVal = String(opt.currentValue || '');
        rt.currentModel =
          rt.availableModels.find((m) => m.id === curVal) ?? rt.availableModels[0] ?? null;
      } else if (
        (cat === 'thought_level' || /think|reason|effort/.test(id)) &&
        flatOptions.length > 0
      ) {
        rt.thinkingConfigId = String(opt.id);
        rt.availableThinkingLevels = flatOptions.map((o) => o.value);
        if (opt.currentValue) {
          rt.thinkingLevel = String(opt.currentValue);
        }
      }
    }
  }

  private handleStdoutLine(rt: AgyRuntime, rawLine: string): void {
    let msg: any;
    try {
      msg = JSON.parse(rawLine);
    } catch {
      return;
    }

    // 1. Response to our outgoing JSON-RPC request
    if (msg.id !== undefined && !msg.method) {
      const pending = rt.pending.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        rt.pending.delete(msg.id);
        if (msg.error) {
          const errMsg =
            msg.error.data?.details ||
            msg.error.message ||
            `ACP 请求失败 (${pending.method})`;
          pending.reject(new Error(String(errMsg)));
        } else {
          pending.resolve(msg.result);
        }
      }
      return;
    }

    // 2. Incoming request from ACP agent (requires JSON-RPC response)
    if (msg.id !== undefined && typeof msg.method === 'string') {
      this.handleAgentRequest(rt, msg.id, msg.method, msg.params ?? {});
      return;
    }

    // 3. Notification from ACP agent
    if (typeof msg.method === 'string') {
      this.handleAgentNotification(rt, msg.method, msg.params ?? {});
    }
  }

  private handleAgentRequest(
    rt: AgyRuntime,
    rpcId: string | number,
    method: string,
    params: Record<string, any>
  ): void {
    if (method === 'session/request_permission') {
      const rawOptions: Array<{ optionId: string; name: string; kind?: string }> = Array.isArray(
        params.options
      )
        ? params.options.map((o: any) => ({
            optionId: String(o.optionId || o.id || ''),
            name: String(o.name || o.optionId || 'Allow'),
            kind: typeof o.kind === 'string' ? o.kind : undefined,
          }))
        : [];
      const seenLabels = new Map<string, number>();
      const options = rawOptions.map((o) => {
        const base = localizeAcpPermissionOption(o);
        const count = seenLabels.get(base) ?? 0;
        seenLabels.set(base, count + 1);
        const displayLabel =
          count === 0
            ? base
            : o.name && o.name !== base
              ? `${base} (${o.name})`
              : `${base} #${count + 1}`;
        return { ...o, displayLabel };
      });
      const toolCall = params.toolCall ?? {};
      const toolKind = String(toolCall.kind || '').toLowerCase();
      const toolTitle = localizeAcpToolTitle(
        String(toolCall.title || toolCall.name || ''),
        toolKind
      );

      if (rt.permissionMode === 'full') {
        const allow =
          options.find((o) => o.kind === 'allow_always') ??
          options.find((o) => o.kind === 'allow_once') ??
          options[0];
        this.writeJsonRpcResponse(rt, rpcId, {
          outcome: allow
            ? { outcome: 'selected', optionId: allow.optionId }
            : { outcome: 'cancelled' },
        });
        return;
      }

      if (rt.permissionMode === 'readonly') {
        const safeKinds = new Set(['read', 'search', 'think', 'fetch']);
        if (safeKinds.has(toolKind)) {
          const allow =
            options.find((o) => o.kind === 'allow_once') ??
            options.find((o) => o.kind === 'allow_always') ??
            options[0];
          this.writeJsonRpcResponse(rt, rpcId, {
            outcome: allow
              ? { outcome: 'selected', optionId: allow.optionId }
              : { outcome: 'cancelled' },
          });
        } else {
          const reject =
            options.find((o) => o.kind === 'reject_once') ??
            options.find((o) => o.kind === 'reject_always');
          this.writeJsonRpcResponse(rt, rpcId, {
            outcome: reject
              ? { outcome: 'selected', optionId: reject.optionId }
              : { outcome: 'cancelled' },
          });
        }
        return;
      }

      // Approve mode: surface localized Chinese options through Pi Desk's native ExtensionUIDialog
      const dialogId = `acp_perm_${Date.now()}_${++rt.reqSeq}`;
      rt.pendingPermissions.set(dialogId, { rpcId, options });
      this.onEvent({
        threadId: rt.threadId,
        event: {
          type: 'extension_ui_request',
          id: dialogId,
          method: 'select',
          title: `${rt.providerName} 请求确认：${toolTitle}`,
          message: formatAcpPermissionMessage(toolCall),
          options: options.map((o) => o.displayLabel),
        },
      });
      return;
    }

    // Unsupported client capability
    this.writeJsonRpcError(rt, rpcId, -32601, `Client does not support method: ${method}`);
  }

  private handleAgentNotification(
    rt: AgyRuntime,
    method: string,
    params: Record<string, any>
  ): void {
    if (method !== 'session/update') return;
    const update = params.update;
    if (!update || typeof update !== 'object') return;
    const kind = String(update.sessionUpdate || update.type || '');

    switch (kind) {
      case 'agent_message_chunk': {
        const delta = extractTextFromAcpContent(update.content);
        if (delta) {
          rt.turnText += delta;
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'message_update',
              assistantMessageEvent: { type: 'text_delta', delta },
            },
          });
        }
        break;
      }

      case 'agent_thought_chunk': {
        const delta = extractTextFromAcpContent(update.content);
        if (delta) {
          rt.turnThinking += delta;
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

      case 'plan': {
        const rawEntries = Array.isArray(update.entries)
          ? update.entries
          : Array.isArray(update.steps)
            ? update.steps
            : [];
        if (rawEntries.length > 0) {
          const steps = rawEntries
            .map((e: any) => {
              const title = String(e?.content || e?.title || e?.step || '').trim();
              if (!title) return null;
              const rawSt = String(e?.status || 'pending').toLowerCase();
              const status =
                rawSt === 'completed' || rawSt === 'done'
                  ? 'done'
                  : rawSt === 'in_progress' || rawSt === 'inprogress' || rawSt === 'running'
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
        }
        break;
      }

      case 'tool_call': {
        const callId = String(update.toolCallId || `acp_tool_${Date.now()}`);
        const name = String(update.title || update.name || update.kind || 'tool');
        const args =
          update.rawInput && typeof update.rawInput === 'object'
            ? update.rawInput
            : update.rawInput
              ? { input: String(update.rawInput) }
              : {};
        const toolState: AcpToolState = {
          id: callId,
          name,
          args,
          output: '',
          startedAt: Date.now(),
          finished: false,
        };
        rt.turnTools.set(callId, toolState);
        rt.toolCalls += 1;
        this.onEvent({
          threadId: rt.threadId,
          event: {
            type: 'tool_execution_start',
            toolCallId: callId,
            toolName: name,
            args,
          },
        });
        if (update.status === 'completed' || update.status === 'failed') {
          this.finishAcpTool(rt, toolState, update);
        }
        break;
      }

      case 'tool_call_update': {
        const callId = String(update.toolCallId || '');
        if (!callId) break;
        let toolState = rt.turnTools.get(callId);
        if (!toolState) {
          toolState = {
            id: callId,
            name: String(update.title || update.kind || 'tool'),
            args:
              update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : {},
            output: '',
            startedAt: Date.now(),
            finished: false,
          };
          rt.turnTools.set(callId, toolState);
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'tool_execution_start',
              toolCallId: callId,
              toolName: toolState.name,
              args: toolState.args,
            },
          });
        } else {
          let metaChanged = false;
          if (typeof update.title === 'string' && update.title.trim() && update.title.trim() !== toolState.name) {
            toolState.name = update.title.trim();
            metaChanged = true;
          }
          if (update.rawInput && typeof update.rawInput === 'object' && Object.keys(update.rawInput).length > 0) {
            toolState.args = { ...toolState.args, ...update.rawInput };
            metaChanged = true;
          }
          if (metaChanged) {
            this.onEvent({
              threadId: rt.threadId,
              event: {
                type: 'tool_execution_start',
                toolCallId: callId,
                toolName: toolState.name,
                args: toolState.args,
              },
            });
          }
        }
        const outChunk =
          extractTextFromAcpContent(update.content) ||
          (typeof update.rawOutput === 'string'
            ? update.rawOutput
            : update.rawOutput
              ? JSON.stringify(update.rawOutput, null, 2)
              : '');
        if (outChunk) {
          toolState.output = outChunk;
          this.onEvent({
            threadId: rt.threadId,
            event: {
              type: 'tool_execution_update',
              toolCallId: callId,
              partialResult: { content: [{ type: 'text', text: outChunk }] },
            },
          });
        }
        if (
          update.status === 'completed' ||
          update.status === 'failed' ||
          update.status === 'cancelled'
        ) {
          this.finishAcpTool(rt, toolState, update);
        }
        break;
      }

      case 'available_commands_update': {
        if (Array.isArray(update.availableCommands)) {
          rt.commands = update.availableCommands
            .filter((c: any) => c?.name)
            .map((c: any) => {
              const name = String(c.name).replace(/^\//, '');
              return {
                name,
                description: localizeAcpCommandDesc(
                  name,
                  c.description ? String(c.description) : undefined
                ),
                source: 'extension' as const,
              };
            });
        }
        break;
      }

      case 'config_option_update': {
        if (Array.isArray(update.configOptions)) {
          this.ingestSessionMetadata(rt, { configOptions: update.configOptions });
        }
        break;
      }

      case 'usage_update': {
        if (typeof update.size === 'number' && update.size > 0) {
          rt.contextWindow = update.size;
        }
        if (typeof update.used === 'number' && update.used >= 0) {
          rt.contextUsedTokens = update.used;
        }
        break;
      }

      default:
        break;
    }
  }

  private finishAcpTool(rt: AgyRuntime, toolState: AcpToolState, update: any): void {
    if (toolState.finished) return;
    toolState.finished = true;
    const finalOut =
      extractTextFromAcpContent(update.content) ||
      (typeof update.rawOutput === 'string'
        ? update.rawOutput
        : update.rawOutput
          ? JSON.stringify(update.rawOutput, null, 2)
          : '') ||
      toolState.output;
    toolState.output = finalOut;
    this.onEvent({
      threadId: rt.threadId,
      event: {
        type: 'tool_execution_end',
        toolCallId: toolState.id,
        isError: update.status === 'failed' || update.status === 'cancelled',
        durationMs: Math.max(10, Date.now() - toolState.startedAt),
        result: { content: finalOut ? [{ type: 'text', text: finalOut }] : [] },
      },
    });
  }

  private writeJsonRpcResponse(rt: AgyRuntime, id: string | number, result: any): void {
    if (rt.proc.exitCode !== null || !rt.proc.stdin.writable) return;
    rt.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`, 'utf-8');
  }

  private writeJsonRpcError(
    rt: AgyRuntime,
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
    rt: AgyRuntime,
    method: string,
    params: Record<string, any>,
    timeoutMs = 30000
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      if (rt.proc.exitCode !== null || rt.proc.killed || !rt.proc.stdin.writable) {
        reject(new Error('Antigravity ACP 进程未连接'));
        return;
      }
      const id = ++rt.reqSeq;
      const timer = setTimeout(() => {
        rt.pending.delete(id);
        reject(new Error(`Antigravity ACP 请求超时: ${method}`));
      }, timeoutMs);
      rt.pending.set(id, { resolve, reject, timer, method });
      const line = `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
      rt.proc.stdin.write(line, 'utf-8', (err) => {
        if (err) {
          clearTimeout(timer);
          rt.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private sendNotification(rt: AgyRuntime, method: string, params: Record<string, any>): void {
    if (rt.proc.exitCode !== null || rt.proc.killed || !rt.proc.stdin.writable) return;
    rt.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`, 'utf-8');
  }

  private rejectAllPending(rt: AgyRuntime, err: Error): void {
    for (const [, req] of rt.pending) {
      clearTimeout(req.timer);
      req.reject(err);
    }
    rt.pending.clear();
    rt.pendingPermissions.clear();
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

      case 'get_commands': {
        const skillCmds = getSkillSlashCommandsForEngine(this.store, rt.projectId, rt.providerId);
        const existingNames = new Set(rt.commands.map((c) => c.name));
        const merged = [
          ...rt.commands,
          ...skillCmds.filter((c) => !existingNames.has(c.name)),
        ];
        return { commands: merged };
      }

      case 'get_session_stats': {
        const used = rt.contextUsedTokens ?? (rt.tokens.input + rt.tokens.output || null);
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
        if (rt.sessionId && modelId) {
          if (rt.modelConfigId) {
            const res = await this.sendJsonRpc(rt, 'session/set_config_option', {
              sessionId: rt.sessionId,
              configId: rt.modelConfigId,
              value: modelId,
            }).catch(() => null);
            if (res?.configOptions) this.ingestSessionMetadata(rt, res);
          } else {
            await this.sendJsonRpc(rt, 'session/set_model', {
              sessionId: rt.sessionId,
              modelId,
            }).catch(() => {});
          }
          const matched = rt.availableModels.find((m) => m.id === modelId);
          rt.currentModel = matched ?? { id: modelId, name: modelId, provider: 'antigravity', reasoning: true };
        }
        return rt.currentModel;
      }

      case 'set_thinking_level': {
        const level = String(payload.level || 'medium');
        rt.thinkingLevel = level;
        if (rt.sessionId && rt.thinkingConfigId) {
          const res = await this.sendJsonRpc(rt, 'session/set_config_option', {
            sessionId: rt.sessionId,
            configId: rt.thinkingConfigId,
            value: level,
          }).catch(() => null);
          if (res?.configOptions) this.ingestSessionMetadata(rt, res);
        }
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

        let finalPromptText = skillInjection.promptText;
        if (!rt.sentChineseLocaleHint && finalPromptText) {
          rt.sentChineseLocaleHint = true;
          finalPromptText = `<ui_progress_preference>Always communicate in the user's language (including replies, plan steps, questions, and option labels; keep code identifiers and paths verbatim). During multi-step tool tasks, do not stay silent until the end: write 1–2 concise sentences in the user's language before your first tool batch and whenever transitioning phases.</ui_progress_preference>\n\n${finalPromptText}`;
        }

        const acpPrompt: any[] = [];
        if (finalPromptText) acpPrompt.push({ type: 'text', text: finalPromptText });
        if (rt.supportsImages) {
          for (const img of images) {
            if (img?.data) {
              acpPrompt.push({
                type: 'image',
                data: img.data,
                mimeType: img.mimeType || 'image/png',
              });
            }
          }
        }

        rt.isStreaming = true;
        rt.state = 'streaming';
        rt.turnText = '';
        rt.turnThinking = '';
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
              model: rt.currentModel?.name || rt.currentModel?.id || 'antigravity',
            },
          },
        });

        // Fire prompt asynchronously so UI receives streaming updates immediately without RPC timeout
        void this.sendJsonRpc(
          rt,
          'session/prompt',
          {
            sessionId: rt.sessionId,
            prompt: acpPrompt,
          },
          15 * 60 * 1000
        )
          .then((promptRes) => {
            const usage = promptRes?.usage;
            const inTok = Number(usage?.inputTokens ?? usage?.input_tokens ?? 0);
            const outTok = Number(usage?.outputTokens ?? usage?.output_tokens ?? 0);
            const cacheRead = Number(usage?.cachedReadTokens ?? 0);
            const cacheWrite = Number(usage?.cachedWriteTokens ?? 0);
            if (inTok > 0 || outTok > 0) {
              rt.tokens.input += inTok;
              rt.tokens.output += outTok;
              rt.tokens.cacheRead += cacheRead;
              rt.tokens.cacheWrite += cacheWrite;
              rt.tokens.total += inTok + outTok + cacheRead + cacheWrite;
            }
            this.finalizeTurn(rt, false, undefined, {
              input: inTok,
              output: outTok,
              cacheRead,
              cacheWrite,
            });
          })
          .catch((err) => {
            this.finalizeTurn(rt, true, err?.message || String(err));
          });

        return { ok: true };
      }

      case 'abort': {
        if (rt.sessionId) {
          this.sendNotification(rt, 'session/cancel', { sessionId: rt.sessionId });
        }
        return { ok: true };
      }

      case 'clear_queue':
      case 'set_session_name':
      case 'set_auto_compaction':
      case 'set_auto_retry':
        return { ok: true };

      default:
        throw new Error(`Antigravity ACP 模式暂不支持命令：${type}`);
    }
  }

  private finalizeTurn(
    rt: AgyRuntime,
    isError: boolean,
    errorMessage?: string,
    usage?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  ): void {
    const contentBlocks: any[] = [];
    if (rt.turnThinking.trim()) {
      contentBlocks.push({ type: 'thinking', thinking: rt.turnThinking });
    }
    for (const tool of rt.turnTools.values()) {
      if (!tool.finished) {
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
      contentBlocks.push({
        type: 'toolCall',
        id: tool.id,
        name: tool.name,
        arguments: tool.args,
      });
    }
    if (rt.turnText) {
      contentBlocks.push({ type: 'text', text: rt.turnText });
    }

    const now = Date.now();
    const modelLabel = rt.currentModel?.name || rt.currentModel?.id || 'antigravity';
    const inTok = Number(usage?.input) || 0;
    const outTok = Number(usage?.output) || 0;
    const cacheRead = Number(usage?.cacheRead) || 0;
    const cacheWrite = Number(usage?.cacheWrite) || 0;
    const assistantMsg: Record<string, any> = {
      role: 'assistant',
      api: 'openai-completions',
      provider: 'antigravity',
      model: rt.currentModel?.id || 'antigravity',
      responseModel: modelLabel,
      content: contentBlocks,
      usage: {
        input: inTok,
        output: outTok,
        cacheRead,
        cacheWrite,
        totalTokens: inTok + outTok + cacheRead + cacheWrite,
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
        isError: false,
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

  public sendExtensionUIResponse(threadId: string, response: Record<string, any>): boolean {
    const rt = this.runtimes.get(threadId);
    if (!rt) return false;
    const dialogId = String(response.id || '');
    const pending = rt.pendingPermissions.get(dialogId);
    if (!pending) return false;
    rt.pendingPermissions.delete(dialogId);

    if (response.cancelled || !response.value) {
      this.writeJsonRpcResponse(rt, pending.rpcId, { outcome: { outcome: 'cancelled' } });
      return true;
    }

    const chosen =
      pending.options.find(
        (o) =>
          o.displayLabel === response.value ||
          o.name === response.value ||
          o.optionId === response.value
      ) ?? pending.options[0];
    this.writeJsonRpcResponse(rt, pending.rpcId, {
      outcome: chosen
        ? { outcome: 'selected', optionId: chosen.optionId }
        : { outcome: 'cancelled' },
    });
    return true;
  }

  public async stopRuntime(threadId: string): Promise<void> {
    const rt = this.runtimes.get(threadId);
    if (!rt) return;
    this.runtimes.delete(threadId);
    this.rejectAllPending(rt, new Error('Antigravity ACP 运行时已关闭'));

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
      }, 2000);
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
        engine: 'agy',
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
