import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppStore } from './store';
import type {
  AppSettings,
  ImageModelPriceRate,
  MediaModelConfig,
  OfficialImagePrice,
  OfficialModelPrice,
  PricingCurrency,
} from './types';
import {
  imagePrice,
  isImagePriceOverride,
  isModelPriceOverride,
  officialPriceTiers,
  publishedDeepSeekPrice,
  qwenPngTier,
  selectTierForInputTokens,
  type ImageUsage,
} from './usage-rate-rules';
import { resolveMediaBaseUrl } from './media-gen';

export type UsageTimeRange = 'all' | '30d' | '7d' | 'today';

export interface TokenCostBucket {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: number;
  costUsd: number;
  costCny: number;
  turns: number;
  toolCalls: number;
}

export interface ModelUsageRow extends TokenCostBucket {
  key: string;
  provider: string;
  model: string;
  lastUsedAt: number;
  hasPricing: boolean;
  unpricedTokens: number;
  isSubscription: boolean;
  currency: PricingCurrency;
  nativeCost: number;
  officialPrice?: OfficialModelPrice;
  pricingRate?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    currency: PricingCurrency;
  };
}

export interface ProjectThreadUsage {
  threadId: string;
  title: string;
  totalTokens: number;
  cost: number;
  costUsd: number;
  costCny: number;
  hasPricing: boolean;
  turns: number;
  updatedAt: number;
}

export interface ImageUsageRow {
  key: string;
  provider: string;
  model: string;
  apiHost?: string;
  inputImages: number;
  outputImages: number;
  outputTokens: number;
  unpricedImages: number;
  costUsd: number;
  costCny: number;
  sourceUrl?: string;
  billingMode?: 'per-image' | 'per-token';
  pricingRate?: ImageModelPriceRate;
  officialPrice?: OfficialImagePrice;
}

export interface ProjectUsageRow extends TokenCostBucket {
  projectId: string;
  projectName: string;
  projectPath: string;
  threadCount: number;
  activeThreadCount: number;
  hasPricing: boolean;
  models: ModelUsageRow[];
  topThreads: ProjectThreadUsage[];
  lastUsedAt: number;
}

export interface UsageAnalyticsReport {
  range: UsageTimeRange;
  generatedAt: number;
  totals: TokenCostBucket & {
    projectCount: number;
    activeProjectCount: number;
    threadCount: number;
    activeThreadCount: number;
    modelCount: number;
  };
  byModel: ModelUsageRow[];
  byImageModel: ImageUsageRow[];
  byProject: ProjectUsageRow[];
}

export interface CliQuotaWindow {
  id: string;
  label: string;
  usedPercent: number;
  remainingPercent: number;
  windowMinutes?: number;
  resetsAt?: number;
}

export interface CliQuotaItem {
  engineId: string;
  presetId: string;
  displayName: string;
  status: 'available' | 'waiting' | 'unsupported';
  sourceLabel?: string;
  planLabel?: string;
  creditsLabel?: string;
  updatedAt?: number;
  windows: CliQuotaWindow[];
  note?: string;
  syncError?: string;
}

function emptyBucket(): TokenCostBucket {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    costUsd: 0,
    costCny: 0,
    turns: 0,
    toolCalls: 0,
  };
}

function addToBucket(
  target: TokenCostBucket,
  delta: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
    costUsd: number;
    costCny: number;
    turns: number;
    toolCalls: number;
  }
): void {
  target.input += delta.input;
  target.output += delta.output;
  target.cacheRead += delta.cacheRead;
  target.cacheWrite += delta.cacheWrite;
  target.totalTokens += delta.totalTokens;
  target.cost += delta.cost;
  target.costUsd += delta.costUsd;
  target.costCny += delta.costCny;
  target.turns += delta.turns;
  target.toolCalls += delta.toolCalls;
}

function getRangeStartMs(range: UsageTimeRange): number {
  const now = new Date();
  if (range === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === '7d') return Date.now() - 7 * 24 * 60 * 60 * 1000;
  if (range === '30d') return Date.now() - 30 * 24 * 60 * 60 * 1000;
  return 0;
}

interface CustomModelCostRate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  currency: PricingCurrency;
}

interface UsageProvider {
  baseUrl?: string;
  models?: Array<{ id?: string; cost?: Partial<CustomModelCostRate> }>;
}

export function loadUsageProviders(): Record<string, UsageProvider> {
  try {
    const dir =
      process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
    const providers = JSON.parse(fs.readFileSync(path.join(dir, 'models.json'), 'utf-8')).providers;
    if (providers && typeof providers === 'object' && !Array.isArray(providers)) return providers;
  } catch {
    // Ignore malformed models.json
  }
  return {};
}

