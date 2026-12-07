import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['electron/browser-companion.ts', 'electron/browser-control.ts', 'electron/browser-page.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false, outdir: 'dist-electron',
});
async function load(name) {
  const file = outputFiles.find((item) => item.path.endsWith(name + '.js'));
  return import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'));
}
const { BrowserCompanion } = await load('browser-companion');
const { BrowserControl, matchesBrowserRule } = await load('browser-control');
const { pageAction } = await load('browser-page');
const extension = 'chrome-extension://' + 'a'.repeat(32);
const sign = (key, data) => createHmac('sha256', key).update(data).digest('hex');

function request(base, route, payload, key, prefix, origin = extension) {
  const nonce = randomUUID();
  const stamp = Date.now();
  const body = JSON.stringify(payload);
  const proof = sign(key, 'request\n' + route + '\n' + stamp + '\n' + nonce + '\n' + body);
  return {
    nonce, send: () => fetch(base + route, {
      method: 'POST', headers: { origin, authorization: prefix + stamp + '.' + nonce + '.' + proof },
      body,
    }),
  };
}

test('pairing, signed 401 on revoke, active tab priority, and /result inventory sync work together', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-browser-test-'));
  let changes = 0;
  const companion = new BrowserCompanion(join(dir, 'profiles.json'), () => { changes++; });
  const port = await companion.start(0);
  const base = 'http://127.0.0.1:' + port;
  t.after(() => { companion.stop(); rmSync(dir, { recursive: true, force: true }); });
  const { code } = companion.createPairingCode();
  const payload = { browser: 'edge-existing', profile: 'Work' };
  assert.equal((await request(base, '/pair', payload, code, 'Pair ', 'https://example.com').send()).status, 403);
  const pair = request(base, '/pair', payload, code, 'Pair ');
  const paired = await pair.send();
  assert.equal(paired.status, 200);
  const raw = await paired.text();
  assert.equal(paired.headers.get('X-Sigma-Proof'), sign(code, 'reply\n' + pair.nonce + '\n' + raw));
  assert.equal((await pair.send()).status, 401);
  const [id, secret] = JSON.parse(raw).credential.split('.');
  const key = createHash('sha256').update(secret).digest('hex');
  const prefix = 'Desk ' + id + '.';
  const instance = randomUUID();
  const tabs = {
    instance,
    tabs: [
      { id: 10, title: 'Background', url: 'https://example.com/bg', active: false },
      { id: 11, title: 'Active', url: 'https://example.com/a', active: true },
    ],
  };
  assert.equal((await request(base, '/inventory', tabs, 'forged-key', prefix).send()).status, 401);
  const inventory = request(base, '/inventory', tabs, key, prefix);
  assert.equal((await inventory.send()).status, 200);
  assert.equal((await inventory.send()).status, 401);

  const ordered = companion.tabs();
  assert.equal(ordered[0].title, 'Active');
  assert.equal(ordered[0].active, true);

  const pending = companion.send(ordered[0].id, { action: 'navigate', url: 'https://example.com/b' });
  const poll = request(base, '/poll', tabs, key, prefix);
  const response = await poll.send();
  const body = await response.text();
  assert.equal(response.headers.get('X-Sigma-Proof'), sign(key, 'reply\n' + poll.nonce + '\n' + body));
  const command = JSON.parse(body).command;
  assert.deepEqual(command.payload, { action: 'navigate', url: 'https://example.com/b', instance, tabId: 11 });

  const nextInventory = {
    instance,
    tabs: [
      { id: 10, title: 'Background', url: 'https://example.com/bg', active: false },
      { id: 11, title: 'Page B', url: 'https://example.com/b', active: true },
    ],
  };
  await request(base, '/result', { id: command.id, value: { url: 'https://example.com/b', state: 'complete' }, inventory: nextInventory }, key, prefix).send();
  assert.deepEqual(await pending, { url: 'https://example.com/b', state: 'complete' });
  assert.equal(companion.tabs()[0].url, 'https://example.com/b');

  companion.revoke(id);
  const afterRevoke = request(base, '/inventory', nextInventory, key, prefix);
  const revokeRes = await afterRevoke.send();
  const revokeRaw = await revokeRes.text();
  assert.equal(revokeRes.status, 401);
  assert.equal(revokeRes.headers.get('X-Sigma-Proof'), sign(key, 'reply\n' + afterRevoke.nonce + '\n' + revokeRaw));
  assert.equal(JSON.parse(revokeRaw).revoked, true);
  assert.deepEqual(companion.tabs(), []);
  assert.ok(changes >= 3);
});

