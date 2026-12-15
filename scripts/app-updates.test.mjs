import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/app-updates.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
  bundle: true,
});
const { AppUpdates } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

function fixture(answers = []) {
  const calls = [];
  const prompts = [];
  const versions = [];
  let busy = false;
  const info = {
    version: '0.1.2',
    files: [{ url: 'Sigma-Desk-0.1.2-windows-x64-setup.exe', sha512: Buffer.alloc(64).toString('base64') }],
  };
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() { calls.push('check'); return { isUpdateAvailable: true, updateInfo: info }; },
    async downloadUpdate() { calls.push('download'); this.emit('download-progress', { percent: 25 }); },
    quitAndInstall(...args) { calls.push(args); },
  });
  const updates = new AppUpdates(updater, {
    onVersion: version => versions.push(version),
    async show(prompt) { prompts.push(prompt); return answers.shift() ?? false; },
    showProgress(fraction) { calls.push(fraction); },
    hasActiveWork: () => busy,
  });
  return { calls, prompts, updater, updates, info, versions, setBusy: (value) => { busy = value; } };
}

test('validated version stays available after deferral and clears on a negative check', async () => {
  const { updater, updates, versions } = fixture();
  assert.equal(updates.availableVersion, null);
  await updates.check();
  assert.equal(updates.availableVersion, '0.1.2');
  updater.checkForUpdates = async () => ({ isUpdateAvailable: false });
  await updates.check();
  assert.deepEqual(versions, ['0.1.2', null]);
  assert.equal(updates.availableVersion, null);
});

test('checks once on concurrent requests and waits for download consent', async () => {
  const { updater, updates, calls, prompts } = fixture();
  const startup = updates.check();
  assert.equal(startup, updates.check(true));
  await startup;
  assert.deepEqual(calls, ['check']);
  assert.equal(prompts.length, 1);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
});

test('can defer installation and reuse the verified download', async () => {
  const { updates, calls } = fixture([true, false, true]);
  await updates.check();
  assert.deepEqual(calls, ['check', 0, 'download', 0.25, -1]);
  await updates.check(true);
  assert.deepEqual(calls, ['check', 0, 'download', 0.25, -1, [false, true]]);
});

test('defers restart while an existing task is running', async () => {
  const { updates, calls, prompts, setBusy } = fixture([true, true, false, true]);
  setBusy(true);
  await updates.check();
  assert.equal(prompts.at(-1).message, '还有任务正在运行');
  assert.ok(calls.every((call) => !Array.isArray(call)));
  setBusy(false);
  await updates.check(true);
  assert.deepEqual(calls.at(-1), [false, true]);
});

test('rejects external installer references and never downloads them', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { info, updates, calls, prompts } = fixture([true, true]);
  info.files[0].url = 'https://example.invalid/installer.exe';
  await updates.check(true);
  assert.equal(updates.availableVersion, null);
  assert.deepEqual(calls, ['check']);
  assert.equal(prompts[0].type, 'warning');
});

test('a failed download clears progress, remains retryable and cannot start installation', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { updater, updates, calls, prompts } = fixture([true]);
  updater.downloadUpdate = async () => { throw new Error('digest mismatch'); };
  await updates.check();
  assert.equal(prompts.at(-1).message, '更新下载失败');
  assert.deepEqual(calls, ['check', 0, -1]);
  await updates.check(true);
  assert.equal(calls.at(-1), 'check');
});
