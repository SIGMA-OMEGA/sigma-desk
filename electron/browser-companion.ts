import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { BROWSER_COMPANION_PORT, safeBrowserUrl, type BrowserConnectionInfo, type BrowserTabInfo } from './browser-protocol';

const ONLINE_MS = 40_000;
const REVOKED_TTL_MS = 24 * 60 * 60_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
type Profile = Omit<BrowserConnectionInfo, 'online'> & { origin: string; secretHash: string };
type RevokedProfile = { origin: string; secretHash: string; expiresAt: number };
type Inventory = { seenAt: number; tabs: BrowserTabInfo[] };
type MessageProof = { key: string; nonce: string };
type PendingCommand = {
  id: string;
  payload: object;
  sent: boolean;
  timer: NodeJS.Timeout;
  resolve: (value: any) => void;
  reject: (error: Error) => void;
};
const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const signature = (key: string, message: string) => crypto.createHmac('sha256', key).update(message).digest('hex');

function reply(res: http.ServerResponse, status: number, value: unknown, proof?: MessageProof) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(value);
  if (proof) res.setHeader('X-Sigma-Proof', signature(proof.key, 'reply\n' + proof.nonce + '\n' + body));
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function json(req: http.IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const data of req) {
    size += data.length;
    if (size > MAX_BODY_BYTES) throw new Error('请求过大。');
    chunks.push(Buffer.from(data));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return { raw, body: JSON.parse(raw || '{}') };
}

function parseInventoryTabs(profile: Profile, body: any): BrowserTabInfo[] | null {
  if (!Array.isArray(body?.tabs) || typeof body?.instance !== 'string' || !/^[a-f0-9-]{36}$/.test(body.instance)) {
    return null;
  }
  const tabs: BrowserTabInfo[] = [];
  for (const tab of body.tabs.slice(0, 400)) {
    if (!Number.isSafeInteger(tab?.id) || tab.id < 0 || !safeBrowserUrl(tab.url)) continue;
    tabs.push({
      id: 'external/' + profile.id + '/' + body.instance + '/' + tab.id,
      browser: profile.browser,
      profile: profile.profile,
      title: String(tab.title || '').slice(0, 300),
      url: tab.url,
      ...(tab.active ? { active: true } : {}),
    });
  }
  tabs.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
  return tabs;
}

function tabsFingerprint(tabs: BrowserTabInfo[]) {
  return tabs.map((t) => `${t.id}\t${t.active ? 1 : 0}\t${t.url}\t${t.title}`).join('\n');
}

export class BrowserCompanion {
  private server?: http.Server;
  private profiles: Profile[] = [];
  private readonly inventory = new Map<string, Inventory>();
  private readonly revoked = new Map<string, RevokedProfile>();
  private readonly polling = new Map<string, { res: http.ServerResponse; timer: NodeJS.Timeout; proof: MessageProof }>();
  private readonly pending = new Map<string, PendingCommand>();
  private readonly nonces = new Map<string, number>();
  private pair?: { code: string; expiresAt: number };
  public error?: string;

  constructor(private readonly file: string, private readonly onChange?: () => void) {}

  async start(port = BROWSER_COMPANION_PORT) {
    try {
      if (fs.existsSync(this.file)) {
        const profiles: Profile[] = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.profiles = profiles.filter((profile) =>
          /^[0-9a-f-]{36}$/.test(profile.id) && /^[0-9a-f]{64}$/.test(profile.secretHash) &&
          /^chrome-extension:\/\/[a-p]{32}$/.test(profile.origin) &&
          ['chrome-existing', 'edge-existing'].includes(profile.browser) && typeof profile.profile === 'string');
      }
      const server = http.createServer((req, res) => {
        void this.handle(req, res).catch(() => reply(res, 400, { error: '无效的桥接请求。' }));
      });
      this.server = server;
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      const address = server.address();
      return typeof address === 'object' && address ? address.port : port;
    } catch (error) {
      this.error = (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? '浏览器连接端口已被占用，请关闭其他 Desk 窗口后重试。'
        : '浏览器连接服务无法启动。';
      this.server = undefined;
      return undefined;
    }
  }

  private save(profiles: Profile[]) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(profiles), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
    this.profiles = profiles;
  }

