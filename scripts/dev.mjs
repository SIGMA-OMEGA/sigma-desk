import { spawn } from 'node:child_process';
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const outdir = path.resolve('dist-electron');
fs.mkdirSync(outdir, { recursive: true });

async function buildElectron() {
  await esbuild.build({
    entryPoints: ['electron/main.ts', 'electron/preload.ts'],
    outdir,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: true,
  });
  for (const name of ['pi-team-extension.mjs', 'pi-desk-core-extension.mjs', 'pi-history-compaction.mjs']) {
    fs.copyFileSync(path.resolve('electron', name), path.join(outdir, name));
  }
  fs.copyFileSync(
    path.resolve('electron/local-asr-worker.cjs'),
    path.join(outdir, 'local-asr-worker.cjs')
  );
}

function waitForUrl(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

await buildElectron();

const isWin = process.platform === 'win32';
const viteBin = path.resolve('node_modules', '.bin', isWin ? 'vite.cmd' : 'vite');
const electronBin = path.resolve('node_modules', '.bin', isWin ? 'electron.cmd' : 'electron');

const viteProc = spawn(viteBin, [], {
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env },
});

await waitForUrl('http://localhost:5178');

const electronProc = spawn(electronBin, ['.'], {
  stdio: 'inherit',
  shell: isWin,
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: 'http://localhost:5178',
  },
});

electronProc.on('exit', (code) => {
  viteProc.kill();
  process.exit(code ?? 0);
});

process.on('SIGINT', () => {
  electronProc.kill();
  viteProc.kill();
  process.exit(0);
});
