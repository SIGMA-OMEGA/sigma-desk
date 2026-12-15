import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/diagnostics.ts', import.meta.url))],
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { DiagnosticsLog, diagnosticReason } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const platform = { version: '0.1.5', os: 'win32 10.0.26300', arch: 'x64', packaged: true };
const presets = new Set(['pi', 'codex', 'opencode']);

async function logFile(t) {
  const parent = path.resolve(tmpdir());
  const dir = await mkdtemp(path.join(parent, 'sigma-diagnostics-'));
  t.after(async () => {
    assert.equal(path.dirname(dir), parent);
    await rm(dir, { recursive: true, force: true });
  });
  return path.join(dir, 'diagnostics.json');
}

test('persists useful probe metadata without retaining filenames, credentials, or CLI output', async (t) => {
  const file = await logFile(t);
  const log = new DiagnosticsLog(file, platform, presets);
  const secret = 'sample-credential-never-export';
  const filename = 'C:\\Users\\private-user\\bin\\pi.cmd';
  const detail = `ENOENT ${filename}: ${secret}`;
  log.record({ action: 'cli-check', result: 'missing', preset: 'pi', reason: diagnosticReason(detail),
    elapsedMs: 35, customPath: true, detail, apiKey: secret });
  log.record({ action: 'cli-test', result: 'ok', preset: 'codex', cliVersion: 'codex-cli 0.172.0' });
  log.record({ action: 'cli-connect', result: 'failed', preset: secret, cliVersion: '192.168.1.10',
    reason: 'unknown', stdout: detail, path: filename });

  const persisted = await readFile(file, 'utf8');
  const report = new DiagnosticsLog(file, platform, presets).report();
  assert.equal(report.count, 3);
  for (const value of [persisted, report.text]) {
    assert(!value.includes(secret));
    assert(!value.includes('private-user'));
    assert(!value.includes('192.168.1.10'));
  }
  assert.match(report.text, /pi · 未找到 · 找不到可执行命令或文件 · 自定义路径 · 35 ms/);
  assert.match(report.text, /codex · 成功 · CLI 0\.172\.0/);
  assert.match(report.text, /custom · 失败/);
});

test('drops expired, excess, and unrecognized records and rewrites the sanitized file', async (t) => {
  const file = await logFile(t);
  const fresh = { at: Date.now(), action: 'cli-check', result: 'started', release: '0.1.3' };
  await writeFile(file, JSON.stringify([
    { ...fresh, at: fresh.at - 8 * 24 * 60 * 60 * 1000 },
    { ...fresh, action: 'arbitrary-action' },
    ...Array.from({ length: 300 }, () => ({ ...fresh, path: 'private data' })),
  ]));
  const log = new DiagnosticsLog(file, platform, presets);
  assert.equal(log.report().count, 250);
  assert.equal(log.report().persisted, true);
  const data = JSON.parse(await readFile(file, 'utf8'));
  assert(data.every((event) => event.at === fresh.at && event.action === 'cli-check' && !('path' in event)));
  assert.equal(diagnosticReason(new Error('权限操作超时')), 'timeout');
  assert.equal(diagnosticReason(new Error('Unexpected update manifest')), 'integrity');
});
