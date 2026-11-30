import type { WebContents } from 'electron';
import type { AppStore } from './store';
import { BrowserCompanion } from './browser-companion';
import { pageAction, type PageActionInput } from './browser-page';
import { safeBrowserUrl, type BrowserControlState, type BrowserTabInfo, type BrowserTarget, type BrowserToolInput } from './browser-protocol';

type Selection = { tabId: string; origins: Set<string> };
type BuiltinTab = { guest: WebContents; panelId: string };
type Confirmation = (threadId: string, message: string, detail: string) => Promise<boolean>;

export function matchesBrowserRule(url: URL, rule: string): boolean {
  const value = rule.trim();
  if (value.includes('://')) {
    const scoped = safeBrowserUrl(value);
    if (!scoped || scoped.origin !== url.origin) return false;
    const prefix = scoped.pathname.replace(/\/$/, '');
    return !prefix || url.pathname === prefix || url.pathname.startsWith(prefix + '/');
  }
  const hostname = value.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
  return Boolean(hostname) && (url.hostname === hostname || url.hostname.endsWith('.' + hostname));
}

export class BrowserControl {
  private readonly builtin = new Map<string, BuiltinTab>();
  private readonly selections = new Map<string, Selection>();
  private readonly busy = new Set<string>();

  constructor(
    private readonly store: AppStore,
    public readonly companion: BrowserCompanion,
    private readonly confirm: Confirmation,
    private readonly focusBuiltin: (panelId: string) => void,
  ) {}

  private target(): BrowserTarget {
    const value = this.store.getSettings().browser?.agentBrowser;
    return value === 'chrome-existing' || value === 'edge-existing' ? value : 'builtin';
  }

  private enabled() {
    return this.store.getSettings().browser?.actuationMode !== 'disabled';
  }

  registerBuiltin(guest: WebContents, panelId: string) {
    if (guest.isDestroyed() || guest.getType() !== 'webview') return;
    const id = 'builtin/' + guest.id;
    if (!this.builtin.has(id)) guest.once('destroyed', () => this.builtin.delete(id));
    this.builtin.set(id, { guest, panelId });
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

  clear(threadId: string) { this.selections.delete(threadId); }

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
    return tab;
  }

  private async authorize(threadId: string, selection: Selection, url: URL) {
    this.assertAllowed(url);
    const allowed = this.store.getSettings().browser?.allowedUrls?.some((rule) => matchesBrowserRule(url, rule));
    if (allowed || selection.origins.has(url.origin)) return;
    if (!(await this.confirm(threadId, '允许浏览器代理访问此网站？', url.origin))) {
      throw new Error('用户未授权访问该网站。');
    }
    this.assertAllowed(url);
    selection.origins.add(url.origin);
  }

