import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/thread-telemetry.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { startTelemetry, recordStreamDelta, closeStreamWindow, settleTelemetry } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('records first output latency but does not compute speed from one bundled chunk', () => {
  const first = recordStreamDelta(startTelemetry(1000), 1400, 250_000);
  assert.equal(first.ttftMs, 400);
  assert.equal(first.streamTokPerSec, undefined);
  assert.equal(first.avgTokPerSec, undefined);
  const end = settleTelemetry(1401, first);
  assert.equal(end.replyDurationMs, 401);
  assert.equal(end.streamTokPerSec, undefined);
  assert.equal(end.avgTokPerSec, undefined);
});

test('non-streamed replies have elapsed time but no invented first token or speed', () => {
  const end = settleTelemetry(7600, startTelemetry(1000));
  assert.equal(end.replyDurationMs, 6600);
  assert.equal(end.ttftMs, undefined);
  assert.equal(end.streamTokPerSec, undefined);
  assert.equal(settleTelemetry(8000, end), end);
  assert.equal(settleTelemetry(8000), undefined);
});

test('excludes coalesced first chunks and tool wait from the measured intervals', () => {
  let run = startTelemetry(1000);
  run = recordStreamDelta(run, 2000, 3000);
  run = recordStreamDelta(run, 2000, 9000);
  run = recordStreamDelta(run, 2100, 24);
  assert.equal(run.streamTokPerSec, undefined);
  run = recordStreamDelta(run, 2500, 36);
  assert.equal(run.streamTokPerSec, 50);
  assert.equal(run.avgTokPerSec, 50);
  run = closeStreamWindow(run);
  assert.equal(run.avgTokPerSec, 50);
  run = recordStreamDelta(run, 12_000, 4800);
  assert.equal(run.avgTokPerSec, 50);
  run = recordStreamDelta(run, 13_500, 60);
  assert.equal(run.avgTokPerSec, 25);
  const end = settleTelemetry(14_000, run);
  assert.equal(end.ttftMs, 1000);
  assert.equal(end.replyDurationMs, 13_000);
  assert.equal(end.streamTokPerSec, 25);
  assert.equal(end.avgTokPerSec, 25);
});

test('conversation average is weighted and skips rounds without a valid sample', () => {
  const prior = { avgTokPerSec: 25, totalSampleMs: 2000, totalSampleChars: 120 };
  let run = startTelemetry(1000, prior);
  run = recordStreamDelta(run, 2000, 50);
  assert.equal(run.avgTokPerSec, 25);
  run = recordStreamDelta(run, 3000, 240);
  assert.equal(run.streamTokPerSec, 100);
  assert.equal(run.avgTokPerSec, 50);
  const end = settleTelemetry(3500, run);
  assert.equal(end.streamTokPerSec, 100);
  assert.equal(end.avgTokPerSec, 50);
  const noSample = settleTelemetry(5000, startTelemetry(4000, end));
  assert.equal(noSample.streamTokPerSec, undefined);
  assert.equal(noSample.avgTokPerSec, 50);
});
