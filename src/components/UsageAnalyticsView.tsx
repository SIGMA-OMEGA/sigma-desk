import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  RefreshCw,
  Cpu,
  Folder,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Sparkles,
  ExternalLink,
  Pencil,
  Check,
  X,
  Image as ImageIcon,
  Layers,
  GripVertical,
} from 'lucide-react';
import { CliProviderIcon } from './CliProviderIcons';
import { convertBucketCost, formatMoney, resolveUsageDisplay } from '../usage-display';
import { isImagePriceOverride, isModelPriceOverride } from '../../electron/usage-rate-rules';
import type {
  AppSettings,
  CliQuotaItem,
  ImageModelPriceRate,
  ManagedSkill,
  ModelPriceRate,
  ModelUsageRow,
  PricingCurrency,
  ProjectItem,
  ThreadItem,
  UsageAnalyticsReport,
  UsageTimeRange,
} from '../types/pi';

interface UsageAnalyticsViewProps {
  projects: ProjectItem[];
  threads: ThreadItem[];
  skills: ManagedSkill[];
  settings: AppSettings;
  onSaveSettings: (patch: Partial<AppSettings>, message?: string) => Promise<void>;
  onOpenSkills: () => void;
}

const RANGE_OPTIONS: Array<{ id: UsageTimeRange; label: string }> = [
  { id: 'all', label: '全部时间' },
  { id: '30d', label: '近 30 天' },
  { id: '7d', label: '近 7 天' },
  { id: 'today', label: '今天' },
];

function formatCompactTokens(n: number): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function UsageMetric({ label, value, children }: {
  label: string;
  value: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="usage-metric">
      <div className="usage-metric-label">{label}</div>
      <div className="usage-metric-value">{value}</div>
      <dl className="usage-metric-details">{children}</dl>
    </div>
  );
}

function UsageMetricDetail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="usage-metric-detail">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function guessDefaultCurrency(provider: string, model: string): PricingCurrency {
  const combined = `${provider} ${model}`.toLowerCase();
  if (
    /(qwen|deepseek|glm|zhipu|kimi|moonshot|minimax|doubao|volc|bailian|dashscope|siliconflow|阿里云|百炼|智谱|通义|深度求索)/i.test(
      combined
    )
  ) {
    return 'CNY';
  }
  return 'USD';
}

function formatRelativeTime(ts: number): string {
  if (!ts) return '暂无活动';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

const MODEL_ACCENT_COLORS = [
  { fill: '#2563eb', softBg: '#eff6ff', text: '#2563eb' },
  { fill: '#6366f1', softBg: '#eef2ff', text: '#4f46e5' },
  { fill: '#0ea5e9', softBg: '#f0f9ff', text: '#0284c7' },
  { fill: '#10b981', softBg: '#ecfdf5', text: '#059669' },
  { fill: '#f59e0b', softBg: '#fffbeb', text: '#d97706' },
];

function formatResetCountdown(resetsAt?: number): string {
  if (!resetsAt || !Number.isFinite(resetsAt)) return '';
  const diffMs = resetsAt - Date.now();
  if (diffMs <= 0) return '即将重置';
  const totalMin = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) {
    return `${days} 天 ${hours} 小时后重置`;
  }
  if (hours > 0) {
    return `${hours} 小时 ${mins} 分钟后重置`;
  }
  return `${mins} 分钟后重置`;
}

// Module-level stale-while-revalidate cache so re-opening Usage Analytics renders instantaneously
const cachedReportsByRange: Partial<Record<UsageTimeRange, UsageAnalyticsReport>> = {};
let cachedCliQuotasList: CliQuotaItem[] | null = null;

const QUOTA_ORDER_STORAGE_KEY = 'pi_desk_usage_quota_order_v1';

