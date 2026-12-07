import type { AppSettings, PricingCurrency } from './types/pi';

type UsageDisplaySettings = Pick<AppSettings, 'usageDisplayCurrency' | 'usdToCnyRate'>;

export function resolveUsageDisplay(settings?: UsageDisplaySettings) {
  const rate = Number(settings?.usdToCnyRate);
  return {
    displayCurrency: settings?.usageDisplayCurrency ?? 'CNY',
    usdToCnyRate: Number.isFinite(rate) && rate > 0 ? rate : 7.25,
  };
}

export function formatMoney(amount: number, currency: PricingCurrency): string {
  const sym = currency === 'CNY' ? '¥' : '$';
  if (!amount || amount <= 0) return `${sym}0.00`;
  if (amount < 0.0001) return `<${sym}0.0001`;
  if (amount < 0.01) return `${sym}${amount.toFixed(4)}`;
  if (amount < 1) return `${sym}${amount.toFixed(3)}`;
  return `${sym}${amount.toFixed(2)}`;
}

export function convertBucketCost(
  costUsd: number,
  costCny: number,
  displayCurrency: PricingCurrency,
  usdToCnyRate: number,
): number {
  return displayCurrency === 'CNY'
    ? costCny + costUsd * usdToCnyRate
    : costUsd + costCny / usdToCnyRate;
}

export function formatSessionCost(costUsd: number | undefined, settings?: UsageDisplaySettings): string | null {
  if (costUsd == null || !Number.isFinite(costUsd)) return null;
  const { displayCurrency, usdToCnyRate } = resolveUsageDisplay(settings);
  return formatMoney(convertBucketCost(costUsd, 0, displayCurrency, usdToCnyRate), displayCurrency);
}
