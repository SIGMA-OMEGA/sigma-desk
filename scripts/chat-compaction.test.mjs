import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/components/MessageItem.tsx', import.meta.url))],
  write: false,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  loader: { '.css': 'empty' },
  external: ['react', 'react-dom', 'react/jsx-runtime'],
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', outputFiles[0].text)(
  createRequire(import.meta.url), compiled, compiled.exports
);
const { MessageItem } = compiled.exports;

const render = (message, props = {}) => renderToStaticMarkup(
  createElement(MessageItem, { message, onCopy() {}, ...props })
);
const assistant = {
  id: 'assistant',
  role: 'assistant',
  text: '',
  timestamp: 1,
  planSteps: [{ title: '检查结果', status: 'in_progress' }],
};
const compaction = { kind: 'compaction', id: 'marker' };
const commentary = (id, text) => ({ kind: 'commentary', id, text });

test('standalone compaction renders only a small status, not a legacy summary', () => {
  const html = render({ id: 'standalone', role: 'compaction', text: '内部摘要', timestamp: 1 });
  assert.match(html, /role="status".*上下文已压缩/);
  assert.doesNotMatch(html, /内部摘要/);
});

test('in-progress and completed compaction notices both render above the live checklist', () => {
  const before = commentary('before', '压缩前的操作');
  const after = commentary('after', '压缩后的操作');
  const pending = render({ ...assistant, isStreaming: true, steps: [before] }, { compacting: true });
  assert.match(pending, /压缩前的操作.*正在压缩上下文.*steps-checklist-card/s);

  const complete = render({ ...assistant, isStreaming: true, steps: [before, compaction, after] });
  assert.match(complete, /压缩前的操作.*上下文已压缩.*压缩后的操作.*steps-checklist-card/s);
  assert.equal(complete.match(/上下文已压缩/g)?.length, 1);
});

test('the compaction marker stays above the checklist even with a collapsed run log', () => {
  const html = render({
    ...assistant,
    text: '最终回复',
    steps: [commentary('before', '已收起的操作'), compaction],
  });
  assert.doesNotMatch(html, /已收起的操作/);
  assert.match(html, /上下文已压缩.*steps-checklist-card.*最终回复/s);
});

test('streaming turns collapse internal thoughts and normal tools by default while keeping commentary and checklist visible', () => {
  const thought = { kind: 'thought', id: 'th_1', text: '内部隐藏推理正文' };
  const toolStep = { kind: 'tool', id: 'st_read', toolId: 't_read' };
  const streamingMsg = {
    ...assistant,
    isStreaming: true,
    thinking: '内部隐藏推理正文',
    tools: [{ id: 't_read', name: 'read_file', status: 'done', args: { path: 'src/App.tsx' } }],
    steps: [thought, commentary('note_1', '先读取入口文件定位状态。'), toolStep],
  };

  const defaultHtml = render(streamingMsg, { conversationSteps: 'default' });
  assert.doesNotMatch(defaultHtml, /内部隐藏推理正文/);
  assert.doesNotMatch(defaultHtml, /读取文件/);
  assert.match(defaultHtml, /aria-expanded="false"/);
  assert.match(defaultHtml, /先读取入口文件定位状态。.*steps-checklist-card/s);

  const verboseHtml = render(streamingMsg, { conversationSteps: 'verbose' });
  assert.match(verboseHtml, /内部隐藏推理正文/);
  assert.match(verboseHtml, /读取文件/);
  assert.match(verboseHtml, /aria-expanded="true"/);
});

test('hides update_steps / legacy update_focus meta tools even when expanded and keeps top thinking toggle enabled for real tools', () => {
  const streamingMsg = {
    ...assistant,
    isStreaming: true,
    tools: [
      { id: 't_steps', name: 'update_steps', status: 'done', args: {} },
      { id: 't_focus', name: 'update_focus', status: 'done', args: { focus: '历史焦点' } },
      { id: 't_read', name: 'read_file', status: 'done', args: { path: 'src/App.tsx' } },
    ],
    steps: [
      { kind: 'tool', id: 'st_steps', toolId: 't_steps' },
      { kind: 'tool', id: 'st_focus', toolId: 't_focus' },
      { kind: 'tool', id: 'st_read', toolId: 't_read' },
    ],
  };

  const defaultHtml = render(streamingMsg, { conversationSteps: 'default' });
  assert.doesNotMatch(defaultHtml, /更新任务步骤/);
  assert.doesNotMatch(defaultHtml, /读取文件/);
  assert.doesNotMatch(defaultHtml, /live-focus-bar/);
  assert.match(defaultHtml, /steps-disclosure-btn[^>]*aria-expanded="false"[^>]*>.*思考中/s);

  const verboseHtml = render(streamingMsg, { conversationSteps: 'verbose' });
  assert.doesNotMatch(verboseHtml, /更新任务步骤/);
  assert.match(verboseHtml, /读取文件/);
});

test('streaming hides intermediate tool errors and codemode wrappers quietly without red alerts, and expands calm concrete tools when verbose', () => {
  const streamingMsg = {
    ...assistant,
    isStreaming: true,
    text: '正在流式输出的阶段说明',
    tools: [
      { id: 't0', name: 'codemode', status: 'error', args: {} },
      { id: 't1', name: 'read_file', status: 'done', args: { path: 'a.ts' } },
      { id: 't2', name: 'bash', status: 'error', args: { command: 'npm test' } },
      { id: 't3', name: 'edit_file', status: 'done', args: { path: 'b.ts' } },
    ],
    steps: [
      { kind: 'tool', id: 'st0', toolId: 't0' },
      { kind: 'tool', id: 'st1', toolId: 't1' },
      { kind: 'tool', id: 'st2', toolId: 't2' },
      { kind: 'thought', id: 'th1', text: '中间隐藏思考' },
      { kind: 'tool', id: 'st3', toolId: 't3' },
    ],
  };

  const defaultHtml = render(streamingMsg, { conversationSteps: 'default' });
  assert.doesNotMatch(defaultHtml, /steps-operation-group/);
  assert.doesNotMatch(defaultHtml, /项失败/);
  assert.doesNotMatch(defaultHtml, /执行脚本/);
  assert.doesNotMatch(defaultHtml, /is-error/);
  assert.match(defaultHtml, /steps-disclosure-btn.*正在流式输出的阶段说明.*steps-checklist-card/s);
  assert.doesNotMatch(defaultHtml, /中间隐藏思考/);

  const verboseHtml = render(streamingMsg, { conversationSteps: 'verbose' });
  assert.doesNotMatch(verboseHtml, /执行脚本/);
  assert.doesNotMatch(verboseHtml, /项失败/);
  assert.doesNotMatch(verboseHtml, /is-error/);
  assert.match(verboseHtml, /steps-timeline.*读取文件 · 运行命令.*中间隐藏思考.*编辑文件.*steps-checklist-card/s);
});
