import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';

const { outputFiles } = buildSync({
  stdin: {
    contents: "export * from './electron/pi-rpc'; export * from './src/compaction-status';",
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const mod = { exports: {} };
new Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
const { PiRpcManager, compactionStatus } = mod.exports;

test('only the latest idle reply can continue, including after a compaction marker', () => {
  const answer = { role: 'assistant', id: 'a', truncation: 'text' };
  const rt = { messages: [answer, { role: 'compaction' }] };
  assert.equal(compactionStatus(rt).continueId, 'a');
  for (const override of [{isStreaming:true}, {isCompacting:true}, {pendingDialogs:[{}]},
    {messages:[answer, {role:'user'}]}, {messages:[{...answer, truncation:'tool'}]}]) {
    assert.equal(compactionStatus({ ...rt, ...override }).continueId, undefined);
  }
});

test('Pi waits for preflight compression without retrying or delaying other RPCs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const manager = new PiRpcManager({}, () => {}, () => {});
  const rt = {
    proc: { exitCode: null, stdin: { writable: true, write: line => calls.push(JSON.parse(line)) } },
    pending: new Map(), reqSeq: 0,
  };
  const send = type => manager.sendCommandInternal(rt, { type }, 30_000);
  const emit = (type, extra) => manager.handleStdoutRecord(rt, JSON.stringify({ type, ...extra }));
  const result = send('prompt');
  const other = assert.rejects(send('get_state'), /超时/);
  t.mock.timers.tick(29_000);
  emit('compaction_start');
  t.mock.timers.tick(120_000);
  await other;
  assert.equal(rt.pending.size, 1);
  emit('compaction_end');
  t.mock.timers.tick(2000);
  emit('response', { id: calls[0].id, success: true, data: 'accepted' });
  assert.equal(await result, 'accepted');
  assert.equal(calls.filter(c => c.type === 'prompt').length, 1);
  const failed = assert.rejects(send('prompt'), /发送确认/);
  emit('compaction_start');
  emit('compaction_end', { aborted: true });
  t.mock.timers.tick(30_001);
  await failed;
  assert.equal(rt.pending.size, 0);
  const manual = send('compact');
  emit('compaction_start');
  t.mock.timers.tick(20 * 60_000);
  emit('extension_ui_request', { method: 'setStatus', statusKey: 'sigma-compaction', statusText: '第 2 段' });
  t.mock.timers.tick(20 * 60_000);
  emit('compaction_end');
  emit('response', { id: calls.at(-1).id, success: true, data: 'done' });
  assert.equal(await manual, 'done');
});

test('compression replaces thinking, and context warning uses live context rather than cumulative usage', () => {
  const rt = {
    isStreaming: true, isCompacting: true, messages: [{ role: 'user' }],
    currentModel: { provider: 'sigma-local-llama', contextWindow: 32768 },
    stats: { tokens: { total: 1100000 }, contextUsage: { tokens: 39106 } },
  };
  assert.equal(compactionStatus(rt).waiting, false);
  assert.equal(compactionStatus(rt).standalone, true);
  assert.equal(compactionStatus({ ...rt, isCompacting: false }).waiting, true);
  rt.messages.push({ role: 'assistant', id: 'reply', isStreaming: true });
  assert.equal(compactionStatus(rt).inlineId, 'reply');
  assert.equal(compactionStatus(rt).standalone, false);
  rt.isStreaming = rt.isCompacting = false;
  assert.match(compactionStatus(rt).warning, /新建聊天/);
  rt.currentModel.provider = 'cloud';
  assert.match(compactionStatus(rt).warning, /新建聊天/);
  rt.stats.contextUsage.tokens = 3000;
  assert.equal(compactionStatus(rt).warning, undefined);
});
