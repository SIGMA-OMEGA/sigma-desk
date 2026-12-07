import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/pi-message-map.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
  bundle: true,
  packages: 'external',
});
const { mapPiAgentMessagesToUI } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const user = (text, timestamp) => ({
  role: 'user',
  content: [{ type: 'text', text }],
  timestamp,
});
const assistantTool = (id, timestamp) => ({
  role: 'assistant',
  stopReason: 'toolUse',
  model: 'qwen4-max',
  content: [{ type: 'toolCall', id, name: 'bash', arguments: { command: 'ls' } }],
  timestamp,
});
const assistantAnswer = (text, timestamp) => ({
  role: 'assistant',
  stopReason: 'stop',
  model: 'qwen4-max',
  content: [
    { type: 'toolCall', id: 't1', name: 'bash', arguments: {} },
    { type: 'text', text },
  ],
  timestamp,
});
const emptyTail = (stopReason, errorMessage, timestamp) => ({
  role: 'assistant',
  stopReason,
  errorMessage,
  model: 'qwen-image-3.0',
  content: [],
  timestamp,
});

test('reopening keeps the finished answer when an aborted empty tail follows', () => {
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    assistantAnswer('最终答案', 2000),
    emptyTail('aborted', 'Request aborted', 3000),
  ]);
  const assistants = messages.filter((m) => m.role === 'assistant');
  assert.equal(assistants.length, 1);
  assert.equal(assistants[0].text, '最终答案');
  assert.equal(assistants[0].isError, false);
});

test('reopening keeps the finished answer but surfaces a later provider error', () => {
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    assistantAnswer('最终答案', 2000),
    emptyTail('error', '403: Free quota exhausted', 3000),
  ]);
  const assistants = messages.filter((m) => m.role === 'assistant');
  assert.equal(assistants.length, 1);
  assert.equal(assistants[0].text, '最终答案');
  assert.equal(assistants[0].isError, true);
  assert.match(assistants[0].errorMessage, /403/);
  // The empty error tail must not relabel the turn with its own (image) model.
  assert.equal(assistants[0].modelLabel, 'qwen4-max');
});

test('tool-loop turns still merge and a later answer demotes the earlier one', () => {
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    assistantTool('t1', 2000),
    { role: 'toolResult', toolCallId: 't1', content: [{ type: 'text', text: 'ok' }] },
    assistantAnswer('第一轮答案', 3000),
    assistantAnswer('第二轮答案', 4000),
  ]);
  const assistants = messages.filter((m) => m.role === 'assistant');
  assert.equal(assistants.length, 1);
  assert.equal(assistants[0].text, '第二轮答案');
  assert.ok(assistants[0].steps.some((s) => s.kind === 'commentary' && s.text === '第一轮答案'));
  assert.equal(assistants[0].tools.length, 3);
});

test('empty error tail without a preceding tool turn stays a standalone error bubble', () => {
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: '答案' }], timestamp: 2000 },
    emptyTail('error', 'boom', 3000),
  ]);
  const assistants = messages.filter((m) => m.role === 'assistant');
  assert.equal(assistants.length, 2);
  assert.equal(assistants[0].text, '答案');
  assert.equal(assistants[1].isError, true);
});

const compression = { role: 'compactionSummary', summary: '只给模型看的摘要', timestamp: 3000 };

test('restores compaction inside a tool loop without splitting the reply or checklist', () => {
  const plan = [{ title: '检查文件', status: 'in_progress' }];
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    {
      ...assistantTool('plan', 2000),
      content: [{ type: 'toolCall', id: 'plan', name: 'update_steps', arguments: { steps: plan } }],
    },
    compression,
    assistantTool('next', 4000),
    { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: '已完成' }], timestamp: 5000 },
  ]);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant']);
  assert.deepEqual(messages[1].steps.map((step) => step.kind), ['tool', 'compaction', 'tool']);
  assert.deepEqual(messages[1].planSteps, plan);
  assert.equal(messages[1].text, '已完成');
  assert.doesNotMatch(JSON.stringify(messages), /只给模型看的摘要/);
});

test('restores compaction between turns as a text-free marker', () => {
  const messages = mapPiAgentMessagesToUI([
    user('问题', 1000),
    assistantAnswer('已完成', 2000),
    compression,
    user('新问题', 4000),
  ]);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'compaction', 'user']);
  assert.equal(messages[1].text, '已完成');
  assert.equal(messages[2].text, '');
});