  private async builtinCommand(tab: BrowserTabInfo, input: object & { action: string; url?: string; script?: string }) {
    const entry = this.builtin.get(tab.id);
    if (!entry || entry.guest.isDestroyed()) throw new Error('内置网页已关闭。');
    const guest = entry.guest;
    if (guest.getURL() !== tab.url) throw new Error('页面已切换，请重新获取快照。');
    if (input.action === 'navigate' && input.url) {
      await guest.loadURL(input.url);
      return { url: guest.getURL() };
    }

    const driver = guest.debugger;
    if (!driver.isAttached()) driver.attach('1.3');
    const frame = await driver.sendCommand('Page.getFrameTree');
    if (guest.getURL() !== tab.url) throw new Error('页面已切换，请重新获取快照。');
    if (input.action === 'screenshot') {
      this.focusBuiltin(entry.panelId);
      let timer: NodeJS.Timeout | undefined;
      const screen = await Promise.race([
        driver.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 65, captureBeyondViewport: false, fromSurface: true }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('截图超时，请展开右侧网页后重试。')), 8000); }),
      ]).finally(() => clearTimeout(timer));
      if (guest.getURL() !== tab.url) throw new Error('截图期间页面发生了变化。');
      return { image: { data: screen.data, mimeType: 'image/jpeg' } };
    }
    const guardedEval = 'if (location.href !== ' + JSON.stringify(tab.url) + ') throw new Error("页面已切换");';
    const command: Record<string, unknown> = {
      expression: input.action === 'evaluate'
        ? '(async () => {' + guardedEval + 'return await eval(' + JSON.stringify(input.script) + ');})()'
        : '(' + pageAction.toString() + ')(' + JSON.stringify(input) + ')',
      returnByValue: true, awaitPromise: true, timeout: 5000,
    };
    if (input.action !== 'evaluate') {
      const world = await driver.sendCommand('Page.createIsolatedWorld', {
        frameId: frame.frameTree.frame.id, worldName: 'Sigma Desk Browser',
      });
      command.contextId = world.executionContextId;
    }
    const evaluated = await driver.sendCommand('Runtime.evaluate', command);
    if (evaluated.exceptionDetails) {
      throw new Error(String(evaluated.exceptionDetails.exception?.description || evaluated.exceptionDetails.text).slice(0, 800));
    }
    return input.action === 'evaluate' ? { value: evaluated.result?.value ?? null } : evaluated.result?.value;
  }

  private command(tab: BrowserTabInfo, input: object & { action: string }) {
    const payload = { ...input, expectedUrl: tab.url };
    return tab.browser === 'builtin' ? this.builtinCommand(tab, payload) : this.companion.send(tab.id, payload);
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
      if (selection?.tabId !== tab.id && !(await this.confirm(threadId, '允许此会话操作这个标签页？', tab.profile + ' · ' + tab.title + '\n' + url.origin))) {
        throw new Error('用户未授权使用该标签页。');
      }
      signal?.throwIfAborted();
      return this.bind(threadId, tab.id, tab.url);
    }

    const tab = this.tabs().find((candidate) => candidate.id === selection?.tabId);
    const url = safeBrowserUrl(tab?.url);
    if (!selection || !tab || !url) throw new Error('请在聊天工具栏选择一个已打开的标签页，或者先列出并请求绑定。');
    if (!['navigate', 'snapshot', 'click', 'type', 'evaluate', 'screenshot'].includes(input.action)) throw new Error('不支持的浏览器操作。');
    const mutation = input.action !== 'snapshot' && input.action !== 'screenshot';
    if (mutation && thread.permissionMode === 'readonly') throw new Error('只读会话仅支持获取网页状态和截图。');
    if (this.busy.has(tab.id)) throw new Error('该标签页正在执行另一条操作。');
    this.busy.add(tab.id);
    try {
      await this.authorize(threadId, selection, url);
      let request: { action: string; url?: string; ref?: string; text?: string; script?: string; expectedElement?: string } = { action: input.action };
      let summary = '';
      let sensitive = false;
      let destination: URL | null = null;
      if (input.action === 'navigate') {
        destination = safeBrowserUrl(input.url);
        if (!destination) throw new Error('仅支持在已绑定的标签页打开 HTTP 或 HTTPS 地址。');
        request.url = destination.href;
        summary = destination.href;
      } else if (input.action === 'click' || input.action === 'type') {
        if (typeof input.ref !== 'string' || !/^e[a-f0-9]{10}-\d{1,3}$/.test(input.ref)) throw new Error('请提供网页快照中的控件引用。');
        const info = await this.command(tab, { action: 'inspect', ref: input.ref } as Omit<PageActionInput, 'expectedUrl'>);
        if (!info?.identity) throw new Error('控件已变化，请重新获取网页快照。');
        if (info.unsafeLink) throw new Error('此链接仅可手动打开。');
        destination = input.action === 'click' ? safeBrowserUrl(info.href) : null;
        sensitive = input.action === 'click' && Boolean(info.sensitive);
        request = { ...request, ref: input.ref, expectedElement: info.identity };
        if (input.action === 'type') {
          if (info.protectedInput) throw new Error('请在浏览器中手动填写此字段。');
          if (typeof input.text !== 'string' || input.text.length > 8000) throw new Error('请输入有效文字。');
          request.text = input.text;
        }
        summary = (input.action === 'click' ? '点击 ' : '填写 ') + String(info.name || info.role);
      } else if (input.action === 'evaluate') {
        if (typeof input.script !== 'string' || !input.script.trim() || input.script.length > 4000) throw new Error('请提供不超过 4,000 字符的脚本。');
        request.script = input.script;
        summary = input.script;
        sensitive = true;
      }
      if (destination) await this.authorize(threadId, selection, destination);
      if (sensitive || (mutation && this.store.getSettings().browser?.actuationMode === 'review')) {
        if (!(await this.confirm(threadId, input.action === 'evaluate' ? '允许运行这段网页脚本？' : '允许执行此网页操作？', url.origin + '\n\n' + summary))) {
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
      const value = await this.command(tab, request);
      if (value?.image?.data && value.image.data.length > 5_000_000) throw new Error('截图过大，请缩小浏览器窗口后重试。');
      if (!value?.image && JSON.stringify(value ?? null).length > 80_000) throw new Error('网页结果过大，请缩小查询范围。');
      return value;
    } finally {
      this.busy.delete(tab.id);
    }
  }
}