function loadSavedQuotaOrder(): string[] {
  try {
    const raw = window.localStorage.getItem(QUOTA_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveQuotaOrder(order: string[]): void {
  try {
    window.localStorage.setItem(QUOTA_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch {
    // ignore storage failures
  }
}

function applyQuotaOrder(items: CliQuotaItem[], savedOrder: string[]): CliQuotaItem[] {
  if (savedOrder.length === 0 || items.length <= 1) return items;
  const byId = new Map(items.map((item) => [item.engineId, item]));
  const result: CliQuotaItem[] = [];
  const seen = new Set<string>();
  for (const id of savedOrder) {
    const match = byId.get(id);
    if (match && !seen.has(id)) {
      result.push(match);
      seen.add(id);
    }
  }
  for (const item of items) {
    if (!seen.has(item.engineId)) {
      result.push(item);
    }
  }
  return result;
}

interface QuotaDragState {
  engineId: string;
  currentClientX: number;
  currentClientY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

interface RefreshFeedback {
  tone: 'success' | 'warning' | 'error';
  text: string;
  detail?: string;
}

export const UsageAnalyticsView: React.FC<UsageAnalyticsViewProps> = ({
  projects,
  threads,
  skills,
  settings,
  onSaveSettings,
  onOpenSkills,
}) => {
  const [range, setRange] = useState<UsageTimeRange>('all');
  const activeRange = useRef(range);
  activeRange.current = range;
  const reportRequest = useRef(0);
  const quotasRequest = useRef(0);
  const hasFetchedQuotasOnMount = useRef(false);
  const [report, setReport] = useState<UsageAnalyticsReport | null>(
    () => cachedReportsByRange.all ?? null
  );
  const [cliQuotas, setCliQuotas] = useState<CliQuotaItem[]>(() => cachedCliQuotasList ?? []);
  const [quotaOrder, setQuotaOrder] = useState<string[]>(() => loadSavedQuotaOrder());
  const [quotaDrag, setQuotaDrag] = useState<QuotaDragState | null>(null);
  const quotaCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const quotaHoldTimerRef = useRef<number | null>(null);
  const quotaPendingPressRef = useRef<{
    engineId: string;
    startX: number;
    startY: number;
    rect: DOMRect;
  } | null>(null);
  const quotaDragRef = useRef<QuotaDragState | null>(null);
  const orderedQuotaIdsRef = useRef<string[]>([]);
  const lastQuotaSwapRef = useRef<{ targetId: string; at: number } | null>(null);
  const [loading, setLoading] = useState(() => !cachedReportsByRange.all);
  const [refreshing, setRefreshing] = useState(false);
  const [quotasRefreshing, setQuotasRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback | null>(null);
  const [, setNowTick] = useState(() => Date.now());
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [expandedModels, setExpandedModels] = useState<Record<string, boolean>>({});
  const [updatingPrices, setUpdatingPrices] = useState(false);
  const [priceUpdateStatus, setPriceUpdateStatus] = useState<{ text: string; error?: boolean }>();

  // Inline custom pricing editor state (chat models)
  const [editingPriceKey, setEditingPriceKey] = useState<string | null>(null);
  const [priceCurrency, setPriceCurrency] = useState<PricingCurrency>('CNY');
  const [priceInput, setPriceInput] = useState('');
  const [priceOutput, setPriceOutput] = useState('');
  const [priceCacheRead, setPriceCacheRead] = useState('');
  const [priceCacheWrite, setPriceCacheWrite] = useState('');

  // Inline custom pricing editor state (image models)
  const [editingImagePriceKey, setEditingImagePriceKey] = useState<string | null>(null);
  const [imgPriceCurrency, setImgPriceCurrency] = useState<PricingCurrency>('CNY');
  const [imgPricePerOutput, setImgPricePerOutput] = useState('');
  const [imgPricePerInput, setImgPricePerInput] = useState('');

  // Inline exchange rate editor state
  const [editingRate, setEditingRate] = useState(false);
  const [rateDraft, setRateDraft] = useState('');

  const orderedCliQuotas = useMemo(
    () => applyQuotaOrder(cliQuotas, quotaOrder),
    [cliQuotas, quotaOrder]
  );
  orderedQuotaIdsRef.current = orderedCliQuotas.map((item) => item.engineId);

  const finishQuotaDrag = () => {
    if (quotaHoldTimerRef.current !== null) {
      window.clearTimeout(quotaHoldTimerRef.current);
      quotaHoldTimerRef.current = null;
    }
    quotaPendingPressRef.current = null;
    lastQuotaSwapRef.current = null;
    if (quotaDragRef.current) {
      quotaDragRef.current = null;
      setQuotaDrag(null);
      document.body.classList.remove('is-dragging-quota-card');
    }
  };

  const activateQuotaDrag = (engineId: string, clientX: number, clientY: number, rect: DOMRect) => {
    quotaPendingPressRef.current = null;
    if (quotaHoldTimerRef.current !== null) {
      window.clearTimeout(quotaHoldTimerRef.current);
      quotaHoldTimerRef.current = null;
    }
    window.getSelection()?.removeAllRanges();
    const nextDrag: QuotaDragState = {
      engineId,
      currentClientX: clientX,
      currentClientY: clientY,
      offsetX: clientX - rect.left,
      offsetY: clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
    quotaDragRef.current = nextDrag;
    setQuotaDrag(nextDrag);
    document.body.classList.add('is-dragging-quota-card');
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const pending = quotaPendingPressRef.current;
      if (pending && !quotaDragRef.current) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist > 8) {
          if (quotaHoldTimerRef.current !== null) {
            window.clearTimeout(quotaHoldTimerRef.current);
            quotaHoldTimerRef.current = null;
          }
          quotaPendingPressRef.current = null;
        }
        return;
      }

      const active = quotaDragRef.current;
      if (!active) return;

      const updated: QuotaDragState = {
        ...active,
        currentClientX: e.clientX,
        currentClientY: e.clientY,
      };
      quotaDragRef.current = updated;
      setQuotaDrag(updated);

      const now = Date.now();
      for (const [candidateId, el] of quotaCardRefs.current.entries()) {
        if (candidateId === active.engineId) continue;
        const rect = el.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const lastSwap = lastQuotaSwapRef.current;
          if (lastSwap && lastSwap.targetId === candidateId && now - lastSwap.at < 200) {
            break;
          }
          const ids = [...orderedQuotaIdsRef.current];
          const fromIdx = ids.indexOf(active.engineId);
          const toIdx = ids.indexOf(candidateId);
          if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
            ids.splice(fromIdx, 1);
            ids.splice(toIdx, 0, active.engineId);
            orderedQuotaIdsRef.current = ids;
            lastQuotaSwapRef.current = { targetId: candidateId, at: now };
            setQuotaOrder(ids);
            saveQuotaOrder(ids);
          }
          break;
        }
      }
    };

    const onPointerUpOrCancel = () => {
      finishQuotaDrag();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (quotaDragRef.current || quotaPendingPressRef.current)) {
        finishQuotaDrag();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUpOrCancel);
    window.addEventListener('pointercancel', onPointerUpOrCancel);
    window.addEventListener('blur', onPointerUpOrCancel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      window.removeEventListener('blur', onPointerUpOrCancel);
      window.removeEventListener('keydown', onKeyDown);
      finishQuotaDrag();
    };
  }, []);

  const handleQuotaCardPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    engineId: string
  ) => {
    if (e.button !== 0 || orderedCliQuotas.length <= 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select')) return;

    const cardEl = quotaCardRefs.current.get(engineId);
    if (!cardEl) return;
    const rect = cardEl.getBoundingClientRect();

    if (target?.closest('.usage-quota-drag-handle')) {
      e.preventDefault();
      activateQuotaDrag(engineId, e.clientX, e.clientY, rect);
      return;
    }

    quotaPendingPressRef.current = {
      engineId,
      startX: e.clientX,
      startY: e.clientY,
      rect,
    };
    if (quotaHoldTimerRef.current !== null) {
      window.clearTimeout(quotaHoldTimerRef.current);
    }
    quotaHoldTimerRef.current = window.setTimeout(() => {
      const pending = quotaPendingPressRef.current;
      if (!pending || pending.engineId !== engineId) return;
      const latestRect = quotaCardRefs.current.get(engineId)?.getBoundingClientRect() ?? pending.rect;
      activateQuotaDrag(engineId, pending.startX, pending.startY, latestRect);
    }, 160);
  };

  const renderQuotaCardContent = (item: CliQuotaItem, showGrip: boolean) => (
    <>
      <div className="usage-quota-head">
        <div className="usage-quota-brand">
          <CliProviderIcon presetId={item.presetId} size={16} />
          <strong>{item.displayName}</strong>
          {item.planLabel && <span className="usage-quota-pill">{item.planLabel}</span>}
        </div>
        <div className="usage-quota-head-right">
          <span className="usage-quota-source">
            {quotasRefreshing && (item.presetId === 'codex' || item.engineId === 'codex')
              ? '查询实时配额中…'
              : item.status === 'available'
                ? `${item.sourceLabel || '实时配额'}${item.updatedAt ? ` · ${formatRelativeTime(item.updatedAt)}` : ''}`
                : item.status === 'waiting'
                  ? '待同步'
                  : '仅本地统计'}
          </span>
          {showGrip && (
            <span className="usage-quota-drag-handle" aria-hidden="true" title="长按卡片或拖动此处调整顺序">
              <GripVertical size={13} />
            </span>
          )}
        </div>
      </div>

      {item.status === 'available' && item.windows.length > 0 ? (
        <div className="usage-quota-windows">
          {item.windows.map((win) => {
            const barColor =
              win.remainingPercent > 40
                ? '#2563eb'
                : win.remainingPercent > 15
                  ? '#d97706'
                  : '#dc2626';
            const resetText = formatResetCountdown(win.resetsAt);
            return (
              <div key={win.id} className="usage-quota-win-row">
                <div className="usage-quota-win-meta">
                  <span>{win.label}</span>
                  <span className="usage-quota-win-pct" style={{ color: barColor }}>
                    剩余 {win.remainingPercent}%
                  </span>
                </div>
                <div className="usage-quota-bar-track">
                  <div
                    className="usage-quota-bar-fill"
                    style={{ width: `${win.remainingPercent}%`, background: barColor }}
                  />
                </div>
                {resetText && <div className="usage-quota-reset">{resetText}</div>}
              </div>
            );
          })}
          {item.creditsLabel && (
            <div className="usage-quota-credits">{item.creditsLabel}</div>
          )}
          {item.syncError && (
            <div className="usage-quota-sync-warn">
              <span>实时同步失败，当前展示{item.sourceLabel || '缓存'}</span>
              <button
                type="button"
                className="usage-quota-retry-link"
                disabled={refreshing}
                onClick={() => void handleManualRefresh()}
              >
                重试
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="usage-quota-note">{item.note}</div>
      )}
    </>
  );

  const draggingQuotaItem = quotaDrag
    ? orderedCliQuotas.find((item) => item.engineId === quotaDrag.engineId) ?? null
    : null;

  const { displayCurrency, usdToCnyRate } = resolveUsageDisplay(settings);

  const fetchQuotas = async (forceRefresh = false): Promise<CliQuotaItem[] | null> => {
    const reqId = ++quotasRequest.current;
    setQuotasRefreshing(true);
    try {
      const quotas = await window.piDesktop?.getCliQuotas(forceRefresh);
      if (reqId !== quotasRequest.current) return null;
      if (Array.isArray(quotas)) {
        cachedCliQuotasList = quotas;
        setCliQuotas(quotas);
        return quotas;
      }
      return null;
    } finally {
      if (reqId === quotasRequest.current) setQuotasRefreshing(false);
    }
  };

  const loadReport = async (
    targetRange: UsageTimeRange = range,
    options?: { forceRefresh?: boolean; includeQuotas?: boolean }
  ) => {
    const request = ++reportRequest.current;
    const cached = cachedReportsByRange[targetRange];
    if (cached) {
      setReport(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    if (options?.includeQuotas) {
      void fetchQuotas(Boolean(options.forceRefresh)).catch(() => {});
    }
    try {
      const res = await window.piDesktop?.getUsageAnalytics(
        targetRange,
        Boolean(options?.forceRefresh)
      );
      if (request !== reportRequest.current) return;
      if (res) {
        cachedReportsByRange[targetRange] = res;
        setReport(res);
      }
    } finally {
      if (request === reportRequest.current) setLoading(false);
    }
  };

  const handleManualRefresh = async () => {
    if (refreshing) return;
    const targetRange = activeRange.current;
    const startedAt = Date.now();
    setRefreshing(true);
    setRefreshFeedback(null);

    const reportReq = ++reportRequest.current;
    const [reportRes, quotasRes] = await Promise.allSettled([
      window.piDesktop?.getUsageAnalytics(targetRange, true),
      fetchQuotas(true),
    ]);

    const elapsed = Date.now() - startedAt;
    if (elapsed < 420) {
      await new Promise((resolve) => setTimeout(resolve, 420 - elapsed));
    }

    let reportOk = false;
    if (reportRes.status === 'fulfilled' && reportRes.value) {
      if (reportReq === reportRequest.current) {
        cachedReportsByRange[targetRange] = reportRes.value;
        setReport(reportRes.value);
      }
      reportOk = true;
    }

    const quotas = quotasRes.status === 'fulfilled' ? quotasRes.value : null;
    const timeStr = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const codexQuota = quotas?.find(
      (q) => q.presetId === 'codex' || q.engineId === 'codex'
    );

    if (reportRes.status === 'rejected' && quotasRes.status === 'rejected') {
      setRefreshFeedback({
        tone: 'error',
        text: '刷新失败',
        detail: '未能读取统计数据与 CLI 配额',
      });
    } else if (codexQuota?.syncError) {
      setRefreshFeedback({
        tone: 'warning',
        text: '部分同步',
        detail: `${reportOk ? '已更新本地统计；' : ''}Codex 实时配额未更新（${codexQuota.syncError}）`,
      });
    } else if (codexQuota?.status === 'available' && codexQuota.sourceLabel === '实时 RPC 查询') {
      setRefreshFeedback({
        tone: 'success',
        text: '已更新',
        detail: `已更新本地统计与 Codex 实时配额（${timeStr}）`,
      });
    } else if (reportOk) {
      setRefreshFeedback({
        tone: 'success',
        text: '已更新',
        detail: `已刷新本地统计与配额（${timeStr}）`,
      });
    } else {
      setRefreshFeedback({
        tone: 'warning',
        text: '部分完成',
        detail: `刷新部分完成（${timeStr}）`,
      });
    }

    setNowTick(Date.now());
    setLoading(false);
    setRefreshing(false);
  };

  // A settled turn updates the thread snapshot. Refresh the local report even
  // if this page stayed open, without probing provider quotas again.
  const latestThreadActivity = threads.reduce((latest, thread) => Math.max(latest, thread.updatedAt), 0);
  useEffect(() => {
    const shouldFetchQuotas = !hasFetchedQuotasOnMount.current;
    hasFetchedQuotasOnMount.current = true;
    void loadReport(range, { includeQuotas: shouldFetchQuotas }).catch(() => {});
  }, [range, latestThreadActivity]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!refreshFeedback) return;
    const duration = refreshFeedback.tone === 'success' ? 1800 : 3600;
    const timer = window.setTimeout(() => setRefreshFeedback(null), duration);
    return () => window.clearTimeout(timer);
  }, [refreshFeedback]);

  const updatePrices = async () => {
    setUpdatingPrices(true);
    setPriceUpdateStatus(undefined);
    try {
      const result = await window.piDesktop.updateOfficialPricing(range);
      setPriceUpdateStatus({
        text:
          `已更新 ${result.updated} 个模型的官网单价` +
          (result.imageUpdated ? `（含 ${result.imageUpdated} 个图片模型）` : '') +
          (result.skipped ? `，${result.skipped} 个未更新` : ''),
      });
      await loadReport(activeRange.current);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setPriceUpdateStatus({ text: message.replace(/^.*?: Error: /, ''), error: true });
    } finally {
      setUpdatingPrices(false);
    }
  };

  const toggleProject = (projectId: string) => {
    setExpandedProjects((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  const openPriceEditor = (m: ModelUsageRow) => {
    const existing = [settings.modelPricing?.[m.key], settings.modelPricing?.[m.model]]
      .find(isModelPriceOverride) ?? m.pricingRate;
    setEditingPriceKey(m.key);
    setPriceCurrency(
      existing?.currency ??
        (m.hasPricing ? m.currency : guessDefaultCurrency(m.provider, m.model))
    );
    setPriceInput(existing ? String(existing.input ?? '') : '');
    setPriceOutput(existing ? String(existing.output ?? '') : '');
    setPriceCacheRead(existing ? String(existing.cacheRead ?? '') : '');
    setPriceCacheWrite(existing ? String(existing.cacheWrite ?? '') : '');
  };

  const changePriceCurrency = (nextCurrency: PricingCurrency) => {
    if (nextCurrency === priceCurrency) return;
    const factor = nextCurrency === 'CNY' ? usdToCnyRate : 1 / usdToCnyRate;
    const convert = (value: string) => value.trim() && Number.isFinite(Number(value))
      ? String(Number((Number(value) * factor).toPrecision(12)))
      : value;
    setPriceInput(convert);
    setPriceOutput(convert);
    setPriceCacheRead(convert);
    setPriceCacheWrite(convert);
    setPriceCurrency(nextCurrency);
  };

  const canApplyPrice = [priceInput, priceOutput, priceCacheRead, priceCacheWrite].some((value) => value.trim() !== '') &&
    [priceInput, priceOutput, priceCacheRead, priceCacheWrite].every((value) => Number.isFinite(Number(value)) && Number(value) >= 0);

  const saveModelPrice = async (modelKey: string) => {
    if (!canApplyPrice) return;
    const rate: ModelPriceRate = {
      input: Math.max(0, Number(priceInput) || 0),
      output: Math.max(0, Number(priceOutput) || 0),
      cacheRead: Math.max(0, Number(priceCacheRead) || 0),
      cacheWrite: Math.max(0, Number(priceCacheWrite) || 0),
      currency: priceCurrency,
    };
    if (!isModelPriceOverride(rate)) rate.explicitZero = true;
    const nextMap = { ...(settings.modelPricing ?? {}), [modelKey]: rate };
    await onSaveSettings(
      { modelPricing: nextMap },
      `已更新 ${modelKey} 单价（${priceCurrency === 'CNY' ? '人民币' : '美元'}）`
    );
    setEditingPriceKey(null);
    await loadReport(range);
  };

  const openImagePriceEditor = (row: UsageAnalyticsReport['byImageModel'][number]) => {
    const existing = [
      settings.imageModelPricing?.[row.key],
      settings.imageModelPricing?.[row.model.toLowerCase()],
    ].find(isImagePriceOverride) ?? row.pricingRate;
    setEditingPriceKey(null);
    setEditingImagePriceKey(row.key);
    setImgPriceCurrency(existing?.currency ?? guessDefaultCurrency(row.provider, row.model));
    setImgPricePerOutput(
      existing
        ? String(existing.perImage ?? '')
        : row.officialPrice?.perImage !== undefined
          ? String(row.officialPrice.perImage)
          : ''
    );
    setImgPricePerInput(
      existing?.inputImage !== undefined
        ? String(existing.inputImage)
        : row.officialPrice?.inputImage !== undefined
          ? String(row.officialPrice.inputImage)
          : ''
    );
  };

  const canApplyImgPrice =
    imgPricePerOutput.trim() !== '' &&
    Number.isFinite(Number(imgPricePerOutput)) &&
    Number(imgPricePerOutput) >= 0 &&
    (imgPricePerInput.trim() === '' ||
      (Number.isFinite(Number(imgPricePerInput)) && Number(imgPricePerInput) >= 0));

  const saveImageModelPrice = async (imageKey: string) => {
    if (!canApplyImgPrice) return;
    const perImage = Math.max(0, Number(imgPricePerOutput) || 0);
    const inputImage =
      imgPricePerInput.trim() !== '' ? Math.max(0, Number(imgPricePerInput) || 0) : undefined;
    const rate: ImageModelPriceRate = {
      perImage,
      ...(inputImage !== undefined ? { inputImage } : {}),
      currency: imgPriceCurrency,
      ...(perImage === 0 && !inputImage ? { explicitZero: true } : {}),
    };
    const nextMap = { ...(settings.imageModelPricing ?? {}), [imageKey]: rate };
    await onSaveSettings(
      { imageModelPricing: nextMap },
      `已更新图片模型 ${imageKey} 单价（${imgPriceCurrency === 'CNY' ? '人民币' : '美元'}/张）`
    );
    setEditingImagePriceKey(null);
    await loadReport(range);
  };

  const handleSaveExchangeRate = async () => {
    const parsed = Number(rateDraft);
    setEditingRate(false);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed === usdToCnyRate) return;
    await onSaveSettings({ usdToCnyRate: Number(parsed.toFixed(4)) });
    await loadReport(range);
  };

  const totals = report?.totals;
  const imageRows = report?.byImageModel ?? [];
  const imageCosts = imageRows.reduce(
    (sum, row) => ({
      usd: sum.usd + row.costUsd,
      cny: sum.cny + row.costCny,
      count: sum.count + row.outputImages,
    }),
    { usd: 0, cny: 0, count: 0 }
  );

  // Group BOTH chat models AND image models by configured Provider category so each provider folds
  // and sums its chat + image costs together cleanly.
  type ProviderUsageGroup = {
    key: string;
    provider: string;
    chatRows: ModelUsageRow[];
    imageRows: UsageAnalyticsReport['byImageModel'];
    tokens: number;
    images: number;
    costUsd: number;
    costCny: number;
    hasAnyPricing: boolean;
    hasUnpriced: boolean;
    allSubscription: boolean;
  };
  const providerGroupMap = new Map<string, ProviderUsageGroup>();
  const ensureProviderGroup = (providerName: string): ProviderUsageGroup => {
    const k = providerName.trim().toLowerCase() || 'unknown';
    let grp = providerGroupMap.get(k);
    if (!grp) {
      grp = {
        key: k,
        provider: providerName,
        chatRows: [],
        imageRows: [],
        tokens: 0,
        images: 0,
        costUsd: 0,
        costCny: 0,
        hasAnyPricing: false,
        hasUnpriced: false,
        allSubscription: true,
      };
      providerGroupMap.set(k, grp);
    }
    return grp;
  };
  for (const row of report?.byModel ?? []) {
    const grp = ensureProviderGroup(row.provider);
    grp.chatRows.push(row);
    grp.tokens += row.totalTokens;
    grp.costUsd += row.costUsd;
    grp.costCny += row.costCny;
    if (row.hasPricing) grp.hasAnyPricing = true;
    if (!row.hasPricing && !row.isSubscription) grp.hasUnpriced = true;
    if (row.hasPricing && row.unpricedTokens > 0) grp.hasUnpriced = true;
    if (!row.isSubscription) grp.allSubscription = false;
  }
  for (const imgRow of imageRows) {
    const grp = ensureProviderGroup(imgRow.provider);
    grp.imageRows.push(imgRow);
    grp.images += imgRow.outputImages;
    grp.costUsd += imgRow.costUsd;
    grp.costCny += imgRow.costCny;
    grp.allSubscription = false;
    if (imgRow.costUsd > 0 || imgRow.costCny > 0 || imgRow.unpricedImages === 0) {
      grp.hasAnyPricing = true;
    }
    if (imgRow.unpricedImages > 0) grp.hasUnpriced = true;
  }
  const providerGroups = [...providerGroupMap.values()].sort((a, b) => {
    const costA = convertBucketCost(a.costUsd, a.costCny, displayCurrency, usdToCnyRate);
    const costB = convertBucketCost(b.costUsd, b.costCny, displayCurrency, usdToCnyRate);
    return b.tokens - a.tokens || costB - costA || b.images - a.images;
  });
  const totalModelItemsCount = (report?.byModel.length ?? 0) + imageRows.length;
  const maxModelTokens = Math.max(1, ...(report?.byModel.map((m) => m.totalTokens) ?? [1]));
  const maxProjectTokens = Math.max(1, ...(report?.byProject.map((p) => p.totalTokens) ?? [1]));
  const totalCostUsd = (totals?.costUsd ?? 0) + imageCosts.usd;
  const totalCostCny = (totals?.costCny ?? 0) + imageCosts.cny;
  const cacheTokens = (totals?.cacheRead ?? 0) + (totals?.cacheWrite ?? 0);
  const attributedTokens = providerGroups.reduce((sum, group) => sum + group.tokens, 0);
  const hasUnattributedTokens = (totals?.totalTokens ?? 0) > attributedTokens;

  return (
    <>
      <div className="usage-header-row">
        <div>
          <h1 className="codex-settings-h1">使用情况和统计</h1>
          <p className="codex-settings-sub" style={{ marginBottom: 0 }}>
            展示已接入 CLI 剩余配额窗口，并按模型与项目聚合本地会话的 Token 消耗与预估费用
          </p>
        </div>

        <div className="usage-toolbar">
          <div className="usage-range-pills" title="汇总展示币种">
            {(['CNY', 'USD'] as const).map((cur) => (
              <button
                key={cur}
                type="button"
                className={`usage-range-btn usage-cur-btn ${displayCurrency === cur ? 'active' : ''}`}
                onClick={() => onSaveSettings({ usageDisplayCurrency: cur })}
              >
                {cur === 'CNY' ? '¥' : '$'}
              </button>
            ))}
          </div>
          <div className="usage-range-pills">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`usage-range-btn ${range === opt.id ? 'active' : ''}`}
                onClick={() => setRange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`usage-refresh-btn ${
              refreshing
                ? 'is-refreshing'
                : refreshFeedback
                  ? `tone-${refreshFeedback.tone}`
                  : ''
            }`}
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            aria-busy={refreshing}
            title={
              refreshFeedback?.detail ||
              '重新统计本地会话并实时查询 CLI 剩余配额'
            }
          >
            {refreshing ? (
              <RefreshCw size={13} className="spin" />
            ) : refreshFeedback?.tone === 'success' ? (
              <Check size={13} strokeWidth={2.2} className="usage-refresh-check" />
            ) : (
              <RefreshCw size={13} />
            )}
            <span>
              {refreshing
                ? '刷新中…'
                : refreshFeedback
                  ? refreshFeedback.text
                  : '刷新'}
            </span>
          </button>
        </div>
      </div>

      {/* CLI Remaining Quota & Rate-Limit Panel */}
      {orderedCliQuotas.length > 0 && (
        <div className="codex-settings-section" style={{ marginTop: 18 }}>
          <div
            className="codex-settings-section-title usage-section-title-flat"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
          >
            <span>CLI 剩余额度与配额窗口</span>
            {quotasRefreshing && (
              <span className="usage-quota-syncing-hint">
                <RefreshCw size={11.5} className="spin" />
                <span>同步实时配额中…</span>
              </span>
            )}
          </div>
          <div className={`usage-quota-grid ${quotaDrag ? 'is-reordering' : ''}`}>
            {orderedCliQuotas.map((item) => {
              const isPlaceholder = quotaDrag?.engineId === item.engineId;
              return (
                <div
                  key={item.engineId}
                  ref={(el) => {
                    if (el) quotaCardRefs.current.set(item.engineId, el);
                    else quotaCardRefs.current.delete(item.engineId);
                  }}
                  className={`usage-quota-card ${
                    orderedCliQuotas.length > 1 ? 'is-sortable' : ''
                  } ${isPlaceholder ? 'is-drag-placeholder' : ''}`}
                  onPointerDown={(e) => handleQuotaCardPointerDown(e, item.engineId)}
                >
                  <div className="usage-quota-card-inner">
                    {renderQuotaCardContent(item, orderedCliQuotas.length > 1)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <section className="codex-settings-section usage-overview" aria-labelledby="usage-overview-title">
        <h2
          id="usage-overview-title"
          className="codex-settings-section-title usage-section-title-flat"
          style={{ margin: 0 }}
        >
          用量总览
        </h2>
        <div className="usage-overview-grid">
          <UsageMetric label="总 Token 用量" value={formatCompactTokens(totals?.totalTokens ?? 0)}>
            <UsageMetricDetail label="输入">{formatCompactTokens(totals?.input ?? 0)}</UsageMetricDetail>
            <UsageMetricDetail label="输出">{formatCompactTokens(totals?.output ?? 0)}</UsageMetricDetail>
            <UsageMetricDetail label="缓存读写">{formatCompactTokens(cacheTokens)}</UsageMetricDetail>
          </UsageMetric>

          <UsageMetric
            label="预估总费用"
            value={formatMoney(convertBucketCost(totalCostUsd, totalCostCny, displayCurrency, usdToCnyRate), displayCurrency)}
          >
            {totalCostCny > 0 && <UsageMetricDetail label="人民币原额">{formatMoney(totalCostCny, 'CNY')}</UsageMetricDetail>}
            {totalCostUsd > 0 && <UsageMetricDetail label="美元原额">{formatMoney(totalCostUsd, 'USD')}</UsageMetricDetail>}
            <UsageMetricDetail label="参考汇率">
              {editingRate ? (
                <input
                  autoFocus
                  aria-label="美元兑人民币参考汇率"
                  type="number"
                  step="0.01"
                  min="0.1"
                  className="usage-rate-input"
                  value={rateDraft}
                  onChange={(e) => setRateDraft(e.target.value)}
                  onBlur={handleSaveExchangeRate}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setEditingRate(false);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="usage-rate-trigger"
                  onClick={() => {
                    setRateDraft(String(usdToCnyRate));
                    setEditingRate(true);
                  }}
                  title="修改参考汇率（USD → CNY）"
                  aria-label={`修改美元兑人民币参考汇率，当前为 ${usdToCnyRate}`}
                >
                  {usdToCnyRate}
                  <Pencil size={11} aria-hidden="true" />
                </button>
              )}
            </UsageMetricDetail>
          </UsageMetric>

          <UsageMetric label="模型回复" value={(totals?.turns ?? 0).toLocaleString()}>
            <UsageMetricDetail label="活跃会话">
              {(totals?.activeThreadCount ?? 0).toLocaleString()} / {threads.length.toLocaleString()}
            </UsageMetricDetail>
            <UsageMetricDetail label="工具调用">{(totals?.toolCalls ?? 0).toLocaleString()}</UsageMetricDetail>
          </UsageMetric>

          <UsageMetric label="模型数量" value={(totals?.modelCount ?? 0).toLocaleString()}>
            <UsageMetricDetail label="活跃项目">
              {(totals?.activeProjectCount ?? 0).toLocaleString()} / {projects.length.toLocaleString()}
            </UsageMetricDetail>
          </UsageMetric>
        </div>
      </section>

      {/* Section 1: Per-Provider Category Breakdown (Chat Tokens + Image Generation Unified) */}
      <div className="codex-settings-section">
        <div
          className="codex-settings-section-title usage-section-title-flat"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span title={hasUnattributedTokens ? '这里只展示可归属到模型的用量，未归属的记录仍计入总览。' : undefined}>
            按提供商与模型统计
          </span>
          <div className="usage-pricing-actions">
            <span>
              共 {providerGroups.length} 个分类 · {totalModelItemsCount} 个模型
              {imageCosts.count > 0 ? ` · ${imageCosts.count} 张图` : ''}
            </span>
            <button
              type="button"
              className="btn"
              disabled={updatingPrices || loading || refreshing || totalModelItemsCount === 0}
              onClick={() => void updatePrices()}
              title="使用设置中的默认 CLI 查询对话模型（含分段阶梯价）与图片模型的官网单价"
            >
              <RefreshCw size={13} className={updatingPrices ? 'spin' : undefined} />
              {updatingPrices ? '查询官网单价中…' : '更新官网单价'}
            </button>
          </div>
        </div>
        {priceUpdateStatus && (
          <div className="usage-pricing-status" role={priceUpdateStatus.error ? 'alert' : 'status'}>
            {priceUpdateStatus.text}
          </div>
        )}

        {!report || providerGroups.length === 0 ? (
          <div className="usage-empty-hint">
            当前时间范围内暂无带 Token 或图片用量的模型记录。
          </div>
        ) : (
          <>
            {/* Sleek overall proportion strip by provider category */}
            {providerGroups.length > 1 && (totals?.totalTokens ?? 0) > 0 && (
              <div className="usage-share-strip" aria-label="提供商分类用量占比分布">
                {providerGroups.map((g, idx) => {
                  const pct = (g.tokens / (totals?.totalTokens || 1)) * 100;
                  if (pct <= 0) return null;
                  const palette = MODEL_ACCENT_COLORS[idx % MODEL_ACCENT_COLORS.length];
                  return (
                    <div
                      key={g.key}
                      className="usage-share-segment"
                      style={{ width: `${Math.max(2, pct)}%`, background: palette.fill }}
                      title={`${g.provider} · ${Math.round(pct)}% · ${formatCompactTokens(g.tokens)} tokens`}
                    />
                  );
                })}
              </div>
            )}

            <div className="usage-project-cards">
              {providerGroups.map((group, idx) => {
                const itemCount = group.chatRows.length + group.imageRows.length;
                const isGroupFoldable = itemCount > 1;
                const isExpanded = !isGroupFoldable || Boolean(expandedModels[group.key]);
                const palette = MODEL_ACCENT_COLORS[idx % MODEL_ACCENT_COLORS.length];
                const groupCost = convertBucketCost(
                  group.costUsd,
                  group.costCny,
                  displayCurrency,
                  usdToCnyRate
                );
                const groupCostLabel = group.hasAnyPricing
                  ? `${group.hasUnpriced ? '部分 ' : ''}${formatMoney(groupCost, displayCurrency)}`
                  : group.allSubscription
                    ? '订阅制'
                    : '未配单价';
                const summaryParts: string[] = [];
                if (group.chatRows.length > 0) summaryParts.push(`${group.chatRows.length} 个对话`);
                if (group.imageRows.length > 0) summaryParts.push(`${group.imageRows.length} 个生图`);

                return (
                  <React.Fragment key={group.key}>
                    {isGroupFoldable && (
                      <div className="usage-project-card">
                        <button
                          type="button"
                          className="usage-model-card-head usage-model-group"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedModels((previous) => ({
                              ...previous,
                              [group.key]: !previous[group.key],
                            }))
                          }
                        >
                          <div
                            className="usage-project-icon-tile"
                            style={{ background: palette.softBg, color: palette.text }}
                          >
                            <Layers size={15} strokeWidth={1.85} />
                          </div>
                          <div className="usage-project-head-info">
                            <div className="usage-project-head-line1">
                              <span className="usage-row-name">{group.provider}</span>
                              <span className="usage-model-tag">{summaryParts.join(' · ')}</span>
                            </div>
                          </div>
                          <span className="usage-project-tokens">
                            {[
                              group.tokens > 0 ? `${formatCompactTokens(group.tokens)} tokens` : '',
                              group.images > 0 ? `${group.images} 张图` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{groupCostLabel}</span>
                          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </button>
                      </div>
                    )}

                    {isExpanded &&
                      group.chatRows.map((m) => {
                        const barPct = Math.max(
                          6,
                          Math.round((m.totalTokens / maxModelTokens) * 100)
                        );
                        const sharePct =
                          totals && totals.totalTokens > 0
                            ? Math.round((m.totalTokens / totals.totalTokens) * 100)
                            : 0;
                        const isEditingThis = editingPriceKey === m.key;
                        const tierCount = m.officialPrice?.tiers?.length ?? 0;

                        return (
                          <div
                            className={`usage-project-card ${isEditingThis ? 'expanded' : ''} ${isGroupFoldable ? 'usage-model-child' : ''}`}
                            key={m.key}
                          >
                            <div className="usage-model-card-head">
                              <div
                                className="usage-project-icon-tile"
                                style={{ background: palette.softBg, color: palette.text }}
                              >
                                <Cpu size={15} strokeWidth={1.85} />
                              </div>

                              <div className="usage-project-head-info">
                                <div className="usage-project-head-line1">
                                  <span className="usage-row-name">{m.model}</span>
                                  <span className="usage-model-tag">{m.provider}</span>
                                  {m.officialPrice && (
                                    <button
                                      type="button"
                                      className="usage-price-source"
                                      onClick={() =>
                                        void window.piDesktop.openExternalUrl(
                                          m.officialPrice!.sourceUrl
                                        )
                                      }
                                      title={`查看官网定价 · ${new Date(m.officialPrice.fetchedAt).toLocaleDateString('zh-CN')}`}
                                    >
                                      {tierCount > 1 ? `官网阶梯价 (${tierCount}档)` : '官网单价'}{' '}
                                      <ExternalLink size={11} />
                                    </button>
                                  )}
                                </div>
                                <div className="usage-project-head-line2">
                                  输入 {formatCompactTokens(m.input)} · 输出{' '}
                                  {formatCompactTokens(m.output)}
                                  {m.cacheRead > 0
                                    ? ` · 缓存 ${formatCompactTokens(m.cacheRead)}`
                                    : ''}
                                  {' · '}
                                  {m.turns} 次回复 · {formatRelativeTime(m.lastUsedAt)}
                                </div>
                              </div>

                              <div className="usage-project-head-metrics">
                                <div className="usage-project-metric-top">
                                  <span
                                    className="usage-project-tokens"
                                    title={`${m.totalTokens.toLocaleString()} tokens`}
                                  >
                                    {formatCompactTokens(m.totalTokens)}
                                  </span>
                                  <span className="usage-project-tokens-unit">tokens</span>
                                  <span className="usage-metric-dot">·</span>
                                  <button
                                    type="button"
                                    className={`usage-cost-btn compact ${!m.hasPricing ? 'muted' : ''}`}
                                    onClick={() => {
                                      setEditingImagePriceKey(null);
                                      if (isEditingThis) setEditingPriceKey(null);
                                      else openPriceEditor(m);
                                    }}
                                    title={
                                      m.hasPricing && m.unpricedTokens > 0
                                        ? `${formatCompactTokens(m.unpricedTokens)} Token 缺少核算所需数据。点击可设置单价。`
                                        : '点击设置或修改该模型单价（支持人民币 ¥ / 美元 $）'
                                    }
                                  >
                                    <span>
                                      {m.hasPricing
                                        ? `${m.unpricedTokens > 0 ? '部分 ' : ''}${formatMoney(
                                            convertBucketCost(
                                              m.costUsd,
                                              m.costCny,
                                              displayCurrency,
                                              usdToCnyRate
                                            ),
                                            displayCurrency
                                          )}`
                                        : m.isSubscription
                                          ? '订阅制'
                                          : m.officialPrice
                                            ? '待核算'
                                            : '未配单价'}
                                    </span>
                                    <Pencil size={11} strokeWidth={1.8} style={{ opacity: 0.6 }} />
                                  </button>
                                </div>

                                <div className="usage-model-bar-row">
                                  <div className="usage-micro-bar-track">
                                    <div
                                      className="usage-micro-bar-fill"
                                      style={{ width: `${barPct}%`, background: palette.fill }}
                                    />
                                  </div>
                                  <span className="usage-model-share-pct">{sharePct}%</span>
                                </div>
                              </div>
                            </div>

                            {isEditingThis && (
                              <div className="usage-model-price-drawer">
                                {m.officialPrice && m.officialPrice.tiers.length > 1 && (
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      color: 'var(--text-secondary)',
                                      background: 'var(--bg-subtle)',
                                      border: '1px solid var(--border-card)',
                                      borderRadius: 8,
                                      padding: '6px 10px',
                                      marginBottom: 8,
                                    }}
                                  >
                                    <strong style={{ color: 'var(--text-primary)' }}>当前官网分段计价（每百万 Token）：</strong>
                                    {m.officialPrice.tiers.map((t, ti) => {
                                      const sym = m.officialPrice!.currency === 'CNY' ? '¥' : '$';
                                      const bound =
                                        t.maxInputTokens === null
                                          ? '以上'
                                          : `≤${Math.round(t.maxInputTokens / 1000)}K`;
                                      return (
                                        <span key={ti} style={{ marginLeft: 8 }}>
                                          [{bound}] 入 {sym}
                                          {t.input} / 出 {sym}
                                          {t.output}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                                <div className="usage-price-drawer-head">
                                  <div style={{ fontSize: 12, color: '#5c6370' }}>
                                    为 <b>{m.model}</b> 设置自定义单价（每百万 Token，保存后覆盖官网单价并立即重算）
                                  </div>
                                  <div className="usage-range-pills">
                                    <button
                                      type="button"
                                      className={`usage-range-btn ${priceCurrency === 'CNY' ? 'active' : ''}`}
                                      onClick={() => changePriceCurrency('CNY')}
                                    >
                                      ¥ 人民币
                                    </button>
                                    <button
                                      type="button"
                                      className={`usage-range-btn ${priceCurrency === 'USD' ? 'active' : ''}`}
                                      onClick={() => changePriceCurrency('USD')}
                                    >
                                      $ 美元
                                    </button>
                                  </div>
                                </div>
                                <div className="usage-price-inputs">
                                  <label>
                                    <span>输入 ({priceCurrency === 'CNY' ? '¥' : '$'}/1M)</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder={priceCurrency === 'CNY' ? '如 2.00' : '如 0.35'}
                                      value={priceInput}
                                      onChange={(e) => setPriceInput(e.target.value)}
                                    />
                                  </label>
                                  <label>
                                    <span>输出 ({priceCurrency === 'CNY' ? '¥' : '$'}/1M)</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder={priceCurrency === 'CNY' ? '如 8.00' : '如 1.40'}
                                      value={priceOutput}
                                      onChange={(e) => setPriceOutput(e.target.value)}
                                    />
                                  </label>
                                  <label>
                                    <span>缓存读取 ({priceCurrency === 'CNY' ? '¥' : '$'}/1M)</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder={priceCurrency === 'CNY' ? '如 0.40' : '如 0.07'}
                                      value={priceCacheRead}
                                      onChange={(e) => setPriceCacheRead(e.target.value)}
                                    />
                                  </label>
                                  <label>
                                    <span>缓存写入 ({priceCurrency === 'CNY' ? '¥' : '$'}/1M)</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="any"
                                      min="0"
                                      value={priceCacheWrite}
                                      onChange={(e) => setPriceCacheWrite(e.target.value)}
                                    />
                                  </label>
                                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      style={{ height: 34 }}
                                      disabled={!canApplyPrice}
                                      onClick={() => saveModelPrice(m.key)}
                                    >
                                      <Check size={13} />
                                      <span>应用</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      style={{ height: 34 }}
                                      onClick={() => setEditingPriceKey(null)}
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                    {/* Image Models belonging to this Provider Category */}
                    {isExpanded &&
                      group.imageRows.map((row) => {
                        const cost = convertBucketCost(
                          row.costUsd,
                          row.costCny,
                          displayCurrency,
                          usdToCnyRate
                        );
                        const hasImgCost = cost > 0 || row.unpricedImages === 0;
                        const isEditingImg = editingImagePriceKey === row.key;
                        return (
                          <div
                            className={`usage-project-card ${isEditingImg ? 'expanded' : ''} ${isGroupFoldable ? 'usage-model-child' : ''}`}
                            key={`img:${row.key}`}
                          >
                            <div className="usage-model-card-head">
                              <div
                                className="usage-project-icon-tile"
                                style={{ background: '#ecfeff', color: '#0891b2' }}
                              >
                                <ImageIcon size={15} strokeWidth={1.85} />
                              </div>
                              <div className="usage-project-head-info">
                                <div className="usage-project-head-line1">
                                  <span className="usage-row-name">{row.model}</span>
                                  <span className="usage-model-tag">{row.provider}</span>
                                  <span
                                    className="usage-model-tag"
                                    style={{ background: '#ecfeff', color: '#0e7490' }}
                                  >
                                    生图
                                  </span>
                                  {row.sourceUrl && (
                                    <button
                                      type="button"
                                      className="usage-price-source"
                                      onClick={() =>
                                        void window.piDesktop.openExternalUrl(row.sourceUrl!)
                                      }
                                    >
                                      官网单价 <ExternalLink size={11} />
                                    </button>
                                  )}
                                </div>
                                <div className="usage-project-head-line2">
                                  生成 {row.outputImages} 张 · 参考图 {row.inputImages} 张
                                  {row.outputTokens > 0 &&
                                    ` · 输出图像 ${formatCompactTokens(row.outputTokens)} Token`}
                                  {row.unpricedImages > 0 && ` · ${row.unpricedImages} 张待核算`}
                                </div>
                              </div>
                              <div className="usage-project-head-metrics">
                                <div className="usage-project-metric-top">
                                  <span className="usage-project-tokens">{row.outputImages}</span>
                                  <span className="usage-project-tokens-unit">张</span>
                                  <span className="usage-metric-dot">·</span>
                                  <button
                                    type="button"
                                    className={`usage-cost-btn compact ${!hasImgCost ? 'muted' : ''}`}
                                    onClick={() =>
                                      isEditingImg
                                        ? setEditingImagePriceKey(null)
                                        : openImagePriceEditor(row)
                                    }
                                    title="点击设置或修改该生图模型的单张价格"
                                  >
                                    <span>
                                      {hasImgCost
                                        ? `${row.unpricedImages > 0 ? '部分 ' : ''}${formatMoney(cost, displayCurrency)}`
                                        : '待核算'}
                                    </span>
                                    <Pencil size={11} strokeWidth={1.8} style={{ opacity: 0.6 }} />
                                  </button>
                                </div>
                              </div>
                            </div>

                            {isEditingImg && (
                              <div className="usage-model-price-drawer">
                                <div className="usage-price-drawer-head">
                                  <div style={{ fontSize: 12, color: '#5c6370' }}>
                                    为生图模型 <b>{row.model}</b> 设置单张计价（保存后立即重算历史图片费用）
                                  </div>
                                  <div className="usage-range-pills">
                                    <button
                                      type="button"
                                      className={`usage-range-btn ${imgPriceCurrency === 'CNY' ? 'active' : ''}`}
                                      onClick={() => setImgPriceCurrency('CNY')}
                                    >
                                      ¥ 人民币
                                    </button>
                                    <button
                                      type="button"
                                      className={`usage-range-btn ${imgPriceCurrency === 'USD' ? 'active' : ''}`}
                                      onClick={() => setImgPriceCurrency('USD')}
                                    >
                                      $ 美元
                                    </button>
                                  </div>
                                </div>
                                <div className="usage-price-inputs">
                                  <label>
                                    <span>每张生成图 ({imgPriceCurrency === 'CNY' ? '¥' : '$'}/张)</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder={imgPriceCurrency === 'CNY' ? '如 0.18' : '如 0.04'}
                                      value={imgPricePerOutput}
                                      onChange={(e) => setImgPricePerOutput(e.target.value)}
                                    />
                                  </label>
                                  <label>
                                    <span>每张参考图（可选）</span>
                                    <input
                                      className="input-field"
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder="如 0.02"
                                      value={imgPricePerInput}
                                      onChange={(e) => setImgPricePerInput(e.target.value)}
                                    />
                                  </label>
                                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      style={{ height: 34 }}
                                      disabled={!canApplyImgPrice}
                                      onClick={() => void saveImageModelPrice(row.key)}
                                    >
                                      <Check size={13} />
                                      <span>应用</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      style={{ height: 34 }}
                                      onClick={() => setEditingImagePriceKey(null)}
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </React.Fragment>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Section 2: Per-Project Breakdown (Refined Single-Card Flat Style) */}
      <div className="codex-settings-section">
        <div
          className="codex-settings-section-title usage-section-title-flat"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span>按项目统计</span>
          <span style={{ fontSize: 12, fontWeight: 400, color: '#8b92a1' }}>
            点击展开模型与会话明细
          </span>
        </div>

        {!report || report.byProject.length === 0 ? (
          <div className="usage-empty-hint">暂无关联项目。</div>
        ) : (
          <div className="usage-project-cards">
            {report.byProject.map((proj) => {
              const isOpen = Boolean(expandedProjects[proj.projectId]);
              const sharePct =
                totals && totals.totalTokens > 0
                  ? Math.round((proj.totalTokens / totals.totalTokens) * 100)
                  : 0;
              const barPct =
                proj.totalTokens > 0
                  ? Math.max(6, Math.round((proj.totalTokens / maxProjectTokens) * 100))
                  : 0;
              const topModel = proj.models[0];
              const projDisplayCost = convertBucketCost(
                proj.costUsd ?? 0,
                proj.costCny ?? 0,
                displayCurrency,
                usdToCnyRate
              );
              const costLabel = proj.hasPricing
                ? formatMoney(projDisplayCost, displayCurrency)
                : proj.totalTokens > 0
                  ? '未配单价'
                  : formatMoney(0, displayCurrency);
              const projCostTitle =
                (proj.costCny ?? 0) > 0 && (proj.costUsd ?? 0) > 0
                  ? `原始构成：${formatMoney(proj.costCny, 'CNY')} + ${formatMoney(proj.costUsd, 'USD')}`
                  : undefined;

              return (
                <div
                  className={`usage-project-card ${isOpen ? 'expanded' : ''}`}
                  key={proj.projectId}
                >
                  <button
                    type="button"
                    className="usage-project-card-head"
                    onClick={() => toggleProject(proj.projectId)}
                  >
                    <div className="usage-project-icon-tile">
                      <Folder size={15} strokeWidth={1.8} />
                    </div>

                    <div className="usage-project-head-info">
                      <div className="usage-project-head-line1">
                        <span className="usage-row-name">{proj.projectName}</span>
                        {topModel && (
                          <span className="usage-model-tag">{topModel.model}</span>
                        )}
                      </div>
                      <div className="usage-project-head-line2" title={proj.projectPath}>
                        <span>
                          {proj.threadCount} 个会话 · {proj.turns} 次回复
                          {sharePct > 0 ? ` · 占总用量 ${sharePct}%` : ''}
                        </span>
                      </div>
                    </div>

                    <div className="usage-project-head-metrics">
                      <div className="usage-project-metric-top">
                        <span className="usage-project-tokens">
                          {formatCompactTokens(proj.totalTokens)}
                        </span>
                        <span className="usage-project-tokens-unit">tokens</span>
                        <span className="usage-metric-dot">·</span>
                        <span
                          className={`usage-project-cost ${!proj.hasPricing && proj.totalTokens > 0 ? 'muted' : ''}`}
                          title={projCostTitle}
                        >
                          {costLabel}
                        </span>
                      </div>
                      <div className="usage-micro-bar-track">
                        <div
                          className="usage-micro-bar-fill"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>

                    <span className="usage-project-chevron">
                      {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="usage-project-body">
                      {proj.models.length === 0 ? (
                        <div className="usage-project-empty">
                          该项目在此时间范围内暂无消耗记录
                        </div>
                      ) : (
                        <>
                          <div className="usage-flat-group">
                            <div className="usage-flat-group-label">模型分布</div>
                            <div className="usage-flat-rows">
                              {proj.models.map((pm) => (
                                <div className="usage-flat-row" key={pm.key}>
                                  <div className="usage-flat-row-left">
                                    <span className="usage-flat-dot" />
                                    <span className="usage-flat-primary">{pm.model}</span>
                                    <span className="usage-flat-secondary">
                                      {pm.provider} · {pm.turns} 次回复
                                    </span>
                                  </div>
                                  <div className="usage-flat-row-right">
                                    <span className="usage-row-tokens">
                                      {formatCompactTokens(pm.totalTokens)}
                                    </span>
                                    <span
                                      className={`usage-row-cost ${!pm.hasPricing ? 'muted' : ''}`}
                                    >
                                      {pm.hasPricing
                                        ? formatMoney(convertBucketCost(pm.costUsd, pm.costCny, displayCurrency, usdToCnyRate), displayCurrency)
                                        : pm.isSubscription
                                          ? '订阅制'
                                          : '未配单价'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {proj.topThreads.length > 0 && (
                            <div className="usage-flat-group">
                              <div className="usage-flat-group-label">会话明细</div>
                              <div className="usage-flat-rows">
                                {proj.topThreads.map((th) => (
                                  <div className="usage-flat-row" key={th.threadId}>
                                    <div className="usage-flat-row-left">
                                      <MessageSquare
                                        size={13}
                                        color="#9aa2b1"
                                        style={{ flexShrink: 0 }}
                                      />
                                      <span className="usage-flat-thread-title">{th.title}</span>
                                    </div>
                                    <div className="usage-flat-row-right">
                                      <span className="usage-row-tokens">
                                        {formatCompactTokens(th.totalTokens)}
                                      </span>
                                      <span
                                        className={`usage-row-cost ${!th.hasPricing && th.totalTokens > 0 ? 'muted' : ''}`}
                                      >
                                        {th.hasPricing
                                          ? formatMoney(
                                              convertBucketCost(
                                                th.costUsd ?? 0,
                                                th.costCny ?? 0,
                                                displayCurrency,
                                                usdToCnyRate
                                              ),
                                              displayCurrency
                                            )
                                          : th.totalTokens > 0
                                            ? '未配单价'
                                            : formatMoney(0, displayCurrency)}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      <div className="usage-project-foot-path" title={proj.projectPath}>
                        {proj.projectPath}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 3: Compact Workspace Resource Overview */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title">工作区资源</div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">已启用 Skills</div>
            <div className="codex-setting-desc">全局默认启用并注入到智能体会话的自定义技能</div>
          </div>
          <div className="codex-setting-control">
            <button className="codex-inline-edit-trigger" onClick={onOpenSkills}>
              <span className="codex-setting-value">
                {skills.filter((s) => s.enabled).length} / {skills.length}
              </span>
              <Sparkles size={13} color="#2563eb" />
            </button>
          </div>
        </div>
      </div>
      {quotaDrag &&
        draggingQuotaItem &&
        createPortal(
          <div
            className="usage-quota-card is-drag-floating"
            style={{
              width: quotaDrag.width,
              minHeight: quotaDrag.height,
              transform: `translate3d(${quotaDrag.currentClientX - quotaDrag.offsetX}px, ${quotaDrag.currentClientY - quotaDrag.offsetY}px, 0) scale(1.015)`,
            }}
          >
            <div className="usage-quota-card-inner">
              {renderQuotaCardContent(draggingQuotaItem, true)}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
