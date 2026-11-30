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
  if (res.headers.get('X-Sigma-Proof') !== expected) {
    throw new Error(isPairing ? '连接码无效或 Desk 未启动，请重新生成。' : 'Desk 连接未通过验证。');
  }
  const result = JSON.parse(data);
  if (!res.ok) {
    if (res.status === 401 && !isPairing && (await chrome.storage.local.get('credential')).credential === credential) {
      await chrome.storage.local.remove('credential');
    }
    throw new Error(result.error || '无法连接 Sigma Desk。');
  }
  return result;
}

async function tabs() {
  return { instance: await instance, tabs: (await chrome.tabs.query({})).filter((tab: any) => safeBrowserUrl(tab.url))
    .map(({ id, url, title }: any) => ({ id, url, title: String(title || '').slice(0, 300) })).slice(0, 400) };
}

async function execute(input: any) {
  if (input.instance !== await instance) throw new Error('浏览器已重新启动，请重新选择标签页。');
  const tab = await chrome.tabs.get(input.tabId);
  if (!safeBrowserUrl(tab.url) || tab.url !== input.expectedUrl || tab.pendingUrl && tab.pendingUrl !== tab.url) {
    throw new Error('标签页已导航或正在加载，请重新获取快照。');
  }
  switch (input.action) {
    case 'navigate': {
      const url = safeBrowserUrl(input.url);
      if (!url) throw new Error('只支持 HTTP 或 HTTPS。');
      await chrome.tabs.update(tab.id, { url: url.href });
      return { navigatingTo: url.href, state: 'loading' };
    }
    case 'snapshot':
    case 'inspect':
    case 'click':
    case 'type': {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: pageAction,
        args: [input],
      });
      if (result?.result === undefined) throw new Error('网页操作未完成，请重新获取快照。');
      return result?.result;
    }
    case 'evaluate':
    case 'screenshot': {
      const target = { tabId: tab.id };
      await chrome.debugger.attach(target, '1.3');
      try {
        if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('目标网页已切换。');
        if (input.action === 'screenshot') {
          const screen = await chrome.debugger.sendCommand(target, 'Page.captureScreenshot', {
            format: 'jpeg', quality: 65, captureBeyondViewport: false, fromSurface: true,
          });
          if ((await chrome.tabs.get(tab.id)).url !== tab.url) throw new Error('截图期间页面发生了变化。');
          return { image: { data: screen.data, mimeType: 'image/jpeg' } };
        }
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
  try {
    while (true) {
      const { credential } = await chrome.storage.local.get('credential');
      if (!credential) break;
      const { command } = await post('/poll', await tabs(), credential);
      if (!command) continue;
      if ((await chrome.storage.local.get('credential')).credential !== credential) continue;
      let result: Record<string, unknown>;
      try {
        result = { value: await execute(command.payload) };
      } catch (error) {
        result = { error: error instanceof Error ? error.message : String(error) };
      }
      await post('/result', { id: command.id, ...result }, credential);
    }
  } catch {
    // The periodic alarm wakes this worker after Desk restarts or the connection is interrupted.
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
chrome.tabs.onUpdated.addListener((_id: number, change: any) => {
  if (change.url || change.title || change.status === 'complete') updateInventory();
});

chrome.runtime.onMessage.addListener((message: any, sender: any, reply: (value: unknown) => void) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  void (async () => {
    const state = await chrome.storage.local.get(['credential', 'profile']);
    if (message.action === 'status') {
      let online = false;
      if (state.credential) {
        await post('/inventory', await tabs(), state.credential).then(() => { online = true; }).catch(() => {});
        void schedule();
      }
      const { credential } = await chrome.storage.local.get('credential');
      return { paired: Boolean(credential), profile: state.profile, online };
    }
    if (message.action === 'disconnect') {
      if (state.credential) await post('/disconnect', {}, state.credential).catch(() => {});
      await chrome.storage.local.remove(['credential', 'profile']);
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
