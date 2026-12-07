import type { WebContents } from 'electron';
import type { AppStore } from './store';
import { BrowserCompanion } from './browser-companion';
import { pageAction, type PageActionInput } from './browser-page';
import {
  safeBrowserUrl,
  type BrowserControlState,
  type BrowserKey,
  type BrowserScrollDirection,
  type BrowserTabInfo,
  type BrowserTarget,
  type BrowserToolInput,
} from './browser-protocol';

type Selection = { tabId: string; origins: Set<string> };
type BuiltinTab = { guest: WebContents; panelId: string };
type BuiltinWorld = { url: string; frameId: string; contextId: number };
type Confirmation = (threadId: string, message: string, detail: string, signal?: AbortSignal) => Promise<boolean>;

const VALID_KEYS = new Set<BrowserKey>(['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']);
const VALID_DIRECTIONS = new Set<BrowserScrollDirection>(['down', 'up', 'top', 'bottom']);
const REF_PATTERN = /^e[a-f0-9]{10}-\d{1,3}$/;

function effectivePort(protocol: string, explicit?: string): string {
  if (explicit) return explicit;
  return protocol === 'https:' ? '443' : '80';
}

export function matchesBrowserRule(url: URL, rule: string): boolean {
  const value = rule.trim();
  if (!value) return false;
  if (value.includes('://')) {
    const match = value.match(/^(https?):\/\/([^/?#:]+)(?::(\*|\d{1,5}))?(\/.*)?$/i);
    if (match) {
      const scheme = match[1].toLowerCase();
      if (url.protocol !== scheme + ':') return false;
      const rawHost = match[2].toLowerCase().replace(/\.$/, '');
      const isWildcard = rawHost.startsWith('*.');
      const host = isWildcard ? rawHost.slice(2) : rawHost;
      if (!host) return false;
      const hostMatched = isWildcard
        ? url.hostname === host || url.hostname.endsWith('.' + host)
        : url.hostname === host;
      if (!hostMatched) return false;
      const rulePort = match[3];
      if (rulePort !== '*') {
        if (effectivePort(url.protocol, url.port) !== effectivePort(scheme + ':', rulePort)) return false;
      }
      const prefix = (match[4] || '').replace(/\/$/, '');
      return !prefix || url.pathname === prefix || url.pathname.startsWith(prefix + '/');
    }
    const scoped = safeBrowserUrl(value);
    if (!scoped || scoped.origin !== url.origin) return false;
    const prefix = scoped.pathname.replace(/\/$/, '');
    return !prefix || url.pathname === prefix || url.pathname.startsWith(prefix + '/');
  }

  const hostAndPort = value.split('/')[0] || '';
  const match = hostAndPort.match(/^([^:]+)(?::(\*|\d{1,5}))?$/);
  if (!match) return false;
  const hostname = match[1].toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
  if (!hostname || !(url.hostname === hostname || url.hostname.endsWith('.' + hostname))) return false;
  const rulePort = match[2];
  if (!rulePort || rulePort === '*') return true;
  return effectivePort(url.protocol, url.port) === rulePort;
}

function friendlyBuiltinDebuggerError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/another debugger is already attached/i.test(message)) {
    return new Error('内置网页调试器被占用，请关闭对应开发者工具后重试。');
  }
  return error instanceof Error ? error : new Error(message);
}

export class BrowserControl {
  private readonly builtin = new Map<string, BuiltinTab>();
  private readonly builtinWorlds = new Map<number, BuiltinWorld>();
  private readonly selections = new Map<string, Selection>();
  private readonly busy = new Set<string>();

  constructor(
    private readonly store: AppStore,
    public readonly companion: BrowserCompanion,
    private readonly confirm: Confirmation,
    private readonly focusBuiltin: (panelId: string) => void,
    private readonly onStateChanged?: () => void,
  ) {}

  private target(): BrowserTarget {
    const value = this.store.getSettings().browser?.agentBrowser;
    return value === 'chrome-existing' || value === 'edge-existing' ? value : 'builtin';
  }

  private mode() {
    return this.store.getSettings().browser?.actuationMode ?? 'default';
  }

  private enabled() {
    return this.mode() !== 'disabled';
  }

  registerBuiltin(guest: WebContents, panelId: string) {
    if (guest.isDestroyed() || guest.getType() !== 'webview') return;
    const id = 'builtin/' + guest.id;
    const isNew = !this.builtin.has(id);
    if (isNew) {
      guest.on('did-navigate', () => {
        this.builtinWorlds.delete(guest.id);
        this.onStateChanged?.();
      });
      guest.once('destroyed', () => {
        this.builtin.delete(id);
        this.builtinWorlds.delete(guest.id);
        this.onStateChanged?.();
      });
    }
    this.builtin.set(id, { guest, panelId });
    if (isNew) this.onStateChanged?.();
  }

  private tabs(): BrowserTabInfo[] {
    const target = this.target();
    if (target !== 'builtin') return this.companion.tabs().filter((tab) => tab.browser === target);
    return [...this.builtin].flatMap(([id, { guest }]) => {
      if (guest.isDestroyed() || !safeBrowserUrl(guest.getURL())) return [];
      return [{ id, browser: target, profile: 'Desk', title: guest.getTitle(), url: guest.getURL() }];
    });
  }

  state(threadId?: string): BrowserControlState {
    const enabled = this.enabled();
    const tabs = enabled ? this.tabs() : [];
    const selection = threadId && this.selections.get(threadId);
    return {
      enabled, target: this.target(), tabs,
      selection: selection ? tabs.find((tab) => tab.id === selection.tabId) : undefined,
      connections: this.companion.connections(), companionError: this.companion.error,
    };
  }

  clear(threadId: string) {
    if (this.selections.delete(threadId)) this.onStateChanged?.();
  }

  private assertAllowed(url: URL) {
    if (!this.enabled()) throw new Error('浏览器代理已在设置中关闭。');
    if (this.store.getSettings().browser?.deniedUrls?.some((rule) => matchesBrowserRule(url, rule))) {
      throw new Error('该页面在浏览器禁止访问列表中。');
    }
  }

  bind(threadId: string, tabId: string, expectedUrl: string) {
    if (!this.enabled() || !this.store.getThread(threadId)) throw new Error('当前会话无法使用浏览器代理。');
    const tab = this.tabs().find((item) => item.id === tabId);
    const url = safeBrowserUrl(tab?.url);
    if (!tab || !url || tab.url !== expectedUrl) throw new Error('标签页已切换或关闭，请重新选择。');
    this.assertAllowed(url);
    this.selections.set(threadId, { tabId, origins: new Set([url.origin]) });
    const builtin = this.builtin.get(tabId);
    if (builtin) this.focusBuiltin(builtin.panelId);
    this.onStateChanged?.();
    return tab;
  }

  private async authorize(threadId: string, selection: Selection, url: URL, signal?: AbortSignal) {
    this.assertAllowed(url);
    if (selection.origins.has(url.origin)) return;
    const allowlist = this.store.getSettings().browser?.allowedUrls ?? [];
    const allowedByRule = allowlist.some((rule) => matchesBrowserRule(url, rule));
    if (allowedByRule || (this.mode() === 'auto' && allowlist.length === 0)) {
      selection.origins.add(url.origin);
      return;
    }
    if (!(await this.confirm(threadId, '允许浏览器代理访问此网站？', url.origin, signal))) {
      throw new Error('用户未授权访问该网站。');
    }
    this.assertAllowed(url);
    selection.origins.add(url.origin);
  }

  private async builtinIsolatedEval(guest: WebContents, expectedUrl: string, expression: string, timeoutMs: number) {
    const driver = guest.debugger;
    let cached = this.builtinWorlds.get(guest.id);
    if (cached && cached.url !== expectedUrl) {
      this.builtinWorlds.delete(guest.id);
      cached = undefined;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      let world = attempt === 0 ? cached : undefined;
      if (!world) {
        const frame = await driver.sendCommand('Page.getFrameTree');
        const frameId = frame.frameTree.frame.id;
        const created = await driver.sendCommand('Page.createIsolatedWorld', {
          frameId,
          worldName: 'Sigma Desk Browser',
        });
        world = { url: expectedUrl, frameId, contextId: created.executionContextId };
        this.builtinWorlds.set(guest.id, world);
      }
      try {
        return await driver.sendCommand('Runtime.evaluate', {
          expression,
          contextId: world.contextId,
          returnByValue: true,
          awaitPromise: true,
          timeout: timeoutMs,
        });
      } catch (err) {
        this.builtinWorlds.delete(guest.id);
        if (attempt === 1) throw err;
      }
    }
  }

  private async builtinCommand(
    tab: BrowserTabInfo,
    input: Record<string, any> & { action: string; url?: string; script?: string; ms?: number },
    signal?: AbortSignal,
  ) {
    const entry = this.builtin.get(tab.id);
    if (!entry || entry.guest.isDestroyed()) throw new Error('内置网页已关闭。');
    const guest = entry.guest;
    if (guest.getURL() !== tab.url) throw new Error('页面已切换，请重新获取快照。');
    if (input.action === 'navigate' && input.url) {
      this.builtinWorlds.delete(guest.id);
      await guest.loadURL(input.url);
      return { url: guest.getURL(), title: guest.getTitle(), state: 'complete' };
    }

    const driver = guest.debugger;
    try {
      if (!driver.isAttached()) driver.attach('1.3');
    } catch (err) {
      throw friendlyBuiltinDebuggerError(err);
    }
    if (guest.getURL() !== tab.url) throw new Error('页面已切换，请重新获取快照。');
    if (input.action === 'screenshot') {
      this.focusBuiltin(entry.panelId);
      await new Promise((resolve) => setTimeout(resolve, 120));
      signal?.throwIfAborted();
      let timer: NodeJS.Timeout | undefined;
      const screen = await Promise.race([
        driver.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 65, captureBeyondViewport: false, fromSurface: true }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('截图超时，请展开右侧网页后重试。')), 8000); }),
      ]).finally(() => clearTimeout(timer));
      if (guest.getURL() !== tab.url) throw new Error('截图期间页面发生了变化。');
      return { image: { data: screen.data, mimeType: 'image/jpeg' } };
    }

    const timeoutMs = input.action === 'wait'
      ? Math.max(5000, Math.min(5000, Math.round(Number(input.ms) || 1000)) + 3000)
      : 5000;
    if (input.action === 'evaluate') {
      const guardedEval = 'if (location.href !== ' + JSON.stringify(tab.url) + ') throw new Error("页面已切换");';
      const evaluated = await driver.sendCommand('Runtime.evaluate', {
        expression: '(async () => {' + guardedEval + 'return await eval(' + JSON.stringify(input.script) + ');})()',
        returnByValue: true,
        awaitPromise: true,
        timeout: timeoutMs,
      });
      if (evaluated.exceptionDetails) {
        throw new Error(String(evaluated.exceptionDetails.exception?.description || evaluated.exceptionDetails.text).slice(0, 800));
      }
      return { value: evaluated.result?.value ?? null };
    }

    const evaluated = await this.builtinIsolatedEval(
      guest,
      tab.url,
      '(' + pageAction.toString() + ')(' + JSON.stringify(input) + ')',
      timeoutMs,
    );
    if (evaluated.exceptionDetails) {
      throw new Error(String(evaluated.exceptionDetails.exception?.description || evaluated.exceptionDetails.text).slice(0, 800));
    }
    return evaluated.result?.value;
  }

  private command(tab: BrowserTabInfo, input: Record<string, any> & { action: string }, signal?: AbortSignal) {
    const payload = { ...input, expectedUrl: tab.url };
    return tab.browser === 'builtin' ? this.builtinCommand(tab, payload, signal) : this.companion.send(tab.id, payload);
  }

  async run(threadId: string, input: BrowserToolInput, signal?: AbortSignal): Promise<any> {
    signal?.throwIfAborted();
    const thread = this.store.getThread(threadId);
    if (!thread || !this.enabled()) throw new Error('当前会话无法使用浏览器代理。');
    if (input.action === 'list') {
      const { target, selection, tabs } = this.state(threadId);
      return { target, selectedTabId: selection?.id, tabs: tabs.filter((tab) => {
        const url = safeBrowserUrl(tab.url);
        return url && !this.store.getSettings().browser?.deniedUrls?.some((rule) => matchesBrowserRule(url, rule));
      }).slice(0, 50) };
    }
    const selection = this.selections.get(threadId);
    if (input.action === 'select') {
      if (typeof input.tabId !== 'string') throw new Error('请输入标签页 ID。');
      const tab = this.tabs().find((item) => item.id === input.tabId);
      const url = safeBrowserUrl(tab?.url);
      if (!tab || !url) throw new Error('找不到标签页，请重新列出。');
      this.assertAllowed(url);
      if (selection?.tabId !== tab.id && !(await this.confirm(
        threadId,
        '允许此会话操作这个标签页？',
        tab.profile + ' · ' + tab.title + '\n' + url.origin,
        signal,
      ))) {
        throw new Error('用户未授权使用该标签页。');
      }
      signal?.throwIfAborted();
      return this.bind(threadId, tab.id, tab.url);
    }

    const tab = this.tabs().find((candidate) => candidate.id === selection?.tabId);
    const url = safeBrowserUrl(tab?.url);
    if (!selection || !tab || !url) throw new Error('请在聊天工具栏选择一个已打开的标签页，或者先列出并请求绑定。');
    if (!['navigate', 'snapshot', 'click', 'type', 'press', 'scroll', 'wait', 'evaluate', 'screenshot'].includes(input.action)) {
      throw new Error('不支持的浏览器操作。');
    }
    const mutation = !['snapshot', 'screenshot', 'scroll', 'wait'].includes(input.action);
    if (mutation && thread.permissionMode === 'readonly') {
      throw new Error('只读会话仅支持获取网页状态、滚动、等待和截图。');
    }
    if (this.busy.has(tab.id)) throw new Error('该标签页正在执行另一条操作。');
    this.busy.add(tab.id);
    try {
      await this.authorize(threadId, selection, url, signal);
      let request: Record<string, any> = { action: input.action };
      let summary = '';
      let sensitive = false;
      let destination: URL | null = null;

      if (input.action === 'navigate') {
        destination = safeBrowserUrl(input.url);
        if (!destination) throw new Error('仅支持在已绑定的标签页打开 HTTP 或 HTTPS 地址。');
        request.url = destination.href;
        summary = destination.href;
      } else if (input.action === 'click' || input.action === 'type') {
        if (typeof input.ref !== 'string' || !REF_PATTERN.test(input.ref)) throw new Error('请提供网页快照中的控件引用。');
        const info = await this.command(tab, { action: 'inspect', ref: input.ref }, signal);
        if (!info?.identity) throw new Error('控件已变化，请重新获取网页快照。');
        if (info.unsafeLink) throw new Error('此链接仅可手动打开。');
        destination = input.action === 'click' ? safeBrowserUrl(info.href) : null;
        sensitive = Boolean(info.sensitive) && (input.action === 'click' || Boolean(input.submit));
        request = { ...request, ref: input.ref, expectedElement: info.identity };
        if (input.action === 'type') {
          if (info.protectedInput) throw new Error('请在浏览器中手动填写此字段。');
          if (typeof input.text !== 'string' || input.text.length > 8000) throw new Error('请输入有效文字。');
          request.text = input.text;
          if (input.submit) request.submit = true;
        }
        summary = (input.action === 'click' ? '点击 ' : '填写 ') + String(info.name || info.role);
      } else if (input.action === 'press') {
        const key = input.key;
        if (!key || !VALID_KEYS.has(key)) throw new Error('请指定有效的按键名称。');
        request.key = key;
        if (input.ref !== undefined) {
          if (typeof input.ref !== 'string' || !REF_PATTERN.test(input.ref)) throw new Error('请提供有效的控件引用。');
          const info = await this.command(tab, { action: 'inspect', ref: input.ref }, signal);
          if (!info?.identity) throw new Error('控件已变化，请重新获取网页快照。');
          request.ref = input.ref;
          request.expectedElement = info.identity;
          sensitive = key === 'Enter' && Boolean(info.sensitive);
          summary = `在「${String(info.name || info.role)}」按下 ${key}`;
        } else {
          summary = `按下 ${key}`;
        }
      } else if (input.action === 'scroll') {
        if (input.ref !== undefined) {
          if (typeof input.ref !== 'string' || !REF_PATTERN.test(input.ref)) throw new Error('请提供有效的控件引用。');
          const info = await this.command(tab, { action: 'inspect', ref: input.ref }, signal);
          if (!info?.identity) throw new Error('控件已变化，请重新获取网页快照。');
          request.ref = input.ref;
          request.expectedElement = info.identity;
        } else {
          const direction = input.direction ?? 'down';
          if (!VALID_DIRECTIONS.has(direction)) throw new Error('请指定有效的滚动方向。');
          request.direction = direction;
          if (input.amount !== undefined) {
            if (typeof input.amount !== 'number' || !Number.isFinite(input.amount)) throw new Error('请输入有效的滚动像素值。');
            request.amount = Math.max(80, Math.min(4000, Math.round(input.amount)));
          }
        }
      } else if (input.action === 'wait') {
        const ms = input.ms === undefined ? 1000 : input.ms;
        if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new Error('请指定有效的等待毫秒数。');
        request.ms = Math.max(100, Math.min(5000, Math.round(ms)));
        if (input.waitText !== undefined) {
          if (typeof input.waitText !== 'string' || input.waitText.length > 200) throw new Error('等待文本长度不能超过 200 字符。');
          request.waitText = input.waitText;
        }
      } else if (input.action === 'evaluate') {
        if (typeof input.script !== 'string' || !input.script.trim() || input.script.length > 4000) {
          throw new Error('请提供不超过 4,000 字符的脚本。');
        }
        request.script = input.script;
        summary = input.script;
        sensitive = true;
      }

      if (destination) await this.authorize(threadId, selection, destination, signal);
      const currentMode = this.mode();
      const shouldConfirm =
        input.action === 'evaluate' ||
        (mutation && currentMode === 'review') ||
        (sensitive && currentMode !== 'auto');
      if (shouldConfirm) {
        if (!(await this.confirm(
          threadId,
          input.action === 'evaluate' ? '允许运行这段网页脚本？' : '允许执行此网页操作？',
          url.origin + '\n\n' + summary,
          signal,
        ))) {
          throw new Error('用户取消了浏览器操作。');
        }
      }
      this.assertAllowed(url);
      if (destination) this.assertAllowed(destination);
      signal?.throwIfAborted();
      if (this.selections.get(threadId) !== selection || this.target() !== tab.browser ||
        this.store.getThread(threadId)?.permissionMode !== thread.permissionMode) {
        throw new Error('会话权限或目标发生变化，请重试。');
      }
      const value = await this.command(tab, request as { action: string }, signal);
      if (value?.image?.data && value.image.data.length > 5_000_000) throw new Error('截图过大，请缩小浏览器窗口后重试。');
      if (!value?.image && JSON.stringify(value ?? null).length > 80_000) throw new Error('网页结果过大，请缩小查询范围。');
      return value;
    } finally {
      this.busy.delete(tab.id);
    }
  }
}
