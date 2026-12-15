import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { PiSessionStats, TelemetrySamplePoint, ThreadTelemetry } from '../types/pi';

function formatSeconds1(ms?: number): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  return ms < 100 ? '<0.1s' : `${(ms / 1000).toFixed(1)}s`;
}

function formatDurationHuman(ms?: number): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 100) return '<0.1 秒';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} 秒`;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分`;
}

function formatCompactTok(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatTokPerSec(val?: number): string {
  if (val == null || !Number.isFinite(val) || val <= 0) return '—';
  return `≈${val} tok/s`;
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/** Crisp speedometer dial icon matching Reference Image 3 */
export const SpeedometerGaugeIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className="telemetry-gauge-icon">
    <path d="M7.8 2.2h4.4" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    <circle cx="10" cy="11.1" r="6.8" stroke="currentColor" strokeWidth="1.6" />
    <path
      d="M5.6 11.4a4.4 4.4 0 0 1 8.8 0"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      opacity="0.32"
    />
    <path d="M10 11.2l3.1-1.9" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    <circle cx="10" cy="11.2" r="1.25" fill="currentColor" />
  </svg>
);

export interface SessionTelemetryMetrics {
  turns: number;
  toolCalls: number;
  modelName: string;
  inputRaw: number;
  cacheReadRaw: number;
  totalInput: number;
  outputRaw: number;
  totalTokens: number;
  cacheHitPct: number;
  costUsd: number;
  ttftMs?: number;
  replyMs?: number;
  latestTokPerSec?: number;
  avgTokPerSec?: number;
  peakTokPerSec?: number;
  displayTokPerSec?: number;
  samples: TelemetrySamplePoint[];
}

export function computeSessionTelemetryMetrics(input: {
  stats: PiSessionStats | null;
  telemetry?: ThreadTelemetry;
  turnCount: number;
  modelLabel?: string;
  isStreaming: boolean;
  liveNow: number;
}): SessionTelemetryMetrics {
  const { stats, telemetry, turnCount, modelLabel, isStreaming, liveNow } = input;
  const turns = Math.max(stats?.userMessages ?? 0, turnCount);
  const toolCalls = stats?.toolCalls ?? 0;
  const inputRaw = stats?.tokens?.input ?? 0;
  const cacheReadRaw = stats?.tokens?.cacheRead ?? 0;
  const totalInput = inputRaw + cacheReadRaw;
  const outputRaw = stats?.tokens?.output ?? 0;
  const totalTokens = stats?.tokens?.total ?? totalInput + outputRaw;
  const cacheHitPct = totalInput > 0 ? Math.round((cacheReadRaw / totalInput) * 100) : 0;
  const costUsd = stats?.cost ?? 0;
  const replyMs =
    isStreaming && telemetry?.requestStartedAt != null
      ? Math.max(0, liveNow - telemetry.requestStartedAt)
      : telemetry?.replyDurationMs;

  const latestTokPerSec =
    telemetry?.streamTokPerSec != null && telemetry.streamTokPerSec > 0
      ? telemetry.streamTokPerSec
      : undefined;
  const avgTokPerSec =
    telemetry?.avgTokPerSec != null && telemetry.avgTokPerSec > 0
      ? telemetry.avgTokPerSec
      : undefined;
  const peakTokPerSec =
    telemetry?.peakTokPerSec != null && telemetry.peakTokPerSec > 0
      ? telemetry.peakTokPerSec
      : latestTokPerSec ?? avgTokPerSec;

  const displayTokPerSec = latestTokPerSec ?? avgTokPerSec;

  const baseHistory = telemetry?.history ?? [];
  const samples: TelemetrySamplePoint[] =
    isStreaming && latestTokPerSec != null
      ? [
          ...baseHistory,
          {
            tokPerSec: latestTokPerSec,
            cacheHitPct: totalInput > 0 ? cacheHitPct : undefined,
            ttftMs: telemetry?.ttftMs,
            replyDurationMs: replyMs,
          },
        ].slice(-16)
      : baseHistory;

  return {
    turns,
    toolCalls,
    modelName: (modelLabel ?? '').trim(),
    inputRaw,
    cacheReadRaw,
    totalInput,
    outputRaw,
    totalTokens,
    cacheHitPct,
    costUsd,
    ttftMs: telemetry?.ttftMs,
    replyMs,
    latestTokPerSec,
    avgTokPerSec,
    peakTokPerSec,
    displayTokPerSec,
    samples,
  };
}

const ThroughputSparkline: React.FC<{
  samples: TelemetrySamplePoint[];
  avgTokPerSec?: number;
  ttftMs?: number;
  replyMs?: number;
  isStreaming: boolean;
}> = ({ samples, avgTokPerSec, ttftMs, replyMs, isStreaming }) => {
  const chart = useMemo(() => {
    const w = 248;
    const h = 58;
    const padX = 6;
    const padTop = 8;
    const padBottom = 6;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBottom;

    const speeds = samples.map((s) => s.tokPerSec);
    const maxSpeed = Math.max(...speeds, avgTokPerSec ?? 0, 10);
    const minSpeed = Math.min(...speeds, avgTokPerSec ?? maxSpeed);
    const span = Math.max(maxSpeed - minSpeed * 0.55, maxSpeed * 0.35, 1);
    const floor = Math.max(0, maxSpeed - span);

    const stepX = samples.length > 1 ? innerW / (samples.length - 1) : 0;
    const speedPts = samples.map((s, idx) => ({
      x: padX + idx * stepX,
      y: padTop + innerH - ((s.tokPerSec - floor) / span) * innerH,
    }));

    const cachePts = samples
      .map((s, idx) =>
        s.cacheHitPct != null
          ? {
              x: padX + idx * stepX,
              y: padTop + innerH - (Math.max(0, Math.min(100, s.cacheHitPct)) / 100) * innerH,
            }
          : null
      )
      .filter((p): p is { x: number; y: number } => p !== null);

    const avgY =
      avgTokPerSec != null
        ? Math.max(padTop, Math.min(padTop + innerH, padTop + innerH - ((avgTokPerSec - floor) / span) * innerH))
        : null;

    const speedLine = buildSmoothPath(speedPts);
    const first = speedPts[0];
    const last = speedPts[speedPts.length - 1];
    const speedArea =
      speedPts.length >= 2
        ? `${speedLine} L ${last.x.toFixed(1)} ${(h - padBottom).toFixed(1)} L ${first.x.toFixed(1)} ${(h - padBottom).toFixed(1)} Z`
        : '';

    const cacheLine = cachePts.length >= 2 ? buildSmoothPath(cachePts) : '';
    const lastCache = cachePts[cachePts.length - 1] ?? null;

    return { w, h, speedLine, speedArea, last, cacheLine, lastCache, avgY };
  }, [samples, avgTokPerSec]);

  return (
    <div className="telemetry-spark-card">
      <div className="telemetry-spark-head">
        <span>近期吞吐与缓存</span>
        <span className="telemetry-spark-avg">
          近 {samples.length} 轮{avgTokPerSec ? ` · 均值 ≈${avgTokPerSec} tok/s` : ''}
        </span>
      </div>

      <svg
        className="telemetry-spark-svg"
        viewBox={`0 0 ${chart.w} ${chart.h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sigmaTelemetrySpeedGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-blue)" stopOpacity="0.2" />
            <stop offset="100%" stopColor="var(--accent-blue)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {chart.avgY != null && (
          <line
            x1="6"
            x2={chart.w - 6}
            y1={chart.avgY}
            y2={chart.avgY}
            className="telemetry-spark-avg-line"
          />
        )}

        {chart.speedArea && <path d={chart.speedArea} fill="url(#sigmaTelemetrySpeedGrad)" />}
        {chart.speedLine && <path d={chart.speedLine} className="telemetry-spark-speed-line" />}
        {chart.cacheLine && <path d={chart.cacheLine} className="telemetry-spark-cache-line" />}

        {chart.last && (
          <>
            <circle cx={chart.last.x} cy={chart.last.y} r="4.5" className="telemetry-spark-speed-halo" />
            <circle cx={chart.last.x} cy={chart.last.y} r="2.3" className="telemetry-spark-speed-dot" />
          </>
        )}
        {chart.lastCache && (
          <circle cx={chart.lastCache.x} cy={chart.lastCache.y} r="2.2" className="telemetry-spark-cache-dot" />
        )}
      </svg>

      <div className="telemetry-spark-legend">
        <span>
          <i className="telemetry-legend-bar is-speed" />
          速度 (tok/s)
        </span>
        {chart.cacheLine && (
          <span>
            <i className="telemetry-legend-bar is-cache" />
            缓存命中率 (%)
          </span>
        )}
      </div>

      <div className="telemetry-spark-foot">
        <span>
          首 Token {formatSeconds1(ttftMs)} · 回复 {formatSeconds1(replyMs)}
        </span>
        <span className={`telemetry-spark-pill${isStreaming ? ' is-live' : ''}`}>
          {isStreaming ? '流式中' : '流式'}
        </span>
      </div>
    </div>
  );
};

export const SessionTelemetryTrigger: React.FC<{
  metrics: SessionTelemetryMetrics;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
}> = ({ metrics, open, disabled, onToggle }) => {
  const hasSpeed = metrics.displayTokPerSec != null && metrics.displayTokPerSec > 0;
  const label = hasSpeed ? `≈${metrics.displayTokPerSec} tok/s` : null;

  return (
    <button
      type="button"
      className={`composer-telemetry-chip${hasSpeed ? ' has-speed' : ' is-icon-only'}${open ? ' open' : ''}`}
      data-composer-menu-anchor="telemetry"
      disabled={disabled}
      aria-expanded={open}
      aria-label="会话统计"
      onClick={onToggle}
      title={
        hasSpeed && label
          ? `会话吞吐 ${label} · 缓存命中 ${metrics.cacheHitPct}%（点击查看详情）`
          : `会话统计：${metrics.turns} 轮 · 缓存命中 ${metrics.cacheHitPct}%（点击查看详情）`
      }
    >
      <SpeedometerGaugeIcon size={15} />
      {label && <span className="composer-telemetry-chip-text">{label}</span>}
    </button>
  );
};

export const SessionTelemetryPopover: React.FC<{
  metrics: SessionTelemetryMetrics;
  isStreaming: boolean;
  align?: 'right' | 'center';
}> = ({ metrics, isStreaming, align = 'right' }) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const showPeakCombined =
    metrics.peakTokPerSec != null &&
    metrics.latestTokPerSec != null &&
    metrics.peakTokPerSec > metrics.latestTokPerSec;

  return (
    <div
      className={`popover-card session-telemetry-popover${align === 'center' ? ' is-centered' : ''}`}
      data-composer-menu-anchor="telemetry"
      role="dialog"
      aria-label="会话统计详情"
    >
      <div className="telemetry-pop-header">
        <span className="telemetry-pop-title">会话统计</span>
        {isStreaming && <span className="telemetry-pop-live">采样中</span>}
      </div>

      <div className="telemetry-pop-rows">
        <div className="telemetry-pop-row">
          <span className="telemetry-pop-label">轮次</span>
          <span className="telemetry-pop-value">
            {metrics.turns} 轮{metrics.toolCalls > 0 ? ` · ${metrics.toolCalls} 次工具` : ''}
          </span>
        </div>

        {metrics.modelName && (
          <div className="telemetry-pop-row">
            <span className="telemetry-pop-label">当前模型</span>
            <span className="telemetry-pop-value is-model" title={metrics.modelName}>
              {metrics.modelName}
            </span>
          </div>
        )}

        <div className="telemetry-pop-row">
          <span className="telemetry-pop-label">累计 Token</span>
          <span className="telemetry-pop-value">{formatCompactTok(metrics.totalTokens)}</span>
        </div>

        {metrics.costUsd > 0 && (
          <div className="telemetry-pop-row">
            <span className="telemetry-pop-label">参考费用</span>
            <span className="telemetry-pop-value">${metrics.costUsd.toFixed(4)}</span>
          </div>
        )}

        <div className="telemetry-pop-row">
          <span className="telemetry-pop-label">平均速度</span>
          <span className="telemetry-pop-value">{formatTokPerSec(metrics.avgTokPerSec)}</span>
        </div>

        {showPeakCombined ? (
          <div className="telemetry-pop-row">
            <span className="telemetry-pop-label">最近 / 峰值</span>
            <span className="telemetry-pop-value">
              ≈{metrics.latestTokPerSec} / {metrics.peakTokPerSec} tok/s
            </span>
          </div>
        ) : (
          <div className="telemetry-pop-row">
            <span className="telemetry-pop-label">最近速度</span>
            <span className="telemetry-pop-value">{formatTokPerSec(metrics.latestTokPerSec)}</span>
          </div>
        )}
      </div>

      {metrics.samples.length >= 2 && (
        <ThroughputSparkline
          samples={metrics.samples}
          avgTokPerSec={metrics.avgTokPerSec}
          ttftMs={metrics.ttftMs}
          replyMs={metrics.replyMs}
          isStreaming={isStreaming}
        />
      )}

      <div className="telemetry-pop-rows is-footer">
        <div className="telemetry-pop-row">
          <span className="telemetry-pop-label">缓存命中</span>
          <span className="telemetry-pop-value">{metrics.cacheHitPct}%</span>
        </div>
      </div>

      <div className="telemetry-pop-more-wrap">
        <button
          type="button"
          className="telemetry-pop-more-btn"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <span>更多统计</span>
          {moreOpen ? <ChevronDown size={13.5} aria-hidden="true" /> : <ChevronRight size={13.5} aria-hidden="true" />}
        </button>

        {moreOpen && (
          <div className="telemetry-pop-more-body">
            <div className="telemetry-pop-row">
              <span className="telemetry-pop-label">新输入</span>
              <span className="telemetry-pop-value">{formatCompactTok(metrics.inputRaw)}</span>
            </div>
            <div className="telemetry-pop-row">
              <span className="telemetry-pop-label">缓存读取</span>
              <span className="telemetry-pop-value">{formatCompactTok(metrics.cacheReadRaw)}</span>
            </div>
            <div className="telemetry-pop-row">
              <span className="telemetry-pop-label">输出</span>
              <span className="telemetry-pop-value">{formatCompactTok(metrics.outputRaw)}</span>
            </div>
            <div className="telemetry-pop-divider" />
            <div className="telemetry-pop-row">
              <span className="telemetry-pop-label">首 Token 延迟</span>
              <span className="telemetry-pop-value">{formatDurationHuman(metrics.ttftMs)}</span>
            </div>
            <div className="telemetry-pop-row">
              <span className="telemetry-pop-label">最近回复用时</span>
              <span className="telemetry-pop-value">{formatDurationHuman(metrics.replyMs)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const SessionTelemetryBar: React.FC<{
  metrics: SessionTelemetryMetrics;
  open: boolean;
  onToggle: () => void;
}> = ({ metrics, open, onToggle }) => {
  const ttftLabel = formatSeconds1(metrics.ttftMs);
  const replyLabel = formatSeconds1(metrics.replyMs);
  const streamTps = formatTokPerSec(metrics.latestTokPerSec);
  const avgTps = formatTokPerSec(metrics.avgTokPerSec);

  return (
    <div className="composer-telemetry-bar">
      <button
        type="button"
        className={`composer-telemetry-bar-btn${open ? ' open' : ''}`}
        data-composer-menu-anchor="telemetry"
        aria-expanded={open}
        onClick={onToggle}
        title="点击展开完整会话统计详情"
      >
        <div className="composer-telemetry-items">
          <span>{metrics.turns} 轮</span>
          <span
            className="composer-telemetry-timing"
            data-empty={[ttftLabel, replyLabel, streamTps, avgTps].every((value) => value === '—')}
          >
            <span>首 token {ttftLabel} · 回复 {replyLabel}</span>
            <span>流式 {streamTps} · 均速 {avgTps}</span>
          </span>
          <span>缓存命中 {metrics.cacheHitPct}%</span>
          <span className="composer-telemetry-tokens">
            <span>输入 {formatCompactTok(metrics.totalInput)} tok</span>
            <span>输出 {formatCompactTok(metrics.outputRaw)} tok</span>
          </span>
        </div>
      </button>
    </div>
  );
};
