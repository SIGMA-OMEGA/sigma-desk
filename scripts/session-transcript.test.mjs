import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/session-transcript.ts', import.meta.url))],
  write: false, platform: 'node', format: 'esm', bundle: true,
});
const { readPiSessionTranscript, readSessionTranscript } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const entry = (id, parentId, role, content) => ({ type: 'message', id, parentId, message: { role, content } });
const before = entry('u1', null, 'user', '压缩前的问题');
const answer = entry('a1', 'u1', 'assistant', '压缩前的完整回答');
const compact = {
  type: 'compaction', id: 'c', parentId: 'a1', firstKeptEntryId: 'a1',
  summary: '给模型看的摘要', timestamp: '2026-01-01T00:00:00Z',
};
const after = entry('u2', 'c', 'user', '压缩后的问题');
const compactAgain = { ...compact, id: 'c2', parentId: 'u2', firstKeptEntryId: 'u2' };
const contextEdit = { type: 'context_edit', id: 'edit', parentId: 'c2', targetId: 'u1', replacement: null };
const offBranch = entry('other', 'a1', 'user', '另一条分支的问题');
const saved = [before, answer, compact, after, compactAgain, contextEdit];
const marker = { role: 'compactionSummary', timestamp: Date.parse(compact.timestamp) };
const expected = [before.message, answer.message, marker, after.message, marker];

async function withSession(t, contents) {
  const dir = await mkdtemp(join(tmpdir(), 'sigma-transcript-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'session.jsonl');
  await writeFile(file, contents);
  return file;
}

test('live transcript preserves full history across repeat compaction and ignores context edits and other branches', async () => {
  const messages = await readPiSessionTranscript(async () => ({
    entries: [...saved, offBranch], leafId: 'edit',
  }));
  assert.deepEqual(messages, expected);
});

test('an explicitly empty active branch does not resurrect the previous disk transcript', async (t) => {
  const file = await withSession(t, saved.map((item) => JSON.stringify(item)).join('\n'));
  assert.deepEqual(await readPiSessionTranscript(async () => ({ entries: saved, leafId: null }), file), []);
});

test('Pi without get_entries uses the full disk branch, ignoring an incomplete final write', async (t) => {
  const file = await withSession(t, [...saved.map((item) => JSON.stringify(item)), '{"type":'].join('\n'));
  assert.deepEqual(readSessionTranscript(file), expected);
  assert.deepEqual(await readPiSessionTranscript(async () => { throw new Error('Unknown command'); }, file), expected);
});

test('unavailable transcript is distinguished from an empty branch', async () => {
  assert.equal(await readPiSessionTranscript(async () => null), null);
});