test('matchesBrowserRule supports wildcard ports, host ports, and full URL prefixes', () => {
  assert.ok(matchesBrowserRule(new URL('http://localhost:5173/app'), 'localhost:*'));
  assert.ok(matchesBrowserRule(new URL('http://localhost:3000/'), 'localhost:3000'));
  assert.equal(matchesBrowserRule(new URL('http://localhost:3001/'), 'localhost:3000'), false);
  assert.ok(matchesBrowserRule(new URL('http://localhost:8080/api'), 'http://localhost:*'));
  assert.equal(matchesBrowserRule(new URL('https://localhost:8080/api'), 'http://localhost:*'), false);
  assert.ok(matchesBrowserRule(new URL('https://sub.example.com:8443/x'), '*.example.com:8443'));
  assert.ok(matchesBrowserRule(new URL('https://example.com/Work'), 'https://example.com/Work'));
  assert.equal(matchesBrowserRule(new URL('https://example.com/work'), 'https://example.com/Work'), false);
});

test('actuationMode, readonly rules, blocklist, and AbortSignal propagation behave accurately', async () => {
  const thread = { id: 't', permissionMode: 'full' };
  const settings = {
    browser: {
      agentBrowser: 'chrome-existing',
      actuationMode: 'default',
      allowedUrls: [],
      deniedUrls: [],
    },
  };
  const tab = { id: 'external/p/inst/1', browser: 'chrome-existing', profile: 'Work', url: 'https://example.com/Work', title: 'Work' };
  const confirmCalls = [];
  const companion = {
    tabs: () => [tab],
    connections: () => [],
    send: async (_tabId, payload) => {
      if (payload.action === 'inspect') {
        return {
          name: payload.ref.endsWith('-1') ? '提交订单' : '下一页',
          role: 'button',
          href: payload.ref.endsWith('-2') ? 'https://other.example.org/next' : undefined,
          protectedInput: false,
          unsafeLink: false,
          sensitive: payload.ref.endsWith('-1'),
          identity: payload.ref,
        };
      }
      return { ok: true, action: payload.action };
    },
  };
  const control = new BrowserControl(
    { getThread: () => thread, getSettings: () => settings },
    companion,
    async (_tid, message, detail, signal) => {
      confirmCalls.push({ message, detail, aborted: Boolean(signal?.aborted), hasSignal: Boolean(signal) });
      return true;
    },
    () => {},
  );

  assert.throws(() => control.bind('t', tab.id, 'https://example.com/other'), /标签页已切换/);
  control.bind('t', tab.id, tab.url);

  // Readonly allows scroll & wait, rejects click & press
  thread.permissionMode = 'readonly';
  const scrollRes = await control.run('t', { action: 'scroll', direction: 'down' });
  assert.equal(scrollRes.action, 'scroll');
  const waitRes = await control.run('t', { action: 'wait', ms: 250 });
  assert.equal(waitRes.action, 'wait');
  await assert.rejects(control.run('t', { action: 'press', key: 'Enter' }), /只读会话/);

  // Default mode asks confirmation for sensitive click and cross-origin destination
  thread.permissionMode = 'full';
  const controller = new AbortController();
  await control.run('t', { action: 'click', ref: 'e0123456789-1' }, controller.signal);
  assert.equal(confirmCalls.length, 1);
  assert.equal(confirmCalls[0].hasSignal, true);
  assert.match(confirmCalls[0].message, /允许执行此网页操作/);

  // Auto mode (with empty allowlist) skips confirmation on cross-origin and sensitive click, but still asks for evaluate
  settings.browser.actuationMode = 'auto';
  confirmCalls.length = 0;
  await control.run('t', { action: 'click', ref: 'e0123456789-2' });
  await control.run('t', { action: 'click', ref: 'e0123456789-1' });
  assert.equal(confirmCalls.length, 0);
  await control.run('t', { action: 'evaluate', script: 'document.title' });
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0].message, /允许运行这段网页脚本/);

  // Auto mode with explicit allowlist asks for unlisted origins
  settings.browser.allowedUrls = ['example.com'];
  confirmCalls.length = 0;
  await control.run('t', { action: 'navigate', url: 'https://unlisted.example.net/dashboard' });
  assert.equal(confirmCalls.length, 1);
  assert.match(confirmCalls[0].message, /允许浏览器代理访问此网站/);

  // Review mode asks for every mutation (including press)
  settings.browser.actuationMode = 'review';
  confirmCalls.length = 0;
  await control.run('t', { action: 'press', key: 'Enter' });
  assert.equal(confirmCalls.length, 1);

  // Denylist still blocks immediately
  settings.browser.deniedUrls = ['https://example.com/Work'];
  await assert.rejects(control.run('t', { action: 'snapshot' }), /禁止访问/);
});

test('pageAction serializes standalone without external closure dependencies', () => {
  const fn = new Function('return ' + pageAction.toString())();
  assert.equal(typeof fn, 'function');
});
