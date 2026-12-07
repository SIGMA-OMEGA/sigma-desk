import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/usage-display.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { formatSessionCost, convertBucketCost, resolveUsageDisplay } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('context cost follows settings in both directions without rewriting the original USD amount', () => {
  const costUsd = 0.5;
  const settings = { usageDisplayCurrency: 'CNY', usdToCnyRate: 7.2 };
  assert.equal(formatSessionCost(costUsd, settings), '¥3.60');
  assert.equal(formatSessionCost(costUsd, { ...settings, usageDisplayCurrency: 'USD' }), '$0.500');
  assert.equal(formatSessionCost(costUsd, { ...settings, usdToCnyRate: 8 }), '¥4.00');
  assert.equal(formatSessionCost(costUsd), '¥3.63');
});

test('usage stats preserve native buckets, use a safe default rate, and do not invent missing costs', () => {
  assert.deepEqual(resolveUsageDisplay({ usdToCnyRate: 0 }), { displayCurrency: 'CNY', usdToCnyRate: 7.25 });
  assert.equal(convertBucketCost(2, 14, 'CNY', 7), 28);
  assert.equal(convertBucketCost(2, 14, 'USD', 7), 4);
  assert.equal(formatSessionCost(undefined), null);
  assert.equal(formatSessionCost(0), '¥0.00');
});
