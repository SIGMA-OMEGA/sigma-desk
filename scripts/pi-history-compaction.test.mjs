import assert from 'node:assert/strict';
import test from 'node:test';
import { compactLongHistory, packHistory } from '../electron/pi-history-compaction.mjs';
import registerCore from '../electron/pi-desk-core-extension.mjs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

function fixture() {
  const controller = new AbortController();
  const calls = [];
  const event = {
    signal: controller.signal, reason: 'threshold', customInstructions: '保留更正',
    preparation: {
      previousSummary: '原始目标',
      firstKeptEntryId: 'recent', tokensBefore: 39106,
      messagesToSummarize: [
        { role: 'user', content: '甲'.repeat(500) },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'private' }, { type: 'toolCall', name: 'edit', arguments: { path: 'x' } }] },
        { role: 'toolResult', toolName: 'edit', content: [{ type: 'text', text: '成功' }, { type: 'image', data: 'secret' }] },
        { role: 'user', content: '后续更正' + '乙'.repeat(500) },
      ],
      turnPrefixMessages: [{ role: 'user', content: '未完成请求' }],
      fileOps: { edited: ['x'], read: ['x', 'y'] },
    },
  };
  const ctx = {
    model: { contextWindow: 4096, maxTokens: 512, provider: 'sigma-local-llama',
      baseUrl: 'http://127.0.0.1:8080/v1', api: 'openai-completions', id: 'qwen3-1.7b' },
    modelRegistry: {
      async complete(model, request, options) {
        assert.equal(model, ctx.model);
        assert.equal(options.signal, controller.signal);
        assert.ok(options.maxTokens <= model.maxTokens);
        const text = request.messages[0].content;
        assert.ok(request.systemPrompt.includes(event.customInstructions));
        assert.doesNotMatch(text, /总结历史片段|控制在|保留更正/);
        calls.push(text);
        return { content: [{ type: 'text', text: '摘要' + calls.length }], stopReason: 'stop',
          usage: { totalTokens: 12, cost: { total: 1 } } };
      },
    },
    abort: () => controller.abort(), ui: { notify() {} },
  };
  return { calls, ctx, controller, event };
}

test('long history merges in order, keeps Pi boundary and aggregates all requests', async () => {
  const { calls, ctx, event } = fixture();
  const { compaction } = await compactLongHistory(event, ctx, () => true);
  assert.equal(calls.length, 3);
  assert.match(calls[0], /原始目标.*edit.*成功/s);
  assert.doesNotMatch(calls.join(''), /private|secret/);
  assert.match(calls[1], /后续更正.*未完成请求/s);
  assert.match(calls[2], /摘要1.*摘要2/s);
  assert.equal(compaction.firstKeptEntryId, 'recent');
  assert.deepEqual(compaction.details, { readFiles: ['y'], modifiedFiles: ['x'], segments: 2 });
  assert.equal(compaction.usage.totalTokens, 36);
  assert.equal(compaction.usage.cost.total, 3);
});

test('one opt-in policy covers all providers and sizes; no opt-in always leaves Pi in charge', async () => {
  for (const [provider, id, baseUrl] of [
    ['sigma-local-llama', 'qwen3-1.7b', 'http://127.0.0.1:8080/v1'],
    ['sigma-local-ollama', 'mixtral-8x7b', 'http://127.0.0.1:11434/v1'],
    ['custom', 'private-model', 'http://192.168.1.1/v1'],
    ['cloud', 'some-model', 'https://gateway.example.com/v1'],
  ]) {
    const { ctx, event, calls } = fixture();
    Object.assign(ctx.model, { provider, id, baseUrl });
    assert.equal(await compactLongHistory(event, ctx), undefined);
    assert.equal(await compactLongHistory(event, ctx, () => false), undefined);
    assert.equal(await compactLongHistory(event, ctx, () => { throw Error('offline'); }), undefined);
    assert.equal(calls.length, 0);
    const result = await compactLongHistory(event, ctx, () => true);
    assert.equal(result.compaction.details.segments, 2);
    assert.equal(calls.length, 3);
  }
});

test('changing models while checking the switch never sends history to the new model', async () => {
  const { event, ctx, calls } = fixture();
  assert.equal(await compactLongHistory(event, ctx, () => {
    ctx.model = { ...ctx.model, provider: 'other' };
    return true;
  }), undefined);
  assert.equal(calls.length, 0);
});

