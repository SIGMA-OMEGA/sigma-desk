import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/turn-reviews.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { matchTurnReviews } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const reply = (id, timestamp, isStreaming = false) => ({ id, timestamp, role: 'assistant', isStreaming });
const record = (id, assistantAt, capturedAt = assistantAt, startedAt) => ({ id, assistantAt, capturedAt, startedAt });

test('completed replies retain their own card during new streams and after loading history', () => {
  const older = record('old', 10, 12);
  const newer = record('new', 20, 23);
  const messages = [reply('a', 10), reply('b', 20, true)];
  assert.deepEqual([...matchTurnReviews(messages, [older, newer])], [['a', older]]);
  const loaded = [reply('hist_a', 10), reply('hist_b', 20), reply('qa', 30)];
  assert.deepEqual([...matchTurnReviews(loaded, [older, newer])], [['hist_a', older], ['hist_b', newer]]);
});

test('legacy records bind only to prior replies; a missing exact reply never remaps', () => {
  const legacy = record('legacy', undefined, 18);
  const removedBranch = record('branch', 15, 18);
  const incomplete = record('no-reply', undefined, 19, 14);
  const messages = [reply('past', 10), reply('later', 20)];
  assert.deepEqual([...matchTurnReviews(messages, [removedBranch, incomplete, legacy])], [['past', legacy]]);
});
