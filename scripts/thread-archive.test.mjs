import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

async function loadStoreClass(userDataDir) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../electron/store.ts', import.meta.url))],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'stub-electron-store',
        setup(builder) {
          builder.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export const app = { getPath: () => ${JSON.stringify(userDataDir)} };`,
          }));
        },
      },
    ],
  });
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
  );
  return mod.AppStore;
}

test('AppStore archiveThread / unarchiveThread preserves updatedAt and persists across reload', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-archive-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const AppStore = await loadStoreClass(dir);
  const store = new AppStore();
  const project = store.addProject(dir, 'demo');
  const thread = store.createThread(project.id, '排查归档功能');
  store.updateThread(thread.id, { pinned: true });
  const beforeArchive = store.getThread(thread.id);
  assert.equal(beforeArchive.pinned, true);
  assert.ok(!beforeArchive.archived);

  const archived = store.archiveThread(thread.id);
  assert.ok(archived);
  assert.equal(archived.archived, true);
  assert.equal(archived.pinned, false);
  assert.ok(typeof archived.archivedAt === 'number' && archived.archivedAt > 0);
  assert.equal(archived.updatedAt, beforeArchive.updatedAt);

  // Reload from disk to verify persistence
  const reloaded = new AppStore();
  const persisted = reloaded.getThread(thread.id);
  assert.equal(persisted.archived, true);
  assert.equal(persisted.archivedAt, archived.archivedAt);

  const restored = reloaded.unarchiveThread(thread.id);
  assert.ok(restored);
  assert.equal(restored.archived, false);
  assert.equal(restored.archivedAt, undefined);
  assert.equal(restored.updatedAt, beforeArchive.updatedAt);
});

test('running an existing thread advances its time and project order without changing its pin', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-thread-activity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const AppStore = await loadStoreClass(dir);
  const store = new AppStore();
  const project = store.addProject(dir, 'activity');
  const other = store.addProject(join(dir, 'other'), 'other');
  const thread = store.createThread(project.id, '继续旧对话');
  const otherThread = store.createThread(other.id, '另一个项目');
  const pinned = store.updateThread(thread.id, { pinned: true });
  const finishedAt = Math.max(thread.updatedAt, otherThread.updatedAt) + 5000;
  assert.equal(store.recordThreadActivity(thread.id, finishedAt), true);
  assert.equal(store.recordThreadActivity(thread.id, thread.updatedAt), false);
  assert.equal(store.recordThreadActivity('missing', finishedAt), false);

  const reloaded = new AppStore();
  assert.equal(reloaded.getThread(thread.id).updatedAt, finishedAt);
  assert.equal(reloaded.getThread(thread.id).pinnedAt, pinned.pinnedAt);
  assert.equal(reloaded.getProject(project.id).updatedAt, finishedAt);
  assert.equal(reloaded.getThread(otherThread.id).updatedAt, otherThread.updatedAt);
});

test('AppStore defaults and updates queuedMessageMode and sendMessageShortcut', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-composer-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const AppStore = await loadStoreClass(dir);
  const store = new AppStore();
  assert.equal(store.getSettings().queuedMessageMode, 'steer');
  assert.equal(store.getSettings().sendMessageShortcut, 'enter');

  store.updateSettings({
    queuedMessageMode: 'queue',
    sendMessageShortcut: 'ctrl+enter',
  });

  const reloaded = new AppStore();
  assert.equal(reloaded.getSettings().queuedMessageMode, 'queue');
  assert.equal(reloaded.getSettings().sendMessageShortcut, 'ctrl+enter');
});

test('AppStore toggling pinned records pinnedAt without mutating updatedAt and clears on unpin/archive', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-pin-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const AppStore = await loadStoreClass(dir);
  const store = new AppStore();
  const project = store.addProject(dir, 'demo');
  const thread = store.createThread(project.id, '置顶排序验证');
  const originalUpdatedAt = thread.updatedAt;

  // Ensure Date.now() advances so any accidental mutation to updatedAt is caught
  await new Promise((resolve) => setTimeout(resolve, 20));

  const pinned = store.updateThread(thread.id, { pinned: true });
  assert.ok(pinned);
  assert.equal(pinned.pinned, true);
  assert.ok(typeof pinned.pinnedAt === 'number' && pinned.pinnedAt > originalUpdatedAt);
  assert.equal(pinned.updatedAt, originalUpdatedAt);

  await new Promise((resolve) => setTimeout(resolve, 20));

  const unpinned = store.updateThread(thread.id, { pinned: false });
  assert.ok(unpinned);
  assert.equal(unpinned.pinned, false);
  assert.equal(unpinned.pinnedAt, undefined);
  assert.equal(unpinned.updatedAt, originalUpdatedAt);

  store.updateThread(thread.id, { pinned: true });
  const archived = store.archiveThread(thread.id);
  assert.ok(archived);
  assert.equal(archived.pinned, false);
  assert.equal(archived.pinnedAt, undefined);
  assert.equal(archived.updatedAt, originalUpdatedAt);
});

test('AppStore resolves virtual standalone conversations workspace without polluting projects list', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-standalone-conv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const AppStore = await loadStoreClass(dir);
  const store = new AppStore();
  assert.equal(store.getSnapshot().projects.length, 0);

  const standaloneProj = store.getProject('__conversations__');
  assert.ok(standaloneProj);
  assert.equal(standaloneProj.id, '__conversations__');
  assert.equal(standaloneProj.name, '对话');
  assert.ok(standaloneProj.path.includes('conversations-workspace'));

  const thread = store.createThread('__conversations__', '临时提问');
  assert.equal(thread.projectId, '__conversations__');
  assert.equal(store.getSnapshot().projects.length, 0);
  assert.equal(store.getThread(thread.id)?.projectId, '__conversations__');
});