test('registered extension reads live opt-in from the authenticated Desk bridge, falls back to Pi', async t => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../electron/desk-bridge.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', write: false,
  });
  const module = { exports: {} };
  new Function('module', 'require', outputFiles[0].text)(module, createRequire(import.meta.url));
  let settings = {};
  const bridge = new module.exports.DeskBridgeServer({ getSettings: () => settings });
  const { url, token } = await bridge.start();
  const original = process.env;
  process.env = { ...original, PI_DESK_BRIDGE_URL: url, PI_DESK_BRIDGE_TOKEN: token };
  t.after(() => { process.env = original; bridge.stop(); });
  const handlers = {};
  registerCore({ on: (name, fn) => { handlers[name] = fn; }, registerTool() {} });
  const { ctx, event, calls } = fixture();
  settings = { enhancedCloudCompaction: true };
  const compact = handlers.session_before_compact;
  assert.equal(await compact(event, ctx), undefined);
  assert.equal(calls.length, 0);
  settings = { enhancedCompaction: true };
  assert.equal((await compact(event, ctx)).compaction.details.segments, 2);
  assert.equal(calls.length, 3);
  assert.equal(handlers.before_provider_request, undefined);
  settings = { enhancedCompaction: false };
  assert.equal(await compact({ ...event, reason: 'manual' }, ctx), undefined);
  settings = { enhancedCompaction: true };
  process.env.PI_DESK_BRIDGE_TOKEN = 'wrong';
  assert.equal(await compact(event, ctx), undefined);
  assert.equal(calls.length, 3);
});

test('short history stays native, huge single lines split without corrupting Unicode', async () => {
  const { calls, ctx, event } = fixture();
  ctx.model.contextWindow = 32768;
  assert.equal(await compactLongHistory(event, ctx, () => true), undefined);
  assert.equal(calls.length, 0);
  const text = '🧩文本'.repeat(8000);
  const pieces = packHistory([text], 1001);
  assert.ok(pieces.every(p => Buffer.byteLength(p) <= 1001));
  assert.equal(pieces.join(''), text);
});

test('verbatim requests survive a lossy merge, in correction order and within budget', async () => {
  const { ctx, event } = fixture();
  event.preparation.messagesToSummarize.unshift({ role: 'user', content: '项目代号青松' });
  event.preparation.turnPrefixMessages.push({ role: 'user', content: [{ type: 'text', text: '改为月报.xlsx' }] });
  const { compaction } = await compactLongHistory(event, ctx, () => true);
  assert.match(compaction.summary, /历史用户原话.*项目代号青松.*未完成请求.*改为月报\.xlsx/s);
  assert.doesNotMatch(compaction.summary, /甲{100}/);
});

test('multiple merge levels stay bounded and report real progress', async () => {
  const { ctx, event, calls } = fixture();
  const progress = [];
  ctx.ui.setStatus = (_, text) => progress.push(text);
  event.preparation.messagesToSummarize = Array.from({ length: 9 }, () => ({ role: 'user', content: '甲'.repeat(600) }));
  const complete = ctx.modelRegistry.complete;
  ctx.modelRegistry.complete = async (...args) => {
    const result = await complete(...args);
    result.content[0].text += '文'.repeat(120);
    return result;
  };
  const { compaction } = await compactLongHistory(event, ctx, () => true);
  assert.equal(compaction.details.segments, 9);
  assert.equal(calls.length, 12);
  assert.match(progress[0], /1\/9/);
  assert.match(progress.at(-2), /合并摘要/);
  assert.equal(progress.at(-1), undefined);
  assert.ok(calls.every(text => Buffer.byteLength(text) < 3000));
});

test('failed, truncated or cancelled chunks never commit a partial summary', async () => {
  for (const mode of ['error', 'length', 'cancel']) {
    const { ctx, event, controller, calls } = fixture();
    const complete = ctx.modelRegistry.complete;
    ctx.modelRegistry.complete = async (...args) => {
      const result = await complete(...args);
      if (calls.length === 2) {
        if (mode === 'error') throw new Error('offline');
        if (mode === 'cancel') controller.abort();
        if (mode === 'length') result.stopReason = 'length';
      }
      return result;
    };
    assert.deepEqual(await compactLongHistory(event, ctx, () => true), { cancel: true });
    assert.equal(calls.length, 2);
    assert.ok(controller.signal.aborted);
  }
});
