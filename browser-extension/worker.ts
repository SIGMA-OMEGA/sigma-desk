import { pageAction } from '../electron/browser-page';
import { BROWSER_COMPANION_PORT, safeBrowserUrl } from '../electron/browser-protocol';

declare const chrome: any;

const base = 'http://127.0.0.1:' + BROWSER_COMPANION_PORT;
const alarm = 'sigma-desk-reconnect';
const encoder = new TextEncoder();
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('');
let polling = false;
let inventoryTimer: ReturnType<typeof setTimeout> | undefined;
const instance = (async () => {
  const state = await chrome.storage.session.get('instance');
  if (state.instance) return state.instance;
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ instance: id });
  return id;
})();

function friendlyDebuggerError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/another debugger is already attached/i.test(message)) {
    return new Error('该标签页已打开开发者工具（F12），请先关闭开发者工具后重试。');
  }
  return error instanceof Error ? error : new Error(message);
}

async function clearCredential() {
  await chrome.storage.local.remove(['credential', 'profile']);
}

async function post(path: string, payload: object, credential: string) {
  const isPairing = path === '/pair';
  const [id, secret] = credential.split('.');
  if (!isPairing && !secret) throw new Error('请重新配对。');
  const key = isPairing ? credential : hex(await crypto.subtle.digest('SHA-256', encoder.encode(secret)));
  const signer = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sign = (text: string) => crypto.subtle.sign('HMAC', signer, encoder.encode(text)).then(hex);
  const stamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const raw = JSON.stringify(payload);
  const requestProof = await sign('request\n' + path + '\n' + stamp + '\n' + nonce + '\n' + raw);
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: (isPairing ? 'Pair ' : 'Desk ' + id + '.') + stamp + '.' + nonce + '.' + requestProof,
    },
    body: raw,
    signal: AbortSignal.timeout(16_000),
  });
  const data = await res.text();
  const expected = await sign('reply\n' + nonce + '\n' + data);
  const verified = res.headers.get('X-Sigma-Proof') === expected;
  if (!verified) {
    if (!isPairing && res.status === 401) {
      throw new Error('此连接可能已在 Desk 解除配对，请点击「断开连接」后重新配对。');
    }
    throw new Error(isPairing ? '连接码无效或 Desk 未启动，请重新生成。' : 'Desk 连接未通过验证。');
  }
  const result = JSON.parse(data);
  if (!res.ok) {
    if (res.status === 401 && !isPairing && (await chrome.storage.local.get('credential')).credential === credential) {
      await clearCredential();
    }
    throw new Error(result.error || '无法连接 Sigma Desk。');
  }
  return result;
}

async function tabs() {
  const focused = await chrome.windows.getLastFocused().catch(() => undefined);
  const focusedId = focused?.id;
  const list = (await chrome.tabs.query({}))
    .filter((tab: any) => safeBrowserUrl(tab.url))
    .map((tab: any) => ({
      id: tab.id,
      url: tab.url,
      title: String(tab.title || '').slice(0, 300),
      active: Boolean(tab.active && (focusedId === undefined || tab.windowId === focusedId)),
    }))
    .sort((a: any, b: any) => Number(b.active) - Number(a.active))
    .slice(0, 400);
  return { instance: await instance, tabs: list };
}

async function waitForTabComplete(tabId: number, timeoutMs = 10_000): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id: number, change: any) => {
      if (id === tabId && change?.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function execute(input: any) {
  if (input.instance !== await instance) throw new Error('浏览器已重新启动，请重新选择标签页。');
  const tab = await chrome.tabs.get(input.tabId);
  if (!safeBrowserUrl(tab.url) || tab.url !== input.expectedUrl || (tab.pendingUrl && tab.pendingUrl !== tab.url)) {
    throw new Error('标签页已导航或正在加载，请重新获取快照。');
  }
  switch (input.action) {
    case 'navigate': {
      const url = safeBrowserUrl(input.url);
      if (!url) throw new Error('只支持 HTTP 或 HTTPS。');
      const done = waitForTabComplete(tab.id, 10_000);
      await chrome.tabs.update(tab.id, { url: url.href });
      await done;
      const updated = await chrome.tabs.get(tab.id).catch(() => null);
      return {
        url: updated?.url || url.href,
        title: String(updated?.title || '').slice(0, 300),
        state: updated?.status === 'complete' ? 'complete' : 'loading',
      };
    }
    case 'snapshot':
    case 'inspect':
    case 'click':
    case 'type':
    case 'press':
    case 'scroll':
    case 'wait': {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: pageAction,
        args: [input],
      });
      if (result?.result === undefined) throw new Error('网页操作未完成，请重新获取快照。');
      return result.result;
    }
    case 'screenshot': {
      const freshTab = await chrome.tabs.get(tab.id);
      if (freshTab.url !== tab.url) throw new Error('目标网页已切换。');
      if (freshTab.active) {
        try {
          const win = await chrome.windows.get(freshTab.windowId);
          if (win?.state !== 'minimized') {
            const dataUrl: string = await chrome.tabs.captureVisibleTab(freshTab.windowId, {
              format: 'jpeg',
              quality: 65,
            });
            const comma = dataUrl.indexOf(',');
            if (comma > 0) {
              if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('截图期间页面发生了变化。');
              return { image: { data: dataUrl.slice(comma + 1), mimeType: 'image/jpeg' } };
            }
          }
        } catch {
          // Fall back to CDP debugger screenshot below.
        }
      }
      const target = { tabId: tab.id };
      try {
        await chrome.debugger.attach(target, '1.3');
      } catch (err) {
        throw friendlyDebuggerError(err);
      }
      try {
        if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('目标网页已切换。');
        const screen = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
          format: 'jpeg', quality: 65, captureBeyondViewport: false, fromSurface: true,
        });
        if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('截图期间页面发生了变化。');
        return { image: { data: screen.data, mimeType: 'image/jpeg' } };
      } finally {
        await chrome.debugger.detach(target).catch(() => {});
      }
    }
    case 'evaluate': {
      const target = { tabId: tab.id };
      try {
        await chrome.debugger.attach(target, '1.3');
      } catch (err) {
        throw friendlyDebuggerError(err);
      }
      try {
        if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('目标网页已切换。');
        const response = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
          expression: '(async () => { if (location.href !== ' + JSON.stringify(tab.url) +
            ') throw new Error("页面已切换"); return await eval(' + JSON.stringify(input.script) + '); })()',
          returnByValue: true, awaitPromise: true, timeout: 5000,
        });
        if (response.exceptionDetails) {
          throw new Error(String(response.exceptionDetails.exception?.description || response.exceptionDetails.text).slice(0, 800));
        }
        return { value: response.result?.value ?? null };
      } finally {
        await chrome.debugger.detach(target).catch(() => {});
      }
    }
    default: throw new Error('不支持的操作。');
  }
}

