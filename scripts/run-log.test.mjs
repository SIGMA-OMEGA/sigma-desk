import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/run-log.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { compactRunText, flushRunCommentary, groupRunLog, removeRunCommentaryEcho, summarizeRunOperations } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const note = (id, text) => ({ kind: 'commentary', id, text });
const tool = (id, name, status = 'done', args = {}) => ({ id, name, status, args });
const call = (toolId) => ({ kind: 'tool', id: `step_${toolId}`, toolId });

test('groups consecutive calls without changing the order of commentary and operations', () => {
  const tools = [tool('a', 'read'), tool('b', 'bash'), tool('c', 'edit')];
  const entries = groupRunLog({
    steps: [note('n1', '先读文件。'), call('a'), call('b'), note('n2', '接下来修改。'), call('c')],
    tools,
  });
  assert.deepEqual(entries, [
    note('n1', '先读文件。'),
    { kind: 'tools', id: 'tools_a', tools: tools.slice(0, 2) },
    note('n2', '接下来修改。'),
    { kind: 'tools', id: 'tools_c', tools: tools.slice(2) },
  ]);
  assert.equal(groupRunLog({ steps: [call('a')], tools: tools.slice(0, 1) })[0].id, entries[1].id);
});

test('handles legacy thinking and tools, missing references and duplicate events', () => {
  const a = tool('a', 'read');
  const b = tool('b', 'edit');
  const fallback = { kind: 'thought', id: 'fallback_thought', text: '历史思考' };
  const legacy = groupRunLog({ thinking: '历史思考', tools: [a, b] });
  assert.deepEqual(legacy, [fallback, { kind: 'tools', id: 'tools_a', tools: [a, b] }]);
  assert.deepEqual(groupRunLog({ steps: [call('a'), call('missing'), call('a')], thinking: '历史思考', tools: [a, b] }), legacy);
  const thought = { kind: 'thought', id: 't', text: '当前思考' };
  assert.deepEqual(groupRunLog({ steps: [thought], thinking: '当前思考' }), [thought]);
});

test('compacts blank lines without rewriting emphasis or removing meaningful line breaks', () => {
  assert.equal(compactRunText('  **检查**\r\n\t\r\n\r\n读取文件\n查看结果  '), '**检查**\n读取文件\n查看结果');
});

test('retains streamed prose boundaries and removes an exact cumulative adapter echo', () => {
  const thought = { kind: 'thought', id: 't', text: '**先检查**' };
  const message = { steps: [thought], text: '正在检查。\n\n' };
  flushRunCommentary(message);
  message.steps.push(call('a'));
  message.text = '已找到原因。';
  flushRunCommentary(message);
  assert.equal(message.text, '');
  assert.deepEqual(message.steps.map((step) => step.kind), ['thought', 'commentary', 'tool', 'commentary']);
  assert.equal(removeRunCommentaryEcho('正在检查。\n\n已找到原因。\n\n已修复。', message.steps), '已修复。');
  assert.equal(removeRunCommentaryEcho('正在检查。\n\n已找到原因。', message.steps), '');
  assert.equal(removeRunCommentaryEcho('已修复。', message.steps), '已修复。');

  // Calling flushRunCommentary again with identical text must not duplicate the previous commentary
  message.text = '已找到原因。';
  flushRunCommentary(message);
  assert.equal(message.text, '');
  assert.equal(message.steps.filter((s) => s.kind === 'commentary').length, 2);
});

test('summarizes categories in first-seen order and retains in-progress and error flags', () => {
  assert.deepEqual(summarizeRunOperations([
    tool('a', 'read'), tool('b', 'read_file'), tool('c', 'Bash', 'error'),
    tool('d', 'apply_patch'), tool('e', 'web-search', 'running'), tool('f', 'codemode'),
  ]), { labels: ['读取文件', '运行命令', '编辑文件', '搜索网页', '执行脚本'], running: 1, failed: 1 });
});
