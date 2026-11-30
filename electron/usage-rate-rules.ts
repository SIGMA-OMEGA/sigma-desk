import type {
  ImageModelPriceRate,
  OfficialImagePrice,
  OfficialModelPrice,
  OfficialPriceTier,
  PricingCurrency,
} from './types';

export interface ImageUsage {
  apiHost: string;
  inputImages: number;
  outputTiers: Array<'1K' | '2K' | '4K' | null>;
  inputTextTokens?: number;
  inputImageTokens?: number;
  outputTokens?: number;
}

export function qwenImageTier(width?: number, height?: number): '1K' | '2K' | null {
  return width && height ? (width * height <= 2_250_000 ? '1K' : '2K') : null;
}

export function qwenPngTier(base64: unknown): '1K' | '2K' | null {
  if (typeof base64 !== 'string') return null;
  const header = Buffer.from(base64.slice(0, 32), 'base64');
  if (header.length < 24 || header.toString('ascii', 12, 16) !== 'IHDR') return null;
  return qwenImageTier(header.readUInt32BE(16), header.readUInt32BE(20));
}

export function isModelPriceOverride(rate?: {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  explicitZero?: boolean;
}): boolean {
  return Boolean(
    rate &&
      (rate.explicitZero ||
        [rate.input, rate.output, rate.cacheRead, rate.cacheWrite].some(
          (amount) => typeof amount === 'number' && Number.isFinite(amount) && amount > 0
        ))
  );
}

export function isImagePriceOverride(rate?: ImageModelPriceRate): boolean {
  return Boolean(
    rate &&
      (rate.explicitZero ||
        (typeof rate.perImage === 'number' && Number.isFinite(rate.perImage) && rate.perImage > 0) ||
        (typeof rate.inputImage === 'number' &&
          Number.isFinite(rate.inputImage) &&
          rate.inputImage > 0))
  );
}

const DEEPSEEK_API = 'api.deepseek.com';
export const DEEPSEEK_PRICE_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/';
const peak = (input: number, output: number, cacheRead: number): OfficialPriceTier => ({
  maxInputTokens: null,
  input,
  output,
  cacheRead,
  cacheWrite: null,
});
const deepseekPrices: Record<string, [OfficialPriceTier, OfficialPriceTier]> = {
  'deepseek-flash': [peak(2, 8, 0.04), peak(1, 4, 0.02)],
  'deepseek-v4-pro': [peak(9, 27, 0.3), peak(4.5, 13.5, 0.15)],
};

export function publishedDeepSeekPrice(
  apiHost: string | undefined,
  model: string
): OfficialModelPrice | undefined {
  if (apiHost !== DEEPSEEK_API) return;
  const id = model.toLowerCase();
  const prices =
    deepseekPrices[
      id === 'deepseek-v4-flash' || id === 'deepseek-v4-flash-vision-exp' ? 'deepseek-flash' : id
    ];
  if (!prices) return;
  return {
    apiHost,
    sourceUrl: DEEPSEEK_PRICE_URL,
    fetchedAt: Date.parse('2026-11-29T00:00:00+08:00'),
    currency: 'CNY',
    tiers: [prices[0]],
    offPeakTiers: [prices[1]],
  };
}

// 国办发明电〔2025〕7号 and 〔2026〕10号. Weekends are always off-peak.
const CHINA_HOLIDAYS: Record<number, [number, number][]> = {
  2026: [
    [101, 103],
    [215, 223],
    [404, 406],
    [501, 505],
    [619, 621],
    [925, 927],
    [1001, 1007],
  ],
  2027: [
    [101, 103],
    [205, 213],
    [403, 405],
    [501, 505],
    [609, 609],
    [915, 915],
    [1001, 1007],
  ],
};

export function officialPriceTiers(price: OfficialModelPrice, timestamp: number): OfficialPriceTier[] {
  if (!price.offPeakTiers?.length) return price.tiers;
  if (!(timestamp > 0)) return price.tiers;
  const china = new Date(timestamp + 8 * 60 * 60 * 1000);
  const weekday = china.getUTCDay();
  const minute = china.getUTCHours() * 60 + china.getUTCMinutes();
  const peakTime = (minute >= 540 && minute < 720) || (minute >= 840 && minute < 1080);
  if (!weekday || weekday === 6 || !peakTime) return price.offPeakTiers;
  const holidays = CHINA_HOLIDAYS[china.getUTCFullYear()];
  if (!holidays) return price.tiers;
  const date = (china.getUTCMonth() + 1) * 100 + china.getUTCDate();
  return holidays.some(([start, end]) => date >= start && date <= end)
    ? price.offPeakTiers
    : price.tiers;
}

