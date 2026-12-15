import type { ThreadTelemetry } from './types/pi';

const MIN_SAMPLE_MS = 300;
const MIN_SAMPLE_CHARS = 8;
const ESTIMATED_CHARS_PER_TOKEN = 2.4;
const MAX_TELEMETRY_HISTORY = 16;

function rate(chars: number, ms: number): number | undefined {
  return ms >= MIN_SAMPLE_MS && chars >= MIN_SAMPLE_CHARS
    ? Math.max(1, Math.round(chars * 1000 / (ESTIMATED_CHARS_PER_TOKEN * ms)))
    : undefined;
}

export function startTelemetry(now: number, prev?: ThreadTelemetry): ThreadTelemetry {
  return {
    requestStartedAt: now,
    totalSampleChars: prev?.totalSampleChars,
    totalSampleMs: prev?.totalSampleMs,
    avgTokPerSec: prev?.avgTokPerSec,
    peakTokPerSec: prev?.peakTokPerSec,
    history: prev?.history,
  };
}

export function recordStreamDelta(prev: ThreadTelemetry, now: number, chars: number): ThreadTelemetry {
  if (chars <= 0 || prev.completedAt != null) return prev;
  const firstTokenAt = prev.firstTokenAt ?? now;
  const firstAt = prev.windowFirstAt ?? now;
  const lastAt = Math.max(now, prev.windowLastAt ?? firstAt);
  // A first chunk may bundle a lot of output, but has no observed streaming interval.
  // Exclude all content delivered at that first timestamp from rate samples.
  const windowChars = (prev.windowChars ?? 0) + (lastAt > firstAt ? chars : 0);
  const sampleMs = lastAt - firstAt;
  const windowRate = rate(windowChars, sampleMs);
  // Include the valid open window in the live average; settleTelemetry commits it only once.
  const avgTokPerSec = windowRate == null
    ? prev.avgTokPerSec
    : rate(
        (prev.totalSampleChars ?? 0) + (prev.turnSampleChars ?? 0) + windowChars,
        (prev.totalSampleMs ?? 0) + (prev.turnSampleMs ?? 0) + sampleMs
      );
  const peakTokPerSec = windowRate != null
    ? Math.max(prev.peakTokPerSec ?? 0, windowRate)
    : prev.peakTokPerSec;
  return {
    ...prev,
    firstTokenAt,
    ttftMs: Math.max(0, firstTokenAt - (prev.requestStartedAt ?? firstTokenAt)),
    windowFirstAt: firstAt,
    windowLastAt: lastAt,
    windowChars,
    streamTokPerSec: windowRate ?? prev.streamTokPerSec,
    avgTokPerSec,
    peakTokPerSec,
  };
}

export function closeStreamWindow(prev: ThreadTelemetry): ThreadTelemetry {
  if (prev.windowFirstAt == null || prev.windowLastAt == null) return prev;
  const duration = prev.windowLastAt - prev.windowFirstAt;
  const chars = prev.windowChars ?? 0;
  const sampled = rate(chars, duration) != null;
  return {
    ...prev,
    windowFirstAt: undefined,
    windowLastAt: undefined,
    windowChars: undefined,
    turnSampleChars: (prev.turnSampleChars ?? 0) + (sampled ? chars : 0),
    turnSampleMs: (prev.turnSampleMs ?? 0) + (sampled ? duration : 0),
  };
}

export function settleTelemetry(
  now: number,
  prev?: ThreadTelemetry,
  meta?: { cacheHitPct?: number }
): ThreadTelemetry | undefined {
  if (!prev || prev.requestStartedAt == null || prev.completedAt != null) return prev;
  const closed = closeStreamWindow(prev);
  const totalSampleChars = (closed.totalSampleChars ?? 0) + (closed.turnSampleChars ?? 0);
  const totalSampleMs = (closed.totalSampleMs ?? 0) + (closed.turnSampleMs ?? 0);
  const replyDurationMs = Math.max(0, now - prev.requestStartedAt);
  const roundRate = rate(closed.turnSampleChars ?? 0, closed.turnSampleMs ?? 0);
  const peakTokPerSec = roundRate != null
    ? Math.max(closed.peakTokPerSec ?? 0, roundRate)
    : closed.peakTokPerSec;
  const prevHistory = closed.history ?? [];
  const nextHistory = roundRate != null
    ? [
        ...prevHistory,
        {
          tokPerSec: roundRate,
          ...(meta?.cacheHitPct != null && Number.isFinite(meta.cacheHitPct)
            ? { cacheHitPct: Math.max(0, Math.min(100, Math.round(meta.cacheHitPct))) }
            : {}),
          ...(closed.ttftMs != null ? { ttftMs: closed.ttftMs } : {}),
          replyDurationMs,
        },
      ].slice(-MAX_TELEMETRY_HISTORY)
    : prevHistory.length > 0
      ? prevHistory
      : undefined;

  return {
    ...closed,
    completedAt: now,
    replyDurationMs,
    streamTokPerSec: roundRate,
    totalSampleChars,
    totalSampleMs,
    avgTokPerSec: rate(totalSampleChars, totalSampleMs),
    peakTokPerSec,
    history: nextHistory,
  };
}
