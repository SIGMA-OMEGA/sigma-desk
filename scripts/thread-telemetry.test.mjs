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
  assert.equal(noSample.peakTokPerSec, 100);
  assert.equal(noSample.history.length, 1);
  assert.equal(noSample.history[0].tokPerSec, 100);
});

test('tracks peak speed and keeps recent round history with cache hit rate', () => {
  let run = startTelemetry(1000);
  run = recordStreamDelta(run, 1500, 10);
  run = recordStreamDelta(run, 2500, 144);
  const first = settleTelemetry(2600, run, { cacheHitPct: 82 });
  assert.equal(first.streamTokPerSec, 60);
  assert.equal(first.peakTokPerSec, 60);
  assert.equal(first.history.length, 1);
  assert.equal(first.history[0].cacheHitPct, 82);

  let run2 = startTelemetry(3000, first);
  run2 = recordStreamDelta(run2, 3200, 10);
  run2 = recordStreamDelta(run2, 4200, 288);
  const second = settleTelemetry(4300, run2, { cacheHitPct: 91 });
  assert.equal(second.streamTokPerSec, 120);
  assert.equal(second.peakTokPerSec, 120);
  assert.equal(second.history.length, 2);
  assert.equal(second.history[1].tokPerSec, 120);
  assert.equal(second.history[1].cacheHitPct, 91);
});