  createPairingCode() {
    if (!this.server?.listening) throw new Error(this.error || '浏览器连接服务尚未启动。');
    this.pair = { code: crypto.randomBytes(15).toString('base64url'), expiresAt: Date.now() + 5 * 60_000 };
    return this.pair;
  }

  connections(): BrowserConnectionInfo[] {
    return this.profiles.map(({ id, browser, profile }) => ({ id, browser, profile, online: this.isOnline(id) }));
  }

  private isOnline(id: string) {
    return Date.now() - (this.inventory.get(id)?.seenAt ?? 0) < ONLINE_MS;
  }

  tabs(): BrowserTabInfo[] {
    return [...this.inventory]
      .flatMap(([id, current]) => this.isOnline(id) ? current.tabs : [])
      .sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
  }

  revoke(id: string) {
    const target = this.profiles.find((profile) => profile.id === id);
    if (target) {
      const now = Date.now();
      for (const [key, item] of this.revoked) {
        if (item.expiresAt <= now) this.revoked.delete(key);
      }
      if (this.revoked.size >= 64) {
        const oldest = this.revoked.keys().next().value;
        if (oldest) this.revoked.delete(oldest);
      }
      this.revoked.set(target.id, {
        origin: target.origin,
        secretHash: target.secretHash,
        expiresAt: now + REVOKED_TTL_MS,
      });
    }
    this.save(this.profiles.filter((profile) => profile.id !== id));
    this.inventory.delete(id);
    this.finishPoll(id, 401, { error: '此连接已撤销。', revoked: true });
    this.finishCommand(id, new Error('浏览器连接已撤销。'));
    this.onChange?.();
  }

  private finishPoll(id: string, status: number, response: unknown) {
    const poll = this.polling.get(id);
    if (!poll) return;
    this.polling.delete(id);
    clearTimeout(poll.timer);
    reply(poll.res, status, response, poll.proof);
  }

  private finishCommand(id: string, error?: Error, value?: unknown) {
    const command = this.pending.get(id);
    if (!command) return;
    this.pending.delete(id);
    clearTimeout(command.timer);
    if (error) command.reject(error);
    else command.resolve(value);
  }

  private dispatch(id: string) {
    const command = this.pending.get(id);
    if (!command || command.sent || !this.polling.has(id)) return;
    command.sent = true;
    this.finishPoll(id, 200, { command: { id: command.id, payload: command.payload } });
  }

