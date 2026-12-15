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
const {
  compactRunText,
  extractThoughtHeadline,
  extractViewedImageEntries,
  flushRunCommentary,
  formatCodexDuration,
  formatCodexGroupSummary,
  formatCodexToolItem,
  groupRunLog,
  isImageViewTool,
  removeRunCommentaryEcho,
  summarizeRunOperations,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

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

test('formats Codex-style group summaries, expanded items, thinking headlines, and durations', () => {
  assert.equal(formatCodexDuration(448000), '用时 7分钟 28秒');
  assert.equal(formatCodexDuration(18000), '用时 18秒');
  assert.equal(formatCodexDuration(120000), '用时 2分钟');

  assert.deepEqual(
    formatCodexGroupSummary([tool('c1', 'bash', 'done', { command: 'rg -n foo' })]),
    { iconKind: 'terminal', text: '运行了命令', isRunning: false }
  );
  assert.deepEqual(
    formatCodexGroupSummary([
      tool('c1', 'bash', 'done', { command: 'rg foo' }),
      tool('e1', 'edit_file', 'done', { path: 'src/cart_report.py' }),
    ]),
    { iconKind: 'edit', text: '编辑了文件运行了命令', isRunning: false }
  );
  assert.deepEqual(
    formatCodexGroupSummary([
      tool('c1', 'bash', 'done', { command: 'rg foo' }),
      tool('w1', 'web_search', 'done', { query: 'pi coding agent' }),
    ]),
    { iconKind: 'terminal', text: '运行了命令已搜索网页', isRunning: false }
  );
  assert.deepEqual(
    formatCodexGroupSummary([tool('w1', 'web_search', 'done', { query: 'pi coding agent' })]),
    { iconKind: 'search', text: '已搜索网页', isRunning: false }
  );
  assert.deepEqual(
    formatCodexGroupSummary([tool('w1', 'web_search', 'running', { query: 'pi coding agent' })]),
    { iconKind: 'search', text: '正在搜索网页', isRunning: true }
  );
  assert.deepEqual(
    formatCodexGroupSummary([tool('e1', 'edit_file', 'running', { path: 'src/cart_report.py' })]),
    { iconKind: 'edit', text: '正在编辑文件', isRunning: true }
  );
  assert.equal(
    formatCodexGroupSummary([tool('c2', 'bash', 'running', { command: 'python run.py' })]).text,
    '正在运行 python run.py'
  );

  const failedCmd = formatCodexToolItem(tool('c3', 'bash', 'error', { command: 'Get-Content missing.py' }));
  assert.equal(failedCmd.text, '命令执行失败（Get-Content missing.py）');

  const editedItem = formatCodexToolItem(
    tool('e2', 'edit_file', 'done', {
      path: 'src/cart_report.py',
      old_string: 'a\nb',
      new_string: 'a\nb\nc\nd',
    })
  );
  assert.equal(editedItem.fileName, 'cart_report.py');
  assert.equal(editedItem.added, 4);
  assert.equal(editedItem.removed, 2);

  assert.equal(extractThoughtHeadline('**Checking newline handling**\nMore details...'), 'Checking newline handling');
  assert.equal(
    formatCodexGroupSummary([
      { id: 'c4', name: 'bash', status: 'done', args: { command: 'python extract.py' }, durationMs: 2100 },
    ]).text,
    '已在 2s 内运行 python extract.py'
  );
});

test('separates image viewing tools into dedicated image_views groups and extracts unique preview entries', () => {
  const bash1 = tool('b1', 'bash', 'done', { command: 'python render.py' });
  const img1 = tool('i1', 'read', 'done', { path: 'C:\\tmp\\page1.png' });
  const bash2 = tool('b2', 'bash', 'done', { command: 'python crop.py' });
  const img2 = tool('i2', 'view_image', 'done', { path: 'C:\\tmp\\page2.png' });
  const img3 = tool('i3', 'read_file', 'done', { path: 'C:\\tmp\\page3.jpg' });
  const textRead = tool('r1', 'read', 'done', { path: 'src/index.ts' });

  assert.equal(isImageViewTool(img1), true);
  assert.equal(isImageViewTool(img2), true);
  assert.equal(isImageViewTool(img3), true);
  assert.equal(isImageViewTool(textRead), false);
  assert.equal(isImageViewTool(bash1), false);

  const entries = groupRunLog({
    steps: [call('b1'), call('i1'), call('b2'), call('i2'), call('i3')],
    tools: [bash1, img1, bash2, img2, img3],
  });
  assert.deepEqual(
    entries.map((e) => ({ kind: e.kind, count: 'tools' in e ? e.tools.length : 0 })),
    [
      { kind: 'tools', count: 1 },
      { kind: 'image_views', count: 1 },
      { kind: 'tools', count: 1 },
      { kind: 'image_views', count: 2 },
    ]
  );

  const viewed = extractViewedImageEntries([img2, img3, tool('i4', 'view_image', 'done', { path: 'c:/tmp/page2.png' })]);
  assert.deepEqual(
    viewed.map((v) => v.fileName),
    ['page2.png', 'page3.jpg']
  );
});
