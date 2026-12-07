import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/workspace-changes.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const {
  computeUnifiedDiff,
  captureWorkspaceSnapshot,
  diffWorkspaceSnapshots,
  WorkspaceChangesTracker,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const { outputFiles: reviewFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/code-review.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { prepareHistoricalReview } = await import(`data:text/javascript;base64,${Buffer.from(reviewFiles[0].contents).toString('base64')}`);

function makeTempDir(t, prefix = 'sigma-turn-changes-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('computeUnifiedDiff accurately counts added/removed lines and builds multi-hunk unified diff', () => {
  const oldText = [
    'line 1',
    'line 2',
    'line 3',
    'line 4',
    'line 5',
    'line 6',
    'line 7',
    'line 8',
    'line 9',
    'line 10',
    'line 11',
    'line 12',
  ].join('\n') + '\n';

  const newText = [
    'line 1',
    'line 2 edited',
    'line 3',
    'line 4',
    'line 5',
    'line 6',
    'line 7',
    'line 8',
    'line 9',
    'line 10',
    'line 11 edited',
    'line 11.5 inserted',
    'line 12',
  ].join('\n') + '\n';

  const res = computeUnifiedDiff('src/demo.ts', oldText, newText);
  assert.equal(res.added, 3);
  assert.equal(res.removed, 2);
  assert.match(res.diff, /^--- a\/src\/demo\.ts\n\+\+\+ b\/src\/demo\.ts/m);
  assert.match(res.diff, /-line 2\n\+line 2 edited/);
  assert.match(res.diff, /-line 11\n\+line 11 edited\n\+line 11\.5 inserted/);
  // Two separate hunks since edits are >6 lines apart
  assert.equal((res.diff.match(/^@@ /gm) || []).length, 2);
});

test('tracks added, modified, deleted, binary, and ignored files in a non-Git workspace', async (t) => {
  const cwd = makeTempDir(t, 'sigma-nongit-');
  const cacheBase = makeTempDir(t, 'sigma-cache-');

  mkdirSync(join(cwd, 'src'), { recursive: true });
  mkdirSync(join(cwd, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(cwd, '.sigma-media'), { recursive: true });

  writeFileSync(join(cwd, 'src', 'keep.ts'), 'export const a = 1;\n');
  writeFileSync(join(cwd, 'src', 'modify.ts'), 'const x = 1;\nconst y = 2;\n');
  writeFileSync(join(cwd, 'src', 'remove.ts'), 'old1\nold2\n');
  writeFileSync(join(cwd, 'src', '中文 [1].txt'), '第一行\n第二行\n');

  const tracker = new WorkspaceChangesTracker(cacheBase);
  await tracker.beginTurn('thr_1', cwd);

  // Mid-turn steer should NOT overwrite baseline
  writeFileSync(join(cwd, 'src', 'modify.ts'), 'const x = 10;\nconst y = 2;\nconst z = 3;\n');
  await tracker.beginTurn('thr_1', cwd);

  // Touch keep.ts mtime without modifying content -> must NOT be reported
  const future = new Date(Date.now() + 5000);
  utimesSync(join(cwd, 'src', 'keep.ts'), future, future);

  // Delete remove.ts, edit Chinese filename, add new text & binary files, write ignored dirs
  unlinkSync(join(cwd, 'src', 'remove.ts'));
  writeFileSync(join(cwd, 'src', '中文 [1].txt'), '第一行\n第二行已改\n第三行\n');
  writeFileSync(join(cwd, 'src', 'added.ts'), 'export const fresh = true;\nexport const two = 2;\n');
  writeFileSync(join(cwd, 'logo.bin'), Buffer.from([0, 1, 2, 3]));
  writeFileSync(join(cwd, 'node_modules', 'pkg', 'index.js'), 'ignored\n');
  writeFileSync(join(cwd, '.sigma-media', 'gen.png'), Buffer.from([0, 255]));

  const summary = await tracker.finishTurn('thr_1');
  assert.ok(summary);
  assert.equal(summary.threadId, 'thr_1');
  const byPath = new Map(summary.files.map((f) => [f.path, f]));

  assert.equal(byPath.has('src/keep.ts'), false);
  assert.equal(byPath.has('node_modules/pkg/index.js'), false);
  assert.equal(byPath.has('.sigma-media/gen.png'), false);

  assert.deepEqual(byPath.get('src/modify.ts'), {
    status: 'M',
    path: 'src/modify.ts',
    staged: false,
    added: 2,
    removed: 1,
  });
  assert.deepEqual(byPath.get('src/added.ts'), {
    status: 'A',
    path: 'src/added.ts',
    staged: false,
    added: 2,
    removed: 0,
  });
  assert.deepEqual(byPath.get('src/remove.ts'), {
    status: 'D',
    path: 'src/remove.ts',
    staged: false,
    added: 0,
    removed: 2,
  });
  assert.deepEqual(byPath.get('src/中文 [1].txt'), {
    status: 'M',
    path: 'src/中文 [1].txt',
    staged: false,
    added: 2,
    removed: 1,
  });
  assert.deepEqual(byPath.get('logo.bin'), {
    status: 'A',
    path: 'logo.bin',
    staged: false,
  });

  const singleDiff = tracker.getTurnDiff('thr_1', 'src/modify.ts');
  assert.match(singleDiff, /-const x = 1;\n\+const x = 10;/);
  assert.match(singleDiff, /\+const z = 3;/);

  const fullDiff = tracker.getTurnDiff('thr_1');
  assert.match(fullDiff, /\+\+\+ b\/src\/added\.ts/);
  assert.match(fullDiff, /--- a\/src\/remove\.ts/);

  // A second editing turn keeps a separate diff, even for the same path.
  await tracker.beginTurn('thr_1', cwd);
  writeFileSync(join(cwd, 'src', 'added.ts'), 'export const fresh = false;\nexport const two = 2;\n');
  const assistantAt = Date.now();
  tracker.noteAssistant('thr_1', assistantAt);
  const second = await tracker.finishTurn('thr_1');
  assert.notEqual(second.id, summary.id);
  assert.equal(second.assistantAt, assistantAt);

  const review = await prepareHistoricalReview(tracker, 'thr_1', summary.id);
  assert.match(review, /record_id="[^"]+"/);
  assert.match(review, /\+export const fresh = true/);
  assert.doesNotMatch(review, /fresh = false/);
  assert.match(review, /缺失或截断的文件（1）：\["logo.bin"\]/);
  await assert.rejects(prepareHistoricalReview(tracker, 'thr_1', 'missing'), /找不到选定/);

  // Pure Q&A does not create a new review or remove either old review.
  await tracker.beginTurn('thr_1', cwd);
  assert.equal(await tracker.finishTurn('thr_1'), null);

  const restarted = new WorkspaceChangesTracker(cacheBase);
  assert.deepEqual(restarted.listTurnChanges('thr_1'), [summary, second]);
  assert.match(restarted.getTurnDiff('thr_1', 'src/added.ts', summary.id), /\+export const fresh = true;/);
  assert.match(restarted.getTurnDiff('thr_1', 'src/added.ts', second.id), /-export const fresh = true;\n\+export const fresh = false;/);
  assert.match(restarted.getTurnDiff('thr_1', undefined, summary.id), /--- a\/src\/remove\.ts/);
  assert.equal(restarted.getTurnDiff('thr_1', undefined, 'unknown'), '');

  restarted.clearThread('thr_1');
  assert.deepEqual(new WorkspaceChangesTracker(cacheBase).listTurnChanges('thr_1'), []);
});

test('recovers old turns from the active session branch and keeps the legacy snapshot for its own reply', async (t) => {
  const cwd = makeTempDir(t);
  const base = makeTempDir(t);
  const sessionFile = join(base, 'history.jsonl');
  const edit = (id, oldText, newText) => ({ type: 'toolCall', id, name: 'edit', arguments: { path: 'foo.txt', oldText, newText } });
  const entry = (id, parentId, role, timestamp, content, extra = {}) => ({
    type: 'message', id, parentId, message: { role, timestamp, content, ...extra },
  });
  writeFileSync(sessionFile, [
    entry('u1', null, 'user', 10, 'first change'),
    entry('a1', 'u1', 'assistant', 20, [edit('t1', 'one', 'two')]),
    entry('r1', 'a1', 'toolResult', 25, [], { toolCallId: 't1' }),
    entry('a2', 'r1', 'assistant', 30, 'first reply'),
    entry('abandoned', 'a2', 'assistant', 35, [edit('abandoned', 'two', 'wrong branch')]),
    entry('u2', 'a2', 'user', 40, 'second change'),
    entry('a3', 'u2', 'assistant', 50, [edit('t2', 'two', 'three'), edit('bad', 'three', 'failed edit')]),
    entry('error', 'a3', 'toolResult', 54, [], { toolCallId: 'bad', isError: true }),
    entry('a4', 'error', 'assistant', 60, 'second reply'),
    entry('u3', 'a4', 'user', 70, 'just asking'),
    entry('a5', 'u3', 'assistant', 80, 'no changes'),
  ].map((item) => JSON.stringify(item)).join('\n'));
  const file = { path: 'foo.txt', status: 'M', staged: false, added: 1, removed: 1 };
  const dir = join(base, 'turn-changes');
  mkdirSync(dir);
  writeFileSync(join(dir, 'thr.json'), JSON.stringify({
    threadId: 'thr', cwd, capturedAt: 65, files: [file], diffs: { 'foo.txt': 'saved exact diff' },
  }));
  const tracker = new WorkspaceChangesTracker(base, () => ({ cwd, sessionFile }));
  const reviews = tracker.listTurnChanges('thr');
  assert.deepEqual(reviews.map(({ id, assistantAt }) => [id, assistantAt]), [['session-30', 30], ['legacy', 60]]);
  assert.match(tracker.getTurnDiff('thr', undefined, 'session-30'), /-one\n\+two/);
  assert.equal(tracker.getTurnDiff('thr', undefined, 'legacy'), 'saved exact diff');

  await tracker.beginTurn('thr', cwd);
  writeFileSync(join(cwd, 'new.txt'), 'brand new\n');
  tracker.noteAssistant('thr', Date.now());
  const newReview = await tracker.finishTurn('thr');
  const restarted = new WorkspaceChangesTracker(base, () => ({ cwd, sessionFile }));
  assert.deepEqual(restarted.listTurnChanges('thr').map((review) => review.id), ['session-30', 'legacy', newReview.id]);
  assert.equal(restarted.getTurnDiff('thr', undefined, 'legacy'), 'saved exact diff');

  // Without the legacy snapshot the second turn can still be recovered, without failed edits.
  tracker.clearThread('thr');
  assert.deepEqual(tracker.listTurnChanges('thr').map((review) => review.assistantAt), [30, 60]);
  const second = tracker.getTurnDiff('thr', undefined, 'session-60');
  assert.match(second, /-two\n\+three/);
  assert.doesNotMatch(second, /failed edit|wrong branch/);
});

test('diffWorkspaceSnapshots handles empty baseline and snapshot capture speed', async (t) => {
  const cwd = makeTempDir(t, 'sigma-empty-');
  const before = await captureWorkspaceSnapshot(cwd);
  writeFileSync(join(cwd, 'hello.md'), '# Title\n\nBody\n');
  const after = await captureWorkspaceSnapshot(cwd);
  const { files, diffs } = diffWorkspaceSnapshots(before, after);
  assert.deepEqual(files, [
    { status: 'A', path: 'hello.md', staged: false, added: 3, removed: 0 },
  ]);
  assert.match(diffs['hello.md'], /\+# Title/);
});

test('inspectUndoChanges and revertChangesSince restore multi-turn edits, recreate deleted files, and remove added files', async (t) => {
  const cwd = makeTempDir(t, 'sigma-undo-cwd-');
  const cacheBase = makeTempDir(t, 'sigma-undo-cache-');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'app.ts'), 'const v = 0;\n');
  writeFileSync(join(cwd, 'src', 'old.ts'), 'export const keep = true;\n');

  const tracker = new WorkspaceChangesTracker(cacheBase);

  // Turn 1: modify app.ts (v0 -> v1)
  const turn1Start = Date.now();
  await tracker.beginTurn('thr_undo', cwd);
  writeFileSync(join(cwd, 'src', 'app.ts'), 'const v = 1;\n');
  tracker.noteAssistant('thr_undo', turn1Start + 5);
  await tracker.finishTurn('thr_undo');

  await new Promise((r) => setTimeout(r, 15));

  // Turn 2: modify app.ts (v1 -> v2), add new.ts, delete old.ts
  const turn2Start = Date.now();
  await tracker.beginTurn('thr_undo', cwd);
  writeFileSync(join(cwd, 'src', 'app.ts'), 'const v = 2;\n');
  writeFileSync(join(cwd, 'src', 'new.ts'), 'export const created = 1;\n');
  unlinkSync(join(cwd, 'src', 'old.ts'));
  tracker.noteAssistant('thr_undo', turn2Start + 5);
  await tracker.finishTurn('thr_undo');

  await new Promise((r) => setTimeout(r, 15));

  // Turn 3: modify app.ts again (v2 -> v3) and modify new.ts
  const turn3Start = Date.now();
  await tracker.beginTurn('thr_undo', cwd);
  writeFileSync(join(cwd, 'src', 'app.ts'), 'const v = 3;\n');
  writeFileSync(join(cwd, 'src', 'new.ts'), 'export const created = 2;\n');
  tracker.noteAssistant('thr_undo', turn3Start + 5);
  await tracker.finishTurn('thr_undo');

  // Inspecting undo to before Turn 2 should restore app.ts to v1, recreate old.ts, and delete new.ts
  const inspected = await tracker.inspectUndoChanges('thr_undo', turn2Start);
  assert.deepEqual(inspected.unreversibleFiles, []);
  assert.deepEqual(inspected.reversibleFiles, [
    { path: 'src/app.ts', action: 'restore', added: 1, removed: 1 },
    { path: 'src/new.ts', action: 'delete' },
    { path: 'src/old.ts', action: 'recreate', added: 1, removed: 0 },
  ]);

  const result = await tracker.revertChangesSince('thr_undo', turn2Start, true);
  assert.deepEqual(result, { restoredCount: 2, deletedCount: 1, skippedCount: 0 });
  assert.equal(readFileSync(join(cwd, 'src', 'app.ts'), 'utf-8'), 'const v = 1;\n');
  assert.equal(readFileSync(join(cwd, 'src', 'old.ts'), 'utf-8'), 'export const keep = true;\n');
  assert.equal(existsSync(join(cwd, 'src', 'new.ts')), false);

  // Only Turn 1 change record should remain persisted after undoing back to before Turn 2
  const remaining = new WorkspaceChangesTracker(cacheBase).listTurnChanges('thr_undo');
  assert.equal(remaining.length, 1);
});
