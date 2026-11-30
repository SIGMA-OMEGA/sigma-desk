import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { CliProviderIcon } from './CliProviderIcons';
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

function formatMoney(amount: number, currency: PricingCurrency): string {
  const sym = currency === 'CNY' ? '¥' : '$';
  if (!amount || amount <= 0) return `${sym}0.00`;
  if (amount < 0.0001) return `<${sym}0.0001`;
  if (amount < 0.01) return `${sym}${amount.toFixed(4)}`;
  if (amount < 1) return `${sym}${amount.toFixed(3)}`;
  return `${sym}${amount.toFixed(2)}`;
}

function convertBucketCost(
  costUsd: number,
  costCny: number,
  displayCurrency: PricingCurrency,
  usdToCnyRate: number
): number {
  const rate = usdToCnyRate > 0 ? usdToCnyRate : 7.25;
  if (displayCurrency === 'CNY') {
    return costCny + costUsd * rate;
  }
  return costUsd + costCny / rate;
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
  const [report, setReport] = useState<UsageAnalyticsReport | null>(
    () => cachedReportsByRange.all ?? null
  );
  const [cliQuotas, setCliQuotas] = useState<CliQuotaItem[]>(() => cachedCliQuotasList ?? []);
  const [loading, setLoading] = useState(() => !cachedReportsByRange.all);
  const [refreshSpinCount, setRefreshSpinCount] = useState(0);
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

  const displayCurrency: PricingCurrency = settings.usageDisplayCurrency ?? 'CNY';
  const usdToCnyRate =
    Number(settings.usdToCnyRate) > 0 ? Number(settings.usdToCnyRate) : 7.25;

  const loadReport = async (targetRange: UsageTimeRange = range) => {
    const request = ++reportRequest.current;
    const cached = cachedReportsByRange[targetRange];
    if (cached) {
      setReport(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    // Fetch CLI quotas independently so slow external CLI quota checks never block the analytics cards
    window.piDesktop
      ?.getCliQuotas()
      .then((quotas) => {
        if (Array.isArray(quotas)) {
          cachedCliQuotasList = quotas;
          setCliQuotas(quotas);
        }
      })
      .catch(() => {});
    try {
      const res = await window.piDesktop?.getUsageAnalytics(targetRange);
      if (request !== reportRequest.current) return;
      if (res) {
        cachedReportsByRange[targetRange] = res;
        setReport(res);
      }
    } finally {
      if (request === reportRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadReport(range);
  }, [range]);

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
  const cacheHitRate =
    totals && totals.input + totals.cacheRead > 0
      ? Math.round((totals.cacheRead / (totals.input + totals.cacheRead)) * 100)
      : 0;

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
            className="icon-btn-sm"
            onClick={() => {
              setRefreshSpinCount((c) => c + 1);
              loadReport(range);
            }}
            disabled={loading}
            title="刷新统计"
          >
            <RefreshCw
              size={14}
              style={{
                transform: `rotate(${refreshSpinCount * 360}deg)`,
                transition: 'transform 0.65s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            />
          </button>
        </div>
      </div>

      {/* CLI Remaining Quota & Rate-Limit Panel */}
      {cliQuotas.length > 0 && (
        <div className="codex-settings-section" style={{ marginTop: 18 }}>
          <div className="codex-settings-section-title">CLI 剩余额度与配额窗口</div>
          <div className="usage-quota-grid">
            {cliQuotas.map((item) => (
              <div key={item.engineId} className="usage-quota-card">
                <div className="usage-quota-head">
                  <div className="usage-quota-brand">
                    <CliProviderIcon presetId={item.presetId} size={16} />
                    <strong>{item.displayName}</strong>
                    {item.planLabel && <span className="usage-quota-pill">{item.planLabel}</span>}
                  </div>
                  <span className="usage-quota-source">
                    {item.status === 'available'
                      ? `${item.sourceLabel || '实时配额'}${item.updatedAt ? ` · ${formatRelativeTime(item.updatedAt)}` : ''}`
                      : item.status === 'waiting'
                        ? '待同步'
                        : '仅本地统计'}
                  </span>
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
                  </div>
                ) : (
                  <div className="usage-quota-note">{item.note}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="usage-kpi-grid">
        <div className="usage-kpi-card">
          <div className="usage-kpi-label">总 Token 用量</div>
          <div className="usage-kpi-value">
            {formatCompactTokens(totals?.totalTokens ?? 0)}
          </div>
          <div className="usage-kpi-sub">
            输入 {formatCompactTokens(totals?.input ?? 0)} · 输出{' '}
            {formatCompactTokens(totals?.output ?? 0)}
            {(totals?.cacheRead ?? 0) > 0 ? ` · 缓存 ${formatCompactTokens(totals!.cacheRead)}` : ''}
          </div>
        </div>

        <div className="usage-kpi-card">
          <div className="usage-kpi-label">
            预估总费用（{displayCurrency === 'CNY' ? '人民币折算' : '美元折算'}）
          </div>
          <div className="usage-kpi-value">
            {formatMoney(
              convertBucketCost(
                (totals?.costUsd ?? 0) + imageCosts.usd,
                (totals?.costCny ?? 0) + imageCosts.cny,
                displayCurrency,
                usdToCnyRate
              ),
              displayCurrency
            )}
          </div>
          <div className="usage-kpi-sub usage-kpi-sub-row">
            {(totals?.costCny ?? 0) > 0 && (totals?.costUsd ?? 0) > 0 ? (
              <span>
                含 {formatMoney(totals!.costCny, 'CNY')} + {formatMoney(totals!.costUsd, 'USD')}
              </span>
            ) : cacheHitRate > 0 ? (
              <span>缓存命中率 {cacheHitRate}%</span>
            ) : (
              <span>按各模型结算币种折算</span>
            )}
            <span style={{ opacity: 0.5 }}>·</span>
            {editingRate ? (
              <span className="usage-rate-inline">
                1$=
                <input
                  autoFocus
                  type="number"
                  step="0.01"
                  min="0.1"
                  className="usage-rate-input"
                  value={rateDraft}
                  onChange={(e) => setRateDraft(e.target.value)}
                  onBlur={handleSaveExchangeRate}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveExchangeRate();
                    if (e.key === 'Escape') setEditingRate(false);
                  }}
                />
                ¥
              </span>
            ) : (
              <button
                type="button"
                className="usage-rate-trigger"
                onClick={() => {
                  setRateDraft(String(usdToCnyRate));
                  setEditingRate(true);
                }}
                title="点击修改参考汇率（USD → CNY）"
              >
                汇率 {usdToCnyRate}
              </button>
            )}
          </div>
        </div>

        <div className="usage-kpi-card">
          <div className="usage-kpi-label">对话与调用</div>
          <div className="usage-kpi-value">{totals?.turns ?? 0} 次回复</div>
          <div className="usage-kpi-sub">
            {totals?.activeThreadCount ?? 0} / {threads.length} 活跃会话 · {totals?.toolCalls ?? 0}{' '}
            次工具调用
          </div>
        </div>

        <div className="usage-kpi-card">
          <div className="usage-kpi-label">模型与项目</div>
          <div className="usage-kpi-value">{totals?.modelCount ?? 0} 个模型</div>
          <div className="usage-kpi-sub">
            覆盖 {totals?.activeProjectCount ?? 0} / {projects.length} 个项目
          </div>
        </div>
      </div>

      {/* Section 1: Per-Provider Category Breakdown (Chat Tokens + Image Generation Unified) */}
      <div className="codex-settings-section">
        <div
          className="codex-settings-section-title"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span>按提供商与模型统计</span>
          <div className="usage-pricing-actions">
            <span>
              共 {providerGroups.length} 个分类 · {totalModelItemsCount} 个模型
              {imageCosts.count > 0 ? ` · ${imageCosts.count} 张图` : ''}
            </span>
            <button
              type="button"
              className="btn"
              disabled={updatingPrices || loading || totalModelItemsCount === 0}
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
                                      color: '#475569',
                                      background: '#f8fafc',
                                      border: '1px solid #e2e8f0',
                                      borderRadius: 8,
                                      padding: '6px 10px',
                                      marginBottom: 8,
                                    }}
                                  >
                                    <strong style={{ color: '#1e293b' }}>当前官网分段计价（每百万 Token）：</strong>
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
          className="codex-settings-section-title"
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
    </>
  );
};