/** Picks the right prompt-length tier, falling back to the highest tier if input exceeds last bound. */
export function selectTierForInputTokens(
  tiers: OfficialPriceTier[],
  inputTokens: number
): OfficialPriceTier | undefined {
  if (!tiers.length) return undefined;
  const matched = tiers.find(
    (tier) => tier.maxInputTokens === null || inputTokens <= tier.maxInputTokens
  );
  return matched ?? tiers[tiers.length - 1];
}

const QWEN_IMAGE_PRICE_URL = 'https://help.aliyun.com/zh/model-studio/model-pricing';
const MINIMAX_CN_PRICE_URL = 'https://platform.minimax.cn/docs/pricing/overview#图片生成';
const MINIMAX_GLOBAL_PRICE_URL = 'https://platform.minimax.io/docs/pricing/overview#image-generation';
const OPENAI_PRICE_URL = 'https://openai.com/api/pricing/';

export interface ImageQuoteResult {
  cost: number;
  currency: PricingCurrency;
  sourceUrl?: string;
  unpricedImages: number;
  billingMode: 'per-image' | 'per-token';
}

export function imagePrice(
  model: string,
  usage: ImageUsage,
  manualOverride?: ImageModelPriceRate,
  savedOfficial?: OfficialImagePrice
): ImageQuoteResult | undefined {
  const outCount = usage.outputTiers.length;
  // 1. User manual per-image override (highest priority)
  if (isImagePriceOverride(manualOverride) && manualOverride) {
    const perImg = Math.max(0, Number(manualOverride.perImage) || 0);
    const inImg = Math.max(0, Number(manualOverride.inputImage) || 0);
    return {
      cost: outCount * perImg + usage.inputImages * inImg,
      currency: manualOverride.currency === 'USD' ? 'USD' : 'CNY',
      unpricedImages: 0,
      billingMode: 'per-image',
    };
  }

  // 2. Saved official image pricing fetched via "更新官网单价"
  if (savedOfficial && (!usage.apiHost || !savedOfficial.apiHost || savedOfficial.apiHost === usage.apiHost)) {
    if (savedOfficial.billingMode === 'per-token') {
      const count = (v?: number) => (Number.isSafeInteger(v) && v! >= 0 ? v : undefined);
      const inputText = count(usage.inputTextTokens);
      const inputImage = count(usage.inputImageTokens);
      const output = count(usage.outputTokens);
      if (
        output !== undefined &&
        output > 0 &&
        typeof savedOfficial.outputImagePerM === 'number'
      ) {
        const cost =
          ((inputText ?? 0) * (savedOfficial.inputTextPerM ?? 0) +
            (inputImage ?? 0) * (savedOfficial.inputImagePerM ?? 0) +
            output * savedOfficial.outputImagePerM) /
          1_000_000;
        return {
          cost,
          currency: savedOfficial.currency,
          sourceUrl: savedOfficial.sourceUrl,
          unpricedImages: 0,
          billingMode: 'per-token',
        };
      }
      if (typeof savedOfficial.perImage === 'number' && savedOfficial.perImage >= 0) {
        return {
          cost: outCount * savedOfficial.perImage + usage.inputImages * (savedOfficial.inputImage ?? 0),
          currency: savedOfficial.currency,
          sourceUrl: savedOfficial.sourceUrl,
          unpricedImages: 0,
          billingMode: 'per-image',
        };
      }
    } else {
      let cost = usage.inputImages * (savedOfficial.inputImage ?? 0);
      let unpriced = 0;
      for (const tier of usage.outputTiers) {
        const tierPrice =
          tier === '4K'
            ? savedOfficial.tier4K ?? savedOfficial.perImage
            : tier === '2K'
              ? savedOfficial.tier2K ?? savedOfficial.perImage
              : tier === '1K'
                ? savedOfficial.tier1K ?? savedOfficial.perImage
                : savedOfficial.perImage ?? savedOfficial.tier1K;
        if (typeof tierPrice === 'number' && Number.isFinite(tierPrice)) {
          cost += tierPrice;
        } else {
          unpriced += 1;
        }
      }
      return {
        cost,
        currency: savedOfficial.currency,
        sourceUrl: savedOfficial.sourceUrl,
        unpricedImages: unpriced,
        billingMode: 'per-image',
      };
    }
  }

  // 3. Built-in published official image rates (handles both new and legacy turns without empty-host dead ends)
  const id = model.toLowerCase();
  const host = usage.apiHost.toLowerCase();

  if (id === 'minimax-h3-image' || id === 'minimax-h3-image-highspeed' || id === 'minimax-image') {
    const global = host === 'api.minimax.io';
    const domestic = !host || /^api\.(?:minimax\.cn|minimaxi\.com)$/.test(host);
    if (!domestic && !global) return;
    const isHighspeed = id.includes('highspeed');
    const count = (value?: number) =>
      Number.isSafeInteger(value) && value! >= 0 ? value : undefined;
    const inputText = count(usage.inputTextTokens);
    const inputImage = count(usage.inputImageTokens);
    const output = count(usage.outputTokens);
    const rate = domestic ? [15, 10, 25] : [2.3, 1.5, 3.8];
    const hasExactTokens = output !== undefined && output > 0;
    if (hasExactTokens) {
      return {
        cost:
          ((inputText ?? 0) * rate[0] +
            (inputImage ?? 0) * rate[1] +
            output * rate[2]) /
          1_000_000,
        currency: domestic ? 'CNY' : 'USD',
        sourceUrl: domestic ? MINIMAX_CN_PRICE_URL : MINIMAX_GLOBAL_PRICE_URL,
        unpricedImages: 0,
        billingMode: 'per-token',
      };
    }
    // Legacy turn without token counts: estimate using MiniMax standard per-image rate (~¥0.25 / ¥0.18)
    const estPerImage = domestic ? (isHighspeed ? 0.18 : 0.25) : isHighspeed ? 0.025 : 0.035;
    return {
      cost: outCount * estPerImage,
      currency: domestic ? 'CNY' : 'USD',
      sourceUrl: domestic ? MINIMAX_CN_PRICE_URL : MINIMAX_GLOBAL_PRICE_URL,
      unpricedImages: 0,
      billingMode: 'per-image',
    };
  }

  if (id === 'image-01' || id === 'image-01-live') {
    const global = host === 'api.minimax.io';
    return {
      cost: outCount * (global ? 0.0035 : 0.025),
      currency: global ? 'USD' : 'CNY',
      sourceUrl: global ? MINIMAX_GLOBAL_PRICE_URL : MINIMAX_CN_PRICE_URL,
      unpricedImages: 0,
      billingMode: 'per-image',
    };
  }

  if (/^qwen-image-(?:3\.0(?:-pro)?|2\.0(?:-pro)?|plus|max)$/i.test(id)) {
    const singapore =
      host === 'dashscope-intl.aliyuncs.com' ||
      host.endsWith('.ap-southeast-1.maas.aliyuncs.com');
    const beijing =
      !host ||
      host === 'dashscope.aliyuncs.com' ||
      host.endsWith('.cn-beijing.maas.aliyuncs.com');
    if (host.startsWith('token-plan.') || (!beijing && !singapore)) return;
    const pro = id.endsWith('-pro') || id.endsWith('-max');
    const inputRate = singapore ? 0.022483 : 0.02;
    const standardRate = singapore ? 0.224826 : 0.18;
    const pro1kRate = singapore ? 0.299768 : 0.25;
    const pro2kRate = singapore ? 0.562065 : 0.5;
    let cost = usage.inputImages * inputRate;
    for (const tier of usage.outputTiers) {
      cost += pro ? (tier === '2K' || tier === '4K' ? pro2kRate : pro1kRate) : standardRate;
    }
    return {
      cost,
      currency: 'CNY',
      sourceUrl: QWEN_IMAGE_PRICE_URL,
      unpricedImages: 0,
      billingMode: 'per-image',
    };
  }

  if (id === 'gpt-image-1' || id === 'dall-e-3') {
    return {
      cost: outCount * 0.04,
      currency: 'USD',
      sourceUrl: OPENAI_PRICE_URL,
      unpricedImages: 0,
      billingMode: 'per-image',
    };
  }

  return undefined;
}
