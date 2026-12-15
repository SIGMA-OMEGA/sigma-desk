import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from '../src/pi-message-map'; export { ExternalTurnContent } from '../electron/external-turn-content';",
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  write: false,
  platform: 'node',
  format: 'esm',
  bundle: true,
  packages: 'external',
});
const { ExternalTurnContent, applyToolPlan, mapPiAgentMessagesToUI, CONTINUE_TEXT } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const user = (text, timestamp) => ({
  role: 'user',
  content: [{ type: 'text', text }],
  timestamp,
});

test('Pi retains tool selection, skills and provider requests across all models', async () => {
  const { default: register } = await import('../electron/pi-desk-core-extension.mjs');
  const handlers = {};
  register({ on: (key, handler) => { handlers[key] = handler; }, registerTool() {} });
  assert.equal(handlers.before_provider_request, undefined);
  assert.equal(handlers.session_start, undefined);
  for (const provider of ['sigma-local-llama', 'cloud']) {
    const model = { provider, id: 'qwen3-1.7b', contextWindow: 4096 };
    const options = { selectedTools: ['read', 'edit'], skills: ['test'], appendSystemPrompt: 'custom' };
    for (const prompt of ['你是什么模型', '你好', '请读取文件夹内的文件', CONTINUE_TEXT]) {
      handlers.before_agent_start({ prompt, systemPromptOptions: options }, { model });
      assert.deepEqual(options, { selectedTools: ['read', 'edit'], skills: ['test'], appendSystemPrompt: 'custom' });
      assert.equal(Boolean(handlers.tool_call()?.block), prompt === CONTINUE_TEXT);
      handlers.agent_settled();
      assert.equal(handlers.tool_call(), undefined);
    }
  }
});

test('history distinguishes truncated text, empty responses and tool calls from normal stops', () => {
  const turn = (message) => mapPiAgentMessagesToUI([user('测试', 1), message]).at(-1).truncation;
  assert.equal(turn({ role: 'assistant', content: [{ type: 'text', text: '部分' }], stopReason: 'length' }), 'text');
  assert.equal(turn({ role: 'assistant', content: [], stopReason: 'length' }), 'empty');
  assert.equal(turn({ ...assistantAnswer('部分', 2), stopReason: 'length' }), 'tool');
  assert.equal(turn({ ...assistantTool('t', 2), stopReason: 'length' }), 'tool');
  assert.equal(turn(assistantAnswer('完成', 2)), undefined);
  assert.equal(turn({ ...assistantAnswer('取消', 2), stopReason: 'aborted' }), undefined);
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

test('replays public Codex commentary, tools and the final reply in their original order', () => {
  const turn = new ExternalTurnContent();
  turn.startMessage('opening', 'commentary');
  assert.equal(turn.appendText('先检查文件。', 'opening').type, 'commentary_delta');
  assert.equal(turn.completeMessage('opening', '先检查文件。', 'commentary').pendingText, '');
  turn.addTool({ id: 'a', name: 'bash', args: { command: 'dir' } });
  turn.appendThinking('内部状态');
  assert.equal(turn.appendText('已找到文件。', 'phase').type, 'text_delta');
  assert.equal(turn.completeMessage('phase', '已找到文件。', 'commentary').pendingText, '已找到文件。');
  turn.addTool({ id: 'b', name: 'edit', args: { path: 'output.txt' } });
  turn.completeMessage('note', '已经进入检查阶段。', 'commentary');
  turn.completeMessage('final', '已完成。', 'final_answer');
  const [, reply] = mapPiAgentMessagesToUI([
    user('检查并修改文件', 1000),
    { role: 'assistant', content: turn.toContent(), stopReason: 'stop', timestamp: 4000 },
  ]);
  assert.equal(reply.text, '已完成。');
  assert.deepEqual(reply.steps.map((step) => step.kind), ['commentary', 'tool', 'thought', 'commentary', 'tool', 'commentary']);
  assert.deepEqual(reply.steps.filter((step) => step.kind === 'commentary').map((step) => step.text),
    ['先检查文件。', '已找到文件。', '已经进入检查阶段。']);
});

test('silent Pi tool loops show real plan milestones once and keep existing narration', () => {
  const plan = (id, title, commentary) => ({
    id, name: 'update_steps', args: { steps: [{ title, status: 'in_progress' }], commentary },
  });
  const live = { steps: [] };
  applyToolPlan(live, plan('s1', '检查输入'));
  applyToolPlan(live, plan('duplicate', '检查输入'));
  assert.deepEqual(live.steps.map((step) => step.text), ['检查输入']);

  const records = [
    user('生成文件', 1000),
    ...[
      [plan('s1', '检查输入')],
      [{ id: 'read', name: 'bash', args: {} }],
      [plan('s2', '校验结果', '已定位输入，开始核对输出。')],
      [plan('s3', '保存结果', '重复提示')],
    ].map(([tool], i) => ({
      role: 'assistant',
      stopReason: 'toolUse',
      timestamp: 2000 + i,
      content: [
        ...(i === 3 ? [{ type: 'text', text: '已核对，准备保存。' }] : []),
        { type: 'toolCall', id: tool.id, name: tool.name, arguments: tool.args },
      ],
    })),
    { role: 'assistant', timestamp: 4000, content: [{ type: 'text', text: '保存完成。' }] },
  ];
  const [, reply] = mapPiAgentMessagesToUI(records);
  assert.deepEqual(reply.steps.filter((step) => step.kind === 'commentary').map((step) => step.text),
    ['检查输入', '已定位输入，开始核对输出。', '已核对，准备保存。']);
  assert.equal(reply.text, '保存完成。');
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
  assert.deepEqual(messages[1].steps.map((step) => step.kind), ['commentary', 'tool', 'compaction', 'tool']);
  assert.equal(messages[1].steps[0].text, plan[0].title);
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