export function usageApiHost(baseUrl?: string): string | undefined {
  if (!baseUrl) return;
  try {
    const url = new URL(baseUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.hostname.toLowerCase();
  } catch {
    // An invalid address has no known billing source.
  }
}

function usageProviderId(
  name: string,
  providers: Record<string, UsageProvider>,
  model?: string
): string {
  const id = name.trim();
  if (id.toLowerCase() === 'deepssek' && !Object.hasOwn(providers, id)) return 'deepseek';
  if (!id || id === 'unknown') return id || 'unknown';
  if (Object.hasOwn(providers, id)) return id;

  // Case-insensitive exact match against current configured providers
  const lowerId = id.toLowerCase();
  for (const pid of Object.keys(providers)) {
    if (pid.toLowerCase() === lowerId) return pid;
  }

  // Reconcile historical renamed providers (e.g. "阿里云百炼" renamed to "阿里云百炼-国内"):
  // 1. If a configured provider starts with the old provider name AND contains this model (or is unique prefix match)
  const modelLower = (model || '').trim().toLowerCase();
  const providerEntries = Object.entries(providers);
  const matchingModelProviders = modelLower
    ? providerEntries.filter(([, cfg]) =>
        Array.isArray(cfg?.models) &&
        cfg.models.some((m) => String(m?.id || '').trim().toLowerCase() === modelLower)
      )
    : [];

  if (matchingModelProviders.length === 1) {
    // Only merge if old provider is NOT a built-in subscription/CLI provider like openai-codex/deepseek
    if (!SUBSCRIPTION_PROVIDERS.has(lowerId)) {
      return matchingModelProviders[0][0];
    }
  }
  if (matchingModelProviders.length > 1) {
    const prefixMatch = matchingModelProviders.find(
      ([pid]) =>
        pid.toLowerCase().startsWith(lowerId) || lowerId.startsWith(pid.toLowerCase())
    );
    if (prefixMatch) return prefixMatch[0];
  }

  const prefixOnly = providerEntries.filter(
    ([pid]) => pid.toLowerCase().startsWith(lowerId) || lowerId.startsWith(pid.toLowerCase())
  );
  if (prefixOnly.length === 1 && !SUBSCRIPTION_PROVIDERS.has(lowerId)) {
    return prefixOnly[0][0];
  }

  return id;
}

function resolveCanonicalMediaAttribution(
  rawProvider: string,
  rawModel: string,
  rawApiHost: string,
  mediaModels: MediaModelConfig[],
  providers: Record<string, UsageProvider>
): { provider: string; model: string; apiHost: string } {
  const modelLower = rawModel.trim().toLowerCase();
  const findFamilyMedia = (): MediaModelConfig | undefined => {
    const images = mediaModels.filter((m) => m.kind === 'image');
    const direct = images.find(
      (m) =>
        m.modelId.toLowerCase() === modelLower ||
        m.name.toLowerCase() === modelLower ||
        (m.providerName && m.providerName.toLowerCase() === modelLower)
    );
    if (direct) return direct;
    if (/minimax|image-01/i.test(modelLower)) {
      return images.find((m) => /minimax|image-01/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    if (/qwen-image|wanx|wan2/i.test(modelLower)) {
      return images.find((m) => /qwen-image|wanx|wan2|dashscope|bailian|阿里|百炼/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    if (/seedream|doubao/i.test(modelLower)) {
      return images.find((m) => /seedream|doubao|volc|ark|火山|豆包/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    if (/cogview/i.test(modelLower)) {
      return images.find((m) => /cogview|zhipu|智谱/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    if (/gpt-image|dall-e/i.test(modelLower)) {
      return images.find((m) => /gpt-image|dall-e|openai/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    if (/gemini|imagen/i.test(modelLower)) {
      return images.find((m) => /gemini|imagen|google/i.test(`${m.modelId} ${m.providerName ?? ''} ${m.reuseProviderId ?? ''}`));
    }
    return undefined;
  };

  const matchedMedia = findFamilyMedia();

  let model = rawModel.trim();
  // Normalize legacy "minimax-image" summary label to MiniMax-H3-Image (or configured MiniMax image model)
  if (model.toLowerCase() === 'minimax-image') {
    model = matchedMedia?.modelId || 'MiniMax-H3-Image';
  } else if (
    matchedMedia &&
    (matchedMedia.modelId.toLowerCase() === modelLower ||
      matchedMedia.name.toLowerCase() === modelLower ||
      (matchedMedia.providerName && matchedMedia.providerName.toLowerCase() === modelLower))
  ) {
    model = matchedMedia.modelId;
  }

  let provider = rawProvider.trim();
  const isUnrecorded = (p: string) => !p || p === 'unknown' || p === '未记录提供商';
  if (matchedMedia) {
    const preferredProvider =
      matchedMedia.reuseProviderId ||
      matchedMedia.reuseBaseUrlProviderId ||
      matchedMedia.providerName ||
      '';
    if (isUnrecorded(provider) || !Object.hasOwn(providers, provider)) {
      if (preferredProvider && !isUnrecorded(preferredProvider)) {
        provider = preferredProvider;
      }
    }
  }
  if (isUnrecorded(provider)) {
    const providerKeys = Object.keys(providers);
    if (/^(qwen-image|wanx|wan2)/i.test(model)) {
      const aliProvider = providerKeys.find((pid) =>
        /(aliyun|bailian|dashscope|阿里|百炼)/i.test(pid)
      );
      if (aliProvider) provider = aliProvider;
    } else if (/^(minimax|image-01)/i.test(model)) {
      const mmProvider = providerKeys.find((pid) => /minimax/i.test(pid));
      provider = mmProvider || 'minimax';
    } else if (/^(seedream|doubao)/i.test(model)) {
      const volcProvider = providerKeys.find((pid) => /(volc|ark|doubao|火山|豆包)/i.test(pid));
      if (volcProvider) provider = volcProvider;
    } else if (/^cogview/i.test(model)) {
      const zpProvider = providerKeys.find((pid) => /(zhipu|bigmodel|智谱)/i.test(pid));
      if (zpProvider) provider = zpProvider;
    } else if (/^(gpt-image|dall-e)/i.test(model)) {
      const oaiProvider = providerKeys.find((pid) => /openai/i.test(pid));
      if (oaiProvider) provider = oaiProvider;
    } else if (/^(gemini|imagen)/i.test(model)) {
      const ggProvider = providerKeys.find((pid) => /(google|gemini)/i.test(pid));
      if (ggProvider) provider = ggProvider;
    }
  }
  if (isUnrecorded(provider)) provider = '未记录提供商';
  else provider = usageProviderId(provider, providers, model);

  let apiHost = rawApiHost.trim().toLowerCase();
  if (!apiHost && matchedMedia) {
    const resolvedBase = resolveMediaBaseUrl(matchedMedia);
    apiHost = usageApiHost(resolvedBase) ?? '';
  }
  if (!apiHost && provider !== '未记录提供商') {
    const cfg = Object.entries(providers).find(
      ([pid]) => pid.toLowerCase() === provider.toLowerCase()
    )?.[1];
    apiHost = usageApiHost(cfg?.baseUrl) ?? '';
  }

  return { provider, model, apiHost };
}

function usageModelKey(provider: string, model: string): string {
  return `${provider.trim()}/${model.trim()}`.toLowerCase();
}

function loadCustomModelCostMap(providers: Record<string, UsageProvider>): Map<string, CustomModelCostRate> {
  const map = new Map<string, CustomModelCostRate>();
  for (const [providerId, config] of Object.entries(providers)) {
    for (const model of Array.isArray(config?.models) ? config.models : []) {
      if (!model?.id || typeof model.cost?.input !== 'number') continue;
      map.set(usageModelKey(usageProviderId(providerId, providers), model.id), {
        input: Number(model.cost.input) || 0,
        output: Number(model.cost.output) || 0,
        cacheRead: Number(model.cost.cacheRead) || 0,
        cacheWrite: Number(model.cost.cacheWrite) || 0,
        currency: model.cost.currency === 'CNY' ? 'CNY' : 'USD',
      });
    }
  }
  return map;
}

function extractUsageNumber(usage: any): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: number;
} {
  if (!usage || typeof usage !== 'object') {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 };
  }
  const input = Number(usage.input) || 0;
  const output = Number(usage.output) || 0;
  const cacheRead = Number(usage.cacheRead) || 0;
  const cacheWrite = Number(usage.cacheWrite) || 0;
  const totalTokens =
    Number(usage.totalTokens) || input + output + cacheRead + cacheWrite;
  let cost = 0;
  if (typeof usage.cost === 'number') {
    cost = usage.cost;
  } else if (usage.cost && typeof usage.cost === 'object') {
    cost =
      Number(usage.cost.total) ||
      (Number(usage.cost.input) || 0) +
        (Number(usage.cost.output) || 0) +
        (Number(usage.cost.cacheRead) || 0) +
        (Number(usage.cost.cacheWrite) || 0);
  }
  return { input, output, cacheRead, cacheWrite, totalTokens, cost };
}

const SUBSCRIPTION_PROVIDERS = new Set([
  'openai-codex',
  'github-copilot',
  'kimi-coding',
]);

function legacyImageTurn(
  msg: any,
  inputImages: number | undefined,
  apiHost: string | undefined
): { model: string; usage: ImageUsage } | undefined {
  if (msg.stopReason !== 'stop' || inputImages === undefined || !Array.isArray(msg.content)) return;
  const summary = msg.content[0];
  if (summary?.type !== 'text' || typeof summary.text !== 'string') return;
  const match = summary.text.match(/^已使用 \*\*([^\n]{1,120})\*\* 生成 (\d{1,2}) 张图片（耗时 [\d.]+s）：\n/);
  if (!match) return;
  const images = msg.content.filter((part: any) => part?.type === 'image');
  if (!images.length || images.length !== Number(match[2])) return;
  const model = typeof msg.model === 'string' && msg.model.trim() ? msg.model.trim() : match[1];
  return {
    model,
    usage: {
      apiHost: apiHost ?? '',
      inputImages,
      outputTiers: images.map((part: any) => /^qwen-image-3\.0(?:-pro)?$/i.test(model) ? qwenPngTier(part.data) : null),
    },
  };
}

interface ParsedSessionUsageEntry {
  id?: string;
  ts: number;
  provider: string;
  model: string;
  turns: number;
  toolCalls: number;
  usage: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
  };
  imageUsage?: ImageUsage;
  unattributedCompaction?: true;
}

interface CachedSessionUsageFile {
  mtimeMs: number;
  size: number;
  entries: ParsedSessionUsageEntry[];
}

const sessionUsageCache = new Map<string, CachedSessionUsageFile>();
let cachedCodexQuotaSnap: {
  checkedAt: number;
  value: { rateLimits: any; updatedAt: number } | null;
} | null = null;

function readParsedSessionEntries(
  sessionFile: string,
  providerHosts: Map<string, string | undefined>
): ParsedSessionUsageEntry[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(sessionFile);
  } catch {
    sessionUsageCache.delete(sessionFile);
    return [];
  }

  const cached = sessionUsageCache.get(sessionFile);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.entries;
  }

  let rawText = '';
  try {
    rawText = fs.readFileSync(sessionFile, 'utf-8');
  } catch {
    return [];
  }

  const entries: ParsedSessionUsageEntry[] = [];
  const promptImageCounts = new Map<string, number>();
  const lines = rawText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;

    let usageObj: any = null;
    let provider = 'unknown';
    let model = 'unknown';
    let ts = 0;
    let turns = 0;
    let toolCalls = 0;
    let imageUsage: ImageUsage | undefined;
    let unattributedCompaction: true | undefined;

    if (entry.type === 'message' && entry.message) {
      const msg = entry.message;
      if (msg.role === 'user' && typeof entry.id === 'string' && Array.isArray(msg.content)) {
        promptImageCounts.set(entry.id, msg.content.filter((part: any) => part?.type === 'image').length);
      }
      ts =
        typeof msg.timestamp === 'number'
          ? msg.timestamp
          : entry.timestamp
            ? Date.parse(entry.timestamp) || 0
            : 0;

      if (msg.role === 'assistant' && msg.usage) {
        usageObj = msg.usage;
        provider = String(msg.provider || 'unknown');
        const requestedModel = String(msg.model || '').trim();
        const responseModel = String(msg.responseModel || '').trim();
        model =
          responseModel && responseModel.toLowerCase() !== requestedModel.toLowerCase()
            ? responseModel
            : requestedModel || 'unknown';
        if (
          msg.imageUsage &&
          typeof msg.imageUsage.apiHost === 'string' &&
          Number.isSafeInteger(msg.imageUsage.inputImages) &&
          msg.imageUsage.inputImages >= 0 &&
          Array.isArray(msg.imageUsage.outputTiers) &&
          msg.imageUsage.outputTiers.length > 0
        ) {
          imageUsage = msg.imageUsage;
        } else {
          const legacy = legacyImageTurn(
            msg,
            promptImageCounts.get(entry.parentId),
            providerHosts.get(provider.toLowerCase())
          );
          if (legacy) {
            model = legacy.model;
            imageUsage = legacy.usage;
            if (provider === 'unknown') provider = '未记录提供商';
          }
        }
        turns = 1;
        if (Array.isArray(msg.content)) {
          toolCalls = msg.content.filter((b: any) => b?.type === 'toolCall').length;
        }
      } else if (msg.role === 'toolResult' && msg.toolName === 'sigma_generate_image' && msg.details?.imageModelUsage) {
        const recorded = msg.details.imageModelUsage;
        if (typeof recorded.provider !== 'string' || typeof recorded.modelId !== 'string') continue;
        usageObj = recorded.tokens ?? {};
        provider = recorded.provider;
        model = recorded.modelId;
        if (typeof recorded.imageUsage?.apiHost === 'string' && Array.isArray(recorded.imageUsage.outputTiers)) {
          imageUsage = recorded.imageUsage;
        }
        turns = 1;
      } else if (msg.role === 'toolResult' && msg.toolName === 'agent_team' && Array.isArray(msg.details?.agentTeamUsage)) {
        // One team result may contain multiple completions from different providers.
        // Suffix the entry ID so branched histories dedupe each completion separately.
        for (const [index, record] of msg.details.agentTeamUsage.entries()) {
          if (typeof record?.provider !== 'string' || !record.provider.trim() ||
              typeof record.model !== 'string' || !record.model.trim()) continue;
          const usage = extractUsageNumber(record.usage);
          if (usage.totalTokens <= 0 && usage.cost <= 0) continue;
          entries.push({
            id: typeof entry.id === 'string' ? `${entry.id}:team:${index}` : undefined,
            ts: Number.isFinite(record.timestamp) && record.timestamp > 0 ? record.timestamp : ts,
            provider: record.provider.trim(),
            model: record.model.trim(),
            turns: 0,
            toolCalls: 0,
            usage,
          });
        }
      } else if (msg.role === 'toolResult' && msg.usage) {
        usageObj = msg.usage;
        provider = 'tool';
        model = String(msg.toolName || 'nested-tool');
      }
    } else if (entry.type === 'compaction' && entry.usage) {
      usageObj = entry.usage;
      ts = entry.timestamp ? Date.parse(entry.timestamp) || 0 : 0;
      provider = String(entry.provider ?? '').trim();
      model = String(entry.model ?? '').trim();
      // Pi normally records usage on compaction entries without the model or provider.
      // Keep that usage in totals without creating (or looking up prices for) a fake model.
      if ([provider, model].some((value) => !value || /^(compaction|unknown)$/i.test(value))) {
        unattributedCompaction = true;
      }
    }

    if (!usageObj) continue;
    const u = extractUsageNumber(usageObj);
    if (u.totalTokens <= 0 && u.cost <= 0 && turns === 0) continue;

    entries.push({
      id: typeof entry.id === 'string' ? entry.id : undefined,
      ts,
      provider,
      model,
      turns,
      toolCalls,
      usage: u,
      imageUsage,
      unattributedCompaction,
    });
  }

  sessionUsageCache.set(sessionFile, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    entries,
  });
  return entries;
}

function consolidateUnrecordedImageRows(imageModelMap: Map<string, ImageUsageRow>): ImageUsageRow[] {
  const rows = [...imageModelMap.values()];
  const knownByModel = new Map<string, ImageUsageRow[]>();
  for (const r of rows) {
    if (r.provider !== '未记录提供商' && r.provider !== 'unknown') {
      const k = r.model.trim().toLowerCase();
      const arr = knownByModel.get(k) ?? [];
      arr.push(r);
      knownByModel.set(k, arr);
    }
  }
  const merged = new Map<string, ImageUsageRow>();
  for (const r of rows) {
    if (r.provider === '未记录提供商' || r.provider === 'unknown') {
      const candidates = knownByModel.get(r.model.trim().toLowerCase());
      if (candidates && candidates.length === 1) {
        const target = candidates[0];
        target.inputImages += r.inputImages;
        target.outputImages += r.outputImages;
        target.outputTokens += r.outputTokens;
        target.unpricedImages += r.unpricedImages;
        target.costUsd += r.costUsd;
        target.costCny += r.costCny;
        if (!target.sourceUrl && r.sourceUrl) target.sourceUrl = r.sourceUrl;
        continue;
      }
    }
    merged.set(r.key, r);
  }
  return [...merged.values()].sort((a, b) => b.outputImages - a.outputImages);
}

export function computeUsageAnalytics(
  store: AppStore,
  range: UsageTimeRange = 'all',
  options?: { forceRefresh?: boolean }
): UsageAnalyticsReport {
  if (options?.forceRefresh) {
    sessionUsageCache.clear();
  }
  const snapshot = store.getSnapshot();
  const minTs = getRangeStartMs(range);
  const usdToCnyRate =
    Number(snapshot.settings.usdToCnyRate) > 0 ? Number(snapshot.settings.usdToCnyRate) : 7.25;
  const providers = loadUsageProviders();
  const providerHosts = new Map(Object.entries(providers).map(([id, config]) =>
    [id.toLowerCase(), usageApiHost(config?.baseUrl)] as const
  ));
  const customCostMap = loadCustomModelCostMap(providers);

  // Merge user-defined pricing overrides from Pi Desk settings (highest priority)
  const userPricing = snapshot.settings.modelPricing ?? {};
  for (const [key, rate] of Object.entries(userPricing)) {
    if (isModelPriceOverride(rate)) {
      const separator = key.indexOf('/');
      const normalizedKey = separator >= 0
        ? usageModelKey(usageProviderId(key.slice(0, separator), providers), key.slice(separator + 1))
        : key.trim().toLowerCase();
      customCostMap.set(normalizedKey, {
        input: Number(rate.input) || 0,
        output: Number(rate.output) || 0,
        cacheRead: Number(rate.cacheRead) || 0,
        cacheWrite: Number(rate.cacheWrite) || 0,
        currency: rate.currency === 'CNY' ? 'CNY' : 'USD',
      });
    }
  }

  const globalTotals = emptyBucket();
  const globalModelMap = new Map<string, ModelUsageRow>();
  const globalSeenEntries = new Set<string>();
  const imageModelMap = new Map<string, ImageUsageRow>();
  const imageEntries = new Set<string>();

  const projectMap = new Map<
    string,
    {
      row: ProjectUsageRow;
      modelMap: Map<string, ModelUsageRow>;
      seenEntries: Set<string>;
      threads: ProjectThreadUsage[];
    }
  >();

  for (const proj of snapshot.projects) {
    projectMap.set(proj.id, {
      row: {
        ...emptyBucket(),
        projectId: proj.id,
        projectName: proj.name,
        projectPath: proj.path,
        threadCount: 0,
        activeThreadCount: 0,
        hasPricing: false,
        models: [],
        topThreads: [],
        lastUsedAt: 0,
      },
      modelMap: new Map(),
      seenEntries: new Set(),
      threads: [],
    });
  }

  let activeThreadCount = 0;

  for (const thread of snapshot.threads) {
    const pHolder = projectMap.get(thread.projectId);
    if (pHolder) {
      pHolder.row.threadCount += 1;
    }

    if (!thread.sessionFile) continue;
    const parsedEntries = readParsedSessionEntries(thread.sessionFile, providerHosts);
    if (parsedEntries.length === 0) continue;

    let threadTokens = 0;
    let threadCost = 0;
    let threadCostUsd = 0;
    let threadCostCny = 0;
    let threadHasPricing = false;
    let threadTurns = 0;

    for (const rec of parsedEntries) {
      const ts = rec.ts;
      if (minTs > 0 && ts > 0 && ts < minTs) continue;

      const u = rec.usage;
      const turns = rec.turns;
      const toolCalls = rec.toolCalls;
      const imageUsage = rec.imageUsage;
      const model = rec.model;
      const entry = { id: rec.id };

      const provider = rec.unattributedCompaction ? '' : usageProviderId(rec.provider, providers, model);
      const modelKey = usageModelKey(provider, model);
      const isSubscription = SUBSCRIPTION_PROVIDERS.has(provider.toLowerCase());
      const manualRate = rec.unattributedCompaction
        ? undefined : customCostMap.get(modelKey) ?? customCostMap.get(model.trim().toLowerCase());
      const savedOfficial = rec.unattributedCompaction
        ? undefined : snapshot.settings.officialModelPricing?.[modelKey];
      const apiHost = providerHosts.get(provider.toLowerCase());
      const deepseek = publishedDeepSeekPrice(apiHost, model);
      const savedForEndpoint = savedOfficial && (!apiHost || !savedOfficial.apiHost || savedOfficial.apiHost === apiHost)
        ? savedOfficial
        : undefined;
      const officialPrice = !manualRate && !isSubscription && !imageUsage
        ? (deepseek && !savedForEndpoint?.offPeakTiers?.length ? deepseek : savedForEndpoint)
        : undefined;
      const inputTokens = u.input + u.cacheRead + u.cacheWrite;
      const activeTiers = officialPrice ? officialPriceTiers(officialPrice, ts) : [];
      const officialTier = officialPrice ? selectTierForInputTokens(activeTiers, inputTokens) : undefined;
      const tokenSum = u.input + u.output + u.cacheRead + u.cacheWrite;
      const officialCanEstimate = Boolean(
        officialTier &&
          tokenSum > 0 &&
          (!u.cacheRead || officialTier.cacheRead !== null) &&
          (!u.cacheWrite || officialTier.cacheWrite !== null)
      );
      const configuredRate = (imageUsage ? undefined : manualRate) ?? (u.cost <= 0 && officialCanEstimate && officialPrice && officialTier ? {
        input: officialTier.input,
        output: officialTier.output,
        cacheRead: officialTier.cacheRead ?? 0,
        cacheWrite: officialTier.cacheWrite ?? 0,
        currency: officialPrice.currency,
      } : undefined);
      const pricingRate = manualRate ?? (officialPrice?.tiers.length === 1 && !officialPrice.offPeakTiers?.length ? configuredRate : undefined);

      if (imageUsage) {
        const resolvedMedia = resolveCanonicalMediaAttribution(
          provider,
          model,
          imageUsage.apiHost,
          snapshot.settings.mediaModels ?? [],
          providers
        );
        const imgProvider = resolvedMedia.provider;
        const imgModel = resolvedMedia.model;
        const imgKey = usageModelKey(imgProvider, imgModel);
        const normalizedImageUsage: ImageUsage = {
          ...imageUsage,
          apiHost: resolvedMedia.apiHost,
        };
        const imgManualMap = snapshot.settings.imageModelPricing ?? {};
        const imgManualOverride = [
          imgManualMap[imgKey],
          imgManualMap[imgModel.toLowerCase()],
        ].find(isImagePriceOverride);
        const imgSavedOfficial = snapshot.settings.officialImagePricing?.[imgKey];
        const quote = imagePrice(imgModel, normalizedImageUsage, imgManualOverride, imgSavedOfficial);
        const imageEntryId = entry.id ? `${entry.id}:${ts}` : '';
        if (!imageEntryId || !imageEntries.has(imageEntryId)) {
          if (imageEntryId) imageEntries.add(imageEntryId);
          const row = imageModelMap.get(imgKey) ?? {
            key: imgKey,
            provider: imgProvider,
            model: imgModel,
            apiHost: resolvedMedia.apiHost || undefined,
            inputImages: 0,
            outputImages: 0,
            outputTokens: 0,
            unpricedImages: 0,
            costUsd: 0,
            costCny: 0,
            sourceUrl: quote?.sourceUrl ?? imgSavedOfficial?.sourceUrl,
            billingMode: quote?.billingMode ?? imgSavedOfficial?.billingMode,
            pricingRate: imgManualOverride,
            officialPrice: imgSavedOfficial,
          };
          if (!row.apiHost && resolvedMedia.apiHost) row.apiHost = resolvedMedia.apiHost;
          if (!row.sourceUrl && quote?.sourceUrl) row.sourceUrl = quote.sourceUrl;
          row.inputImages += normalizedImageUsage.inputImages;
          row.outputImages += normalizedImageUsage.outputTiers.length;
          if (Number.isSafeInteger(normalizedImageUsage.outputTokens) && normalizedImageUsage.outputTokens! > 0) {
            row.outputTokens += normalizedImageUsage.outputTokens!;
          }
          row.unpricedImages += quote?.unpricedImages ?? normalizedImageUsage.outputTiers.length;
          if (quote?.currency === 'CNY') row.costCny += quote.cost;
          if (quote?.currency === 'USD') row.costUsd += quote.cost;
          imageModelMap.set(imgKey, row);
        }
      }

      let finalCostUsd = u.cost;
      let finalCostCny = 0;
      let currency: PricingCurrency = 'USD';
      let entryHasPricing = u.cost > 0;
      if (configuredRate && u.input + u.output + u.cacheRead + u.cacheWrite > 0) {
        currency = configuredRate.currency;
        const rawCost =
          (u.input * configuredRate.input +
            u.output * configuredRate.output +
            u.cacheRead * configuredRate.cacheRead +
            u.cacheWrite * configuredRate.cacheWrite) /
          1_000_000;
        if (currency === 'CNY') {
          finalCostCny = rawCost;
          finalCostUsd = 0;
        } else {
          finalCostUsd = rawCost;
          finalCostCny = 0;
        }
        entryHasPricing = true;
      }
      const normalizedUsd = finalCostUsd + finalCostCny / usdToCnyRate;

      const delta = {
        input: u.input,
        output: u.output,
        cacheRead: u.cacheRead,
        cacheWrite: u.cacheWrite,
        totalTokens: u.totalTokens,
        cost: normalizedUsd,
        costUsd: finalCostUsd,
        costCny: finalCostCny,
        turns,
        toolCalls,
      };

      threadTokens += delta.totalTokens;
      threadCost += delta.cost;
      threadCostUsd += delta.costUsd;
      threadCostCny += delta.costCny;
      if (entryHasPricing) threadHasPricing = true;
      threadTurns += delta.turns;

      const dedupeKey = entry.id ? `${entry.id}:${ts}` : '';

      // Aggregate per-project (deduplicating branched parent entries within the project)
      if (pHolder && (!dedupeKey || !pHolder.seenEntries.has(dedupeKey))) {
        if (dedupeKey) pHolder.seenEntries.add(dedupeKey);
        addToBucket(pHolder.row, delta);
        if (entryHasPricing) pHolder.row.hasPricing = true;
        if (ts > pHolder.row.lastUsedAt) pHolder.row.lastUsedAt = ts;

        if (!rec.unattributedCompaction) {
          let pm = pHolder.modelMap.get(modelKey);
          if (!pm) {
            pm = {
              ...emptyBucket(),
              key: modelKey,
              provider,
              model,
              lastUsedAt: 0,
              hasPricing: entryHasPricing,
              unpricedTokens: 0,
              isSubscription,
              currency,
              nativeCost: 0,
              pricingRate,
              officialPrice,
            };
            pHolder.modelMap.set(modelKey, pm);
          }
          if (entryHasPricing) pm.hasPricing = true;
          else pm.unpricedTokens += delta.totalTokens;
          if (pricingRate && u.totalTokens > 0) pm.pricingRate = pricingRate;
          if (configuredRate && entryHasPricing && u.totalTokens > 0) pm.currency = currency;
          addToBucket(pm, delta);
          pm.nativeCost = pm.currency === 'CNY' ? pm.costCny + pm.costUsd * usdToCnyRate : pm.cost;
          if (ts > pm.lastUsedAt) pm.lastUsedAt = ts;
        }
      }

      // Aggregate globally (deduplicating branched parent entries)
      if (!dedupeKey || !globalSeenEntries.has(dedupeKey)) {
        if (dedupeKey) globalSeenEntries.add(dedupeKey);
        addToBucket(globalTotals, delta);

        if (!rec.unattributedCompaction) {
          let gm = globalModelMap.get(modelKey);
          if (!gm) {
            gm = {
              ...emptyBucket(),
              key: modelKey,
              provider,
              model,
              lastUsedAt: 0,
              hasPricing: entryHasPricing,
              unpricedTokens: 0,
              isSubscription,
              currency,
              nativeCost: 0,
              pricingRate,
              officialPrice,
            };
            globalModelMap.set(modelKey, gm);
          }
          if (entryHasPricing) gm.hasPricing = true;
          else gm.unpricedTokens += delta.totalTokens;
          if (pricingRate && u.totalTokens > 0) gm.pricingRate = pricingRate;
          if (configuredRate && entryHasPricing && u.totalTokens > 0) gm.currency = currency;
          addToBucket(gm, delta);
          gm.nativeCost = gm.currency === 'CNY' ? gm.costCny + gm.costUsd * usdToCnyRate : gm.cost;
          if (ts > gm.lastUsedAt) gm.lastUsedAt = ts;
        }
      }
    }

    if (threadTokens > 0 || threadTurns > 0) {
      activeThreadCount += 1;
      if (pHolder) {
        pHolder.row.activeThreadCount += 1;
        pHolder.threads.push({
          threadId: thread.id,
          title: thread.title,
          totalTokens: threadTokens,
          cost: threadCost,
          costUsd: threadCostUsd,
          costCny: threadCostCny,
          hasPricing: threadHasPricing,
          turns: threadTurns,
          updatedAt: thread.updatedAt,
        });
      }
    }
  }

  const byModel = Array.from(globalModelMap.values()).filter((m) => m.totalTokens > 0).sort(
    (a, b) => b.totalTokens - a.totalTokens || b.cost - a.cost
  );

  const byProject: ProjectUsageRow[] = Array.from(projectMap.values())
    .map(({ row, modelMap, threads }) => ({
      ...row,
      models: Array.from(modelMap.values()).filter((m) => m.totalTokens > 0).sort((a, b) => b.totalTokens - a.totalTokens),
      topThreads: threads.sort((a, b) => b.totalTokens - a.totalTokens).slice(0, 8),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.threadCount - a.threadCount);

  return {
    range,
    generatedAt: Date.now(),
    totals: {
      ...globalTotals,
      projectCount: snapshot.projects.length,
      activeProjectCount: byProject.filter((p) => p.totalTokens > 0 || p.turns > 0).length,
      threadCount: snapshot.threads.length,
      activeThreadCount,
      modelCount: new Set(byModel.map((row) => row.model.toLowerCase())).size,
    },
    byModel,
    byImageModel: consolidateUnrecordedImageRows(imageModelMap),
    byProject,
  };
}

function normalizeResetEpochMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 10_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function formatWindowLabel(windowMinutes?: number, fallback = '配额窗口'): string {
  if (!windowMinutes || windowMinutes <= 0) return fallback;
  if (windowMinutes >= 1440 && windowMinutes % 1440 === 0) {
    const days = windowMinutes / 1440;
    return days === 7 ? '7 天周额度' : `${days} 天周期`;
  }
  if (windowMinutes >= 60 && windowMinutes % 60 === 0) {
    return `${windowMinutes / 60} 小时窗口`;
  }
  return `${windowMinutes} 分钟窗口`;
}

function parseCodexRateLimitObject(
  rl: any
): { windows: CliQuotaWindow[]; planLabel?: string; creditsLabel?: string } | null {
  if (!rl || typeof rl !== 'object') return null;
  const windows: CliQuotaWindow[] = [];

  const pushWindow = (raw: any, id: string, fallbackLabel: string) => {
    if (!raw || typeof raw !== 'object') return;
    const usedRaw = raw.usedPercent ?? raw.used_percent;
    if (typeof usedRaw !== 'number' || !Number.isFinite(usedRaw)) return;
    const usedPercent = Math.max(0, Math.min(100, Math.round(usedRaw)));
    const remainingPercent = Math.max(0, Math.min(100, 100 - usedPercent));
    const windowMinutes =
      typeof raw.windowDurationMins === 'number'
        ? raw.windowDurationMins
        : typeof raw.window_minutes === 'number'
          ? raw.window_minutes
          : undefined;
    const resetsAt = normalizeResetEpochMs(raw.resetsAt ?? raw.resets_at);
    windows.push({
      id,
      label: formatWindowLabel(windowMinutes, fallbackLabel),
      usedPercent,
      remainingPercent,
      windowMinutes,
      resetsAt,
    });
  };

  pushWindow(rl.primary, 'primary', '5 小时窗口');
  pushWindow(rl.secondary, 'secondary', '7 天周额度');

  if (windows.length === 0) return null;

  const rawPlan = rl.planType ?? rl.plan_type;
  const planLabel = typeof rawPlan === 'string' && rawPlan.trim() ? rawPlan.trim().toUpperCase() : undefined;

  let creditsLabel: string | undefined;
  const credits = rl.credits;
  if (credits && typeof credits === 'object') {
    if (credits.unlimited) {
      creditsLabel = 'Credits：无限制';
    } else if (credits.balance !== undefined && credits.balance !== null && String(credits.balance).trim()) {
      creditsLabel = `Credits 余额：${String(credits.balance)}`;
    } else if (credits.hasCredits === false || credits.has_credits === false) {
      creditsLabel = '未开启额外 Credits';
    }
  }

  return { windows, planLabel, creditsLabel };
}

function readLatestCodexSessionRateLimits(forceRefresh = false): {
  rateLimits: any;
  updatedAt: number;
} | null {
  if (!forceRefresh && cachedCodexQuotaSnap && Date.now() - cachedCodexQuotaSnap.checkedAt < 30_000) {
    return cachedCodexQuotaSnap.value;
  }
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  const sessionsDir = path.join(codexHome, 'sessions');
  if (!fs.existsSync(sessionsDir)) {
    cachedCodexQuotaSnap = { checkedAt: Date.now(), value: null };
    return null;
  }

  const candidates: Array<{ filePath: string; mtimeMs: number }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        try {
          const st = fs.statSync(full);
          candidates.push({ filePath: full, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  };
  walk(sessionsDir, 0);
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const cand of candidates.slice(0, 8)) {
    try {
      const raw = fs.readFileSync(cand.filePath, 'utf-8');
      const lines = raw.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim();
        if (!line || !line.includes('rate_limits')) continue;
        try {
          const obj = JSON.parse(line);
          const payload = obj?.payload ?? obj;
          const rl =
            payload?.rate_limits ??
            payload?.info?.rate_limits ??
            obj?.rate_limits ??
            null;
          if (rl && typeof rl === 'object' && (rl.primary || rl.secondary)) {
            const ts = normalizeResetEpochMs(obj?.timestamp) ?? cand.mtimeMs;
            const found = { rateLimits: rl, updatedAt: ts };
            cachedCodexQuotaSnap = { checkedAt: Date.now(), value: found };
            return found;
          }
        } catch {
          // skip malformed line
        }
      }
    } catch {
      // skip unreadable file
    }
  }
  cachedCodexQuotaSnap = { checkedAt: Date.now(), value: null };
  return null;
}

export function collectCliQuotas(
  store: AppStore,
  codexLive?: { rateLimits: any; updatedAt: number; source: 'live' | 'cached'; error?: string } | null,
  options?: { forceRefresh?: boolean }
): CliQuotaItem[] {
  const providers = store.getSettings().cliProviders ?? [];
  const enabledProviders = providers.filter((p) => p.enabled);
  const targetList = enabledProviders.length > 0 ? enabledProviders : providers;

  return targetList.map((p) => {
    const preset = p.presetId || p.id;
    if (preset === 'codex' || p.protocol === 'codex-app-server') {
      const liveParsed =
        codexLive?.source === 'live' && codexLive.rateLimits
          ? parseCodexRateLimitObject(codexLive.rateLimits)
          : null;
      if (liveParsed) {
        return {
          engineId: p.id,
          presetId: preset,
          displayName: p.displayName || 'Codex',
          status: 'available',
          sourceLabel: '实时 RPC 查询',
          planLabel: liveParsed.planLabel,
          creditsLabel: liveParsed.creditsLabel,
          updatedAt: codexLive?.updatedAt,
          windows: liveParsed.windows,
        };
      }

      const cachedParsed = codexLive?.rateLimits
        ? parseCodexRateLimitObject(codexLive.rateLimits)
        : null;
      const fromFile = readLatestCodexSessionRateLimits(Boolean(options?.forceRefresh));
      const fileParsed = fromFile ? parseCodexRateLimitObject(fromFile.rateLimits) : null;

      const useFile =
        Boolean(fileParsed) &&
        (!cachedParsed || (fromFile?.updatedAt ?? 0) >= (codexLive?.updatedAt ?? 0));
      const fallbackParsed = useFile ? fileParsed : cachedParsed;
      if (fallbackParsed) {
        return {
          engineId: p.id,
          presetId: preset,
          displayName: p.displayName || 'Codex',
          status: 'available',
          sourceLabel: useFile ? '最近 Codex 会话快照' : '当前会话缓存',
          planLabel: fallbackParsed.planLabel,
          creditsLabel: fallbackParsed.creditsLabel,
          updatedAt: useFile ? fromFile?.updatedAt : codexLive?.updatedAt,
          windows: fallbackParsed.windows,
          ...(codexLive?.error ? { syncError: codexLive.error } : {}),
        };
      }
      return {
        engineId: p.id,
        presetId: preset,
        displayName: p.displayName || 'Codex',
        status: 'waiting',
        windows: [],
        note: codexLive?.error
          ? '实时查询未能完成，发起一次 Codex 对话后将自动同步 5 小时与 7 天剩余额度。'
          : '发起一次 Codex 对话后将自动同步 5 小时与 7 天剩余额度。',
        ...(codexLive?.error ? { syncError: codexLive.error } : {}),
      };
    }

    if (preset === 'agy') {
      return {
        engineId: p.id,
        presetId: preset,
        displayName: p.displayName || 'Antigravity',
        status: 'unsupported',
        windows: [],
        note: 'Antigravity ACP 协议暂未向第三方客户端公开云端剩余配额接口；本机 Token 消耗已在下方汇总。',
      };
    }

    if (preset === 'pi' || p.protocol === 'pi-rpc') {
      return {
        engineId: p.id,
        presetId: preset,
        displayName: p.displayName || 'Pi',
        status: 'unsupported',
        windows: [],
        note: 'API Key 按量计费模型不通过对话接口返回账户余额；下方可查看本机累计 Token 与折算费用。',
      };
    }

    return {
      engineId: p.id,
      presetId: preset,
      displayName: p.displayName || p.id,
      status: 'unsupported',
      windows: [],
      note: '该 CLI 当前未公开标准剩余额度查询接口，下方按会话记录统计本机用量。',
    };
  });
}