async function run() {
  if (polling) return;
  polling = true;
  const delays = [1000, 2000, 4000, 8000, 15_000];
  let failures = 0;
  try {
    while (true) {
      const { credential } = await chrome.storage.local.get('credential');
      if (!credential) break;
      try {
        const { command } = await post('/poll', await tabs(), credential);
        failures = 0;
        if (!command) continue;
        if ((await chrome.storage.local.get('credential')).credential !== credential) continue;
        let result: Record<string, unknown>;
        try {
          result = { value: await execute(command.payload) };
        } catch (error) {
          result = { error: error instanceof Error ? error.message : String(error) };
        }
        const action = command.payload?.action;
        const inventory = action && ['navigate', 'click', 'type', 'press'].includes(action)
          ? await tabs().catch(() => undefined)
          : undefined;
        await post('/result', { id: command.id, ...result, ...(inventory ? { inventory } : {}) }, credential);
      } catch {
        const { credential: latest } = await chrome.storage.local.get('credential');
        if (!latest || failures >= delays.length) break;
        const waitMs = delays[failures++];
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  } finally {
    polling = false;
  }
}

async function schedule() {
  if (!(await chrome.alarms.get(alarm))) await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
  void run();
}

function updateInventory() {
  clearTimeout(inventoryTimer);
  inventoryTimer = setTimeout(async () => {
    const { credential } = await chrome.storage.local.get('credential');
    if (!credential) return;
    try {
      await post('/inventory', await tabs(), credential);
    } catch {
      // The paired Desktop may be temporarily closed.
    }
    void run();
  }, 150);
}

chrome.runtime.onInstalled.addListener(() => void schedule());
chrome.runtime.onStartup.addListener(() => void schedule());
chrome.alarms.onAlarm.addListener((event: any) => { if (event.name === alarm) void run(); });
chrome.tabs.onCreated.addListener(updateInventory);
chrome.tabs.onRemoved.addListener(updateInventory);
chrome.tabs.onActivated.addListener(updateInventory);
chrome.windows.onFocusChanged.addListener(updateInventory);
chrome.tabs.onUpdated.addListener((_id: number, change: any) => {
  if (change.url || change.title || change.status === 'complete') updateInventory();
});

chrome.runtime.onMessage.addListener((message: any, sender: any, reply: (value: unknown) => void) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  void (async () => {
    const state = await chrome.storage.local.get(['credential', 'profile']);
    if (message.action === 'status') {
      let online = false;
      let statusError: string | undefined;
      if (state.credential) {
        try {
          await post('/inventory', await tabs(), state.credential);
          online = true;
        } catch (err) {
          statusError = err instanceof Error ? err.message : undefined;
        }
        void schedule();
      }
      const { credential } = await chrome.storage.local.get('credential');
      return {
        paired: Boolean(credential),
        profile: state.profile,
        online,
        ...(statusError && Boolean(credential) ? { statusError } : {}),
      };
    }
    if (message.action === 'disconnect') {
      if (state.credential) await post('/disconnect', {}, state.credential).catch(() => {});
      await clearCredential();
      return { paired: false, online: false };
    }
    if (message.action !== 'pair') throw new Error('无效的操作。');
    const browser = /\bEdg\//.test(navigator.userAgent) ? 'edge-existing' : 'chrome-existing';
    const profile = String(message.profile || (browser === 'edge-existing' ? 'Edge' : 'Chrome')).trim().slice(0, 64);
    const { credential } = await post('/pair', { browser, profile }, String(message.code || '').trim());
    await chrome.storage.local.set({ credential, profile });
    await schedule();
    return { paired: true, online: true, profile };
  })().then(reply, (error) => reply({ error: error instanceof Error ? error.message : String(error) }));
  return true;
});
