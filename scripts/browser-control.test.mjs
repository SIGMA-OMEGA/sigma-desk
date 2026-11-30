import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['electron/browser-companion.ts', 'electron/browser-control.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false, outdir: 'dist-electron',
});
async function load(name) {
  const file = outputFiles.find((item) => item.path.endsWith(name + '.js'));
  return import('data:text/javascript;base64,' + Buffer.from(file.contents).toString('base64'));
}
const { BrowserCompanion } = await load('browser-companion');
const { BrowserControl, matchesBrowserRule } = await load('browser-control');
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

test('pairing is one-time, inventories are authenticated, and a command response is bound to its poll', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-browser-test-'));
  const companion = new BrowserCompanion(join(dir, 'profiles.json'));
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
  const tabs = { instance, tabs: [{ id: 11, title: 'A', url: 'https://example.com/a' }] };
  assert.equal((await request(base, '/inventory', tabs, 'forged-key', prefix).send()).status, 401);
  const inventory = request(base, '/inventory', tabs, key, prefix);
  assert.equal((await inventory.send()).status, 200);
  assert.equal((await inventory.send()).status, 401);

  const [tab] = companion.tabs();
  const pending = companion.send(tab.id, { action: 'snapshot' });
  const poll = request(base, '/poll', tabs, key, prefix);
  const response = await poll.send();
  const body = await response.text();
  assert.equal(response.headers.get('X-Sigma-Proof'), sign(key, 'reply\n' + poll.nonce + '\n' + body));
  const command = JSON.parse(body).command;
  assert.deepEqual(command.payload, { action: 'snapshot', instance, tabId: 11 });
  await request(base, '/result', { id: command.id, value: { title: 'A' } }, key, prefix).send();
  assert.deepEqual(await pending, { title: 'A' });
  companion.revoke(id);
  assert.equal((await request(base, '/inventory', tabs, key, prefix).send()).status, 401);
  assert.deepEqual(companion.tabs(), []);
});

test('tab binding refuses stale URLs and checks the blocklist before use', async () => {
  const thread = { id: 't', permissionMode: 'full' };
  const settings = { browser: { agentBrowser: 'chrome-existing', deniedUrls: [] } };
  const tab = { id: 'example', browser: 'chrome-existing', url: 'https://example.com/Work', title: 'Work' };
  const companion = { tabs: () => [tab], connections: () => [], send: () => ({}) };
  const control = new BrowserControl({ getThread: () => thread, getSettings: () => settings }, companion, async () => true, () => {});
  assert.throws(() => control.bind('t', tab.id, 'https://example.com/other'), /标签页已切换/);
  control.bind('t', tab.id, tab.url);
  settings.browser.deniedUrls = ['https://example.com/Work'];
  assert.ok(matchesBrowserRule(new URL(tab.url), settings.browser.deniedUrls[0]));
  assert.equal(matchesBrowserRule(new URL('https://example.com/work'), settings.browser.deniedUrls[0]), false);
  await assert.rejects(control.run('t', { action: 'snapshot' }), /禁止访问/);
});
