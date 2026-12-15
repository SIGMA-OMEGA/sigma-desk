import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const outdir = path.resolve('dist-electron');
fs.mkdirSync(outdir, { recursive: true });

await esbuild.build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts'],
  outdir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron', 'electron-updater'],
  sourcemap: true,
});

fs.copyFileSync(
  path.resolve('electron/pi-team-extension.mjs'),
  path.join(outdir, 'pi-team-extension.mjs')
);
fs.copyFileSync(path.resolve('electron/pi-history-compaction.mjs'), path.join(outdir, 'pi-history-compaction.mjs'));
fs.copyFileSync(
  path.resolve('electron/pi-desk-core-extension.mjs'),
  path.join(outdir, 'pi-desk-core-extension.mjs')
);
fs.copyFileSync(
  path.resolve('electron/local-asr-worker.cjs'),
  path.join(outdir, 'local-asr-worker.cjs')
);
fs.copyFileSync(
  path.resolve('electron/pi-oauth-worker.mjs'),
  path.join(outdir, 'pi-oauth-worker.mjs')
);

const browserExtension = path.join(outdir, 'browser-extension');
for (const name of ['browser-tool.json', 'browser-tool-mcp.cjs']) {
  fs.copyFileSync(path.resolve('electron', name), path.join(outdir, name));
}
fs.mkdirSync(browserExtension, { recursive: true });
for (const name of ['manifest.json', 'popup.html', 'popup.css', 'popup.js']) {
  fs.copyFileSync(path.resolve('browser-extension', name), path.join(browserExtension, name));
}
const browserExtensionIcons = path.join(browserExtension, 'icons');
fs.mkdirSync(browserExtensionIcons, { recursive: true });
for (const size of ['16', '32', '48', '128']) {
  fs.copyFileSync(
    path.resolve('browser-extension', 'icons', `icon${size}.png`),
    path.join(browserExtensionIcons, `icon${size}.png`)
  );
}
await esbuild.build({
  entryPoints: ['browser-extension/worker.ts'],
  outfile: path.join(browserExtension, 'worker.js'),
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  format: 'iife',
});

console.log('[electron] built dist-electron/main.js, preload.js, pi-desk-core-extension.mjs, pi-team-extension.mjs, and local-asr-worker.cjs');
