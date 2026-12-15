import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/process-utils.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});

const { getSafeNeutralCwd, terminateChildProcessTree, checkDirectoriesExist } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

test('checkDirectoriesExist detects existing and deleted project folders without locking them', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigma-folder-check-'));
  try {
    assert.deepEqual(checkDirectoriesExist([{ id: 'p1', path: tmpDir }]), { p1: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.deepEqual(checkDirectoriesExist([{ id: 'p1', path: tmpDir }]), { p1: false });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('terminateChildProcessTree releases directory handle so a previously occupied folder can be deleted immediately', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigma-folder-lock-'));
  const neutralCwd = getSafeNeutralCwd();
  assert.notEqual(path.resolve(neutralCwd).toLowerCase(), path.resolve(tmpDir).toLowerCase());
  assert.equal(fs.existsSync(neutralCwd), true);

  const proc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000);'], {
    cwd: tmpDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  try {
    // Wait briefly so the child process definitely binds its OS cwd handle
    await new Promise((r) => setTimeout(r, 120));
    await terminateChildProcessTree(proc, 120);
    // On Windows this would throw EBUSY/EPERM if the child or its tree still held tmpDir open
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(tmpDir), false);
  } finally {
    if (proc.exitCode === null) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
