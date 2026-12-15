import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const actions = {
  'cli-check': 'CLI 检测',
  'cli-test': 'CLI 测试连接',
  'cli-connect': 'CLI 会话连接',
  'voice-install': '离线模型安装',
  'update-check': '应用检查更新',
  'update-download': '应用下载更新',
  'update-install': '应用启动安装',
} as const;
const results = { started: '开始', ok: '成功', missing: '未找到', failed: '失败' } as const;
const reasons = {
  missing_command: '找不到可执行命令或文件',
  permission_denied: '系统拒绝访问',
  timeout: '操作超时',
  invalid_config: '配置值无效',
  process_error: 'CLI 退出或未返回版本',
  authentication: '账号未登录或凭据无效',
  network: '网络请求失败',
  integrity: '文件校验失败',
  unknown: '未分类错误',
} as const;

export type DiagnosticAction = keyof typeof actions;
export type DiagnosticReason = keyof typeof reasons;
export interface DiagnosticEvent {
  action: DiagnosticAction;
  result: keyof typeof results;
  reason?: DiagnosticReason;
  preset?: string;
  cliVersion?: string | null;
  customPath?: boolean;
  elapsedMs?: number;
}

interface StoredEvent extends DiagnosticEvent {
  at: number;
  release: string;
}

const maxRecords = 250;
const retentionMs = 7 * 24 * 60 * 60 * 1000;
const maxFileBytes = 256 * 1024;

function safeVersion(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim().match(/^(?:[a-z][a-z0-9-]{0,24}\s+)?v?(\d{1,5}\.\d{1,5}\.\d{1,5})(?:[-+][a-z0-9.-]{1,30})?$/i)?.[1];
}

export function diagnosticReason(error: unknown): DiagnosticReason {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  const text = typeof error === 'string' ? error : error instanceof Error ? `${error.name} ${error.message}` : '';
  if (code === 'ENOENT' || /\bENOENT\b|找不到.*(?:CLI|命令|文件)|未检测到.*CLI|不是内部或外部命令|not recognized as an internal or external command|command not found/i.test(text)) return 'missing_command';
  if (code === 'EACCES' || code === 'EPERM' || /\b(?:EACCES|EPERM)\b|permission denied|access is denied|拒绝访问/i.test(text)) return 'permission_denied';
  if (code === 'ETIMEDOUT' || /\b(?:ETIMEDOUT|TimeoutError|AbortError)\b|timed? out|超时/i.test(text)) return 'timeout';
  if (error instanceof TypeError && !/fetch failed|network/i.test(text)) return 'invalid_config';
  if (/not logged in|unauthori[sz]ed|(?:HTTP\s*)?\b401\b|凭据无效|未登录/i.test(text)) return 'authentication';
  if (/sha-?256|sha-?512|checksum|integrity|校验|Unexpected update manifest/i.test(text)) return 'integrity';
  if (/fetch failed|net::|ENOTFOUND|ECONNRESET|ECONNREFUSED|network|\bHTTP\s+[45]\d\d\b|下载失败|网络/i.test(text)) return 'network';
  if (/exit code|command failed|\bspawn\b|进程退出/i.test(text)) return 'process_error';
  return 'unknown';
}

export class DiagnosticsLog {
  private records: StoredEvent[] = [];
  private persisted = true;

  constructor(
    private readonly filename: string,
    private readonly platform: { version: string; os: string; arch: string; packaged: boolean },
    private readonly presetIds: ReadonlySet<string>,
  ) {
    try {
      if (fs.statSync(filename).size > maxFileBytes) { this.persist(); return; }
      const raw = fs.readFileSync(filename, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.records = parsed.flatMap((value) => this.clean(value) ?? []).slice(-maxRecords);
        if (JSON.stringify(this.records) !== raw) this.persist();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.persisted = false;
    }
  }

  private clean(value: unknown): StoredEvent | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const event = value as StoredEvent;
    const now = Date.now();
    if (typeof event.action !== 'string' || !Object.hasOwn(actions, event.action) ||
      typeof event.result !== 'string' || !Object.hasOwn(results, event.result) ||
      !Number.isSafeInteger(event.at) || event.at < now - retentionMs || event.at > now + 60_000) return undefined;
    return {
      at: event.at,
      release: safeVersion(event.release) ?? '未知',
      action: event.action,
      result: event.result,
      reason: typeof event.reason === 'string' && Object.hasOwn(reasons, event.reason) ? event.reason : undefined,
      preset: typeof event.preset === 'string' ? this.presetIds.has(event.preset) ? event.preset : 'custom' : undefined,
      cliVersion: safeVersion(event.cliVersion),
      customPath: typeof event.customPath === 'boolean' ? event.customPath : undefined,
      elapsedMs: Number.isSafeInteger(event.elapsedMs) && event.elapsedMs! >= 0 ? Math.min(event.elapsedMs!, 86_400_000) : undefined,
    };
  }

  private persist(): void {
    const pending = `${this.filename}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(pending, JSON.stringify(this.records), { encoding: 'utf8', flag: 'wx' });
      fs.renameSync(pending, this.filename);
      this.persisted = true;
    } catch {
      this.persisted = false;
      try { fs.unlinkSync(pending); } catch { /* A failed write may leave no temporary file. */ }
    }
  }

  record(...events: DiagnosticEvent[]): void {
    const at = Date.now();
    const attached = events.flatMap((event) => this.clean({ ...event, at, release: this.platform.version }) ?? []);
    this.records = [...this.records.filter((event) => event.at >= at - retentionMs), ...attached].slice(-maxRecords);
    this.persist();
  }

  report(): { text: string; count: number; persisted: boolean } {
    const active = this.records.filter((event) => event.at >= Date.now() - retentionMs);
    if (active.length !== this.records.length) {
      this.records = active;
      this.persist();
    }
    const lines = [
      'Sigma Desk 诊断报告',
      `应用版本 ${safeVersion(this.platform.version) ?? '未知'} · ${this.platform.packaged ? '安装版' : '开发版'}`,
      `系统 ${this.platform.os} · ${this.platform.arch}`,
      '',
      ...active.map((event) => [
        new Date(event.at).toISOString(), `v${event.release}`, actions[event.action], event.preset,
        results[event.result], event.reason ? reasons[event.reason] : undefined,
        event.cliVersion ? `CLI ${event.cliVersion}` : undefined,
        event.customPath === undefined ? undefined : event.customPath ? '自定义路径' : '默认路径',
        event.elapsedMs === undefined ? undefined : `${event.elapsedMs} ms`,
      ].filter(Boolean).join(' · ')),
    ];
    return { text: `${lines.join('\n')}\n`, count: active.length, persisted: this.persisted };
  }
}