  send(tabId: string, payload: object): Promise<any> {
    const [, id, instance, nativeId] = tabId.split('/');
    if (!id || !this.isOnline(id) || !this.inventory.get(id)?.tabs.some((tab) => tab.id === tabId)) {
      throw new Error('标签页已关闭或扩展已断开，请重新选择。');
    }
    if (this.pending.has(id)) throw new Error('该浏览器正在执行另一条操作。');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.finishCommand(id, new Error('浏览器响应超时，请先检查目标页再重试。')), 24_000);
      this.pending.set(id, { id: crypto.randomUUID(), payload: { ...payload, instance, tabId: Number(nativeId) }, sent: false, timer, resolve, reject });
      this.dispatch(id);
    });
  }

  private updateInventoryFor(id: string, tabs: BrowserTabInfo[]) {
    const prev = this.inventory.get(id);
    const wasOnline = this.isOnline(id);
    const changed = !wasOnline || !prev || tabsFingerprint(prev.tabs) !== tabsFingerprint(tabs);
    this.inventory.set(id, { seenAt: Date.now(), tabs });
    if (changed) this.onChange?.();
  }

  private verify(key: string, route: string, auth: string, raw: string): MessageProof | undefined {
    const [stamp, nonce, sent] = auth.split('.');
    const time = Number(stamp);
    const now = Date.now();
    if (!Number.isSafeInteger(time) || Math.abs(now - time) > 30_000 || !/^[a-f0-9-]{36}$/.test(nonce ?? '') || !/^[a-f0-9]{64}$/.test(sent ?? '')) return;
    const expected = signature(key, 'request\n' + route + '\n' + stamp + '\n' + nonce + '\n' + raw);
    if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sent, 'hex'))) return;
    for (const [value, expires] of this.nonces) if (expires <= now) this.nonces.delete(value);
    if (this.nonces.has(nonce)) return;
    this.nonces.set(nonce, time + 30_001);
    return { key, nonce };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const origin = req.headers.origin ?? '';
    if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin) || req.socket.localAddress !== '127.0.0.1') {
      reply(res, 403, { error: '只允许本机浏览器扩展连接。' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Expose-Headers', 'X-Sigma-Proof');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST' || !['/pair', '/poll', '/inventory', '/result', '/disconnect'].includes(req.url ?? '')) {
      reply(res, 404, { error: '无效的连接路径。' });
      return;
    }

    const route = req.url!;
    const header = req.headers.authorization ?? '';
    const { raw, body } = await json(req);
    if (route === '/pair') {
      const proof = this.pair && this.pair.expiresAt > Date.now() && header.startsWith('Pair ')
        ? this.verify(this.pair.code, route, header.slice(5), raw) : undefined;
      if (!proof ||
        !['chrome-existing', 'edge-existing'].includes(body.browser) || this.profiles.length >= 16) {
        reply(res, 401, { error: '连接码无效或已过期，请在 Desk 重新生成。' }, proof);
        return;
      }
      const secret = crypto.randomBytes(32).toString('hex');
      const profile: Profile = {
        id: crypto.randomUUID(), browser: body.browser, origin, secretHash: digest(secret),
        profile: String(body.profile || (body.browser === 'edge-existing' ? 'Edge' : 'Chrome')).slice(0, 64),
      };
      this.save([...this.profiles, profile]);
      this.pair = undefined;
      reply(res, 200, { credential: profile.id + '.' + secret }, proof);
      this.onChange?.();
      return;
    }

    const token = header.startsWith('Desk ') ? header.slice(5) : '';
    const separator = token.indexOf('.');
    const id = separator > 0 ? token.slice(0, separator) : '';
    const profile = id ? this.profiles.find((item) => item.id === id && item.origin === origin) : undefined;
    if (!profile) {
      const revoked = id ? this.revoked.get(id) : undefined;
      const revokedProof = revoked && revoked.origin === origin && revoked.expiresAt > Date.now()
        ? this.verify(revoked.secretHash, route, token.slice(separator + 1), raw)
        : undefined;
      reply(res, 401, { error: '此连接已撤销，请重新配对。', revoked: true }, revokedProof);
      return;
    }
    const proof = this.verify(profile.secretHash, route, token.slice(separator + 1), raw);
    if (!proof) {
      reply(res, 401, { error: '此连接已撤销，请重新配对。' });
      return;
    }
    if (req.url === '/disconnect') {
      this.revoke(id);
      reply(res, 200, {}, proof);
      return;
    }
    if (req.url === '/result') {
      const refreshed = body.inventory ? parseInventoryTabs(profile, body.inventory) : null;
      if (refreshed) this.updateInventoryFor(id, refreshed);
      const command = this.pending.get(id);
      if (command?.sent && command.id === body.id) {
        this.finishCommand(id, typeof body.error === 'string' ? new Error(body.error.slice(0, 800)) : undefined, body.value);
      }
      reply(res, 200, {}, proof);
      return;
    }
    const tabs = parseInventoryTabs(profile, body);
    if (!tabs) {
      reply(res, 400, { error: '无效的标签页列表。' }, proof);
      return;
    }
    this.updateInventoryFor(id, tabs);
    if (req.url === '/inventory') {
      reply(res, 200, {}, proof);
      return;
    }

    this.finishPoll(id, 200, {});
    const timer = setTimeout(() => this.finishPoll(id, 200, {}), 12_000);
    this.polling.set(id, { res, timer, proof });
    res.once('close', () => {
      if (this.polling.get(id)?.res === res) {
        this.polling.delete(id);
        clearTimeout(timer);
      }
    });
    this.dispatch(id);
  }

  stop() {
    for (const id of this.pending.keys()) this.finishCommand(id, new Error('Desk 已关闭。'));
    for (const id of this.polling.keys()) this.finishPoll(id, 200, {});
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = undefined;
    this.inventory.clear();
  }
}
