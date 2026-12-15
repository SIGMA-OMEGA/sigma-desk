import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from '../src/components/MessageItem';
      export * from '../src/task-checklist';
      export { renderMarkdownWithMath } from '../src/components/MarkdownContent';
      export { UnifiedDiffView } from '../src/components/UnifiedDiffView';
      export { workspaceProfile } from '../src/workspace-profile';
      export { ReviewFileIcon } from '../src/components/ReviewFileIcon';
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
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
const { MessageItem, RunChecklist, previewPdfWorkbookChecklist, renderMarkdownWithMath, UnifiedDiffView } = compiled.exports;

const render = (message, props = {}) => renderToStaticMarkup(
  createElement(MessageItem, { message, onCopy() {}, ...props })
);

test('continuation appears for a settled truncated text response only', () => {
  const msg = { id: 'tr', role: 'assistant', text: '部分', timestamp: 1, truncation: 'text' };
  const props = { onContinueText() {} };
  assert.match(render(msg, props), /继续生成/);
  assert.doesNotMatch(render(msg), /继续生成/);
  for (const override of [{ truncation: 'tool' }, { truncation: 'empty' }, { isStreaming: true }, { truncation: undefined }]) {
    assert.doesNotMatch(render({ ...msg, ...override }, props), /继续生成/);
  }
});
const assistant = {
  id: 'assistant',
  role: 'assistant',
  text: '',
  timestamp: 1,
  planSteps: [{ title: '检查结果', status: 'in_progress' }],
};
const compaction = { kind: 'compaction', id: 'marker' };
const commentary = (id, text) => ({ kind: 'commentary', id, text });

test('only live commands animate their terminal summary and detail icons', () => {
  const run = (status, isStreaming = true) => render({
    ...assistant, isStreaming,
    steps: [{ kind: 'tool', id: 'step', toolId: 't' }],
    tools: [{ id: 't', name: 'bash', status, args: { command: 'npm test' } }],
  });
  assert.equal(run('running').match(/terminal-running/g)?.length, 2);
  for (const status of ['done', 'error']) {
    assert.doesNotMatch(run(status), /terminal-running/);
  }
  assert.doesNotMatch(run('running', false), /terminal-running/);
});

test('change lists distinguish React, styles, scripts, documents and fallback files', () => {
  const icon = filePath => renderToStaticMarkup(createElement(compiled.exports.ReviewFileIcon, { filePath }));
  assert.match(icon('src/Panel.TSX'), /is-react/);
  assert.equal(icon('src/Panel.jsx'), icon('src/Panel.tsx'));
  assert.match(icon('index.css'), /is-css/);
  assert.match(icon('index.ts'), /data-lang="TS"/);
  assert.match(icon('index.js'), /data-lang="JS"/);
  assert.match(icon('desktop_pages.py'), /#3776ab/);
  assert.match(icon('代码维护索引.md'), /#16a34a/);
  assert.match(icon('unknown'), /is-muted/);
});

test('local diff comments use the current workspace name and initial in both views', () => {
  const comments = [{ id: 'c1', filePath: 'calc.cpp', side: 'R', line: 309, body: '核对边界' }];
  for (const viewMode of ['unified', 'split']) {
    for (const [input, name, initial] of [['  陈明 ', '陈明', '陈'], ['alex', 'alex', 'A'], [' ', 'Workspace', 'W']]) {
      const html = renderToStaticMarkup(createElement(UnifiedDiffView, {
        text: '@@ -308,1 +308,2 @@\n // context\n+return value;',
        filePath: 'calc.cpp', viewMode, comments, commentAuthor: compiled.exports.workspaceProfile(input),
      }));
      assert.ok(html.includes(`class="codex-diff-comment-avatar" aria-hidden="true">${initial}</span>`));
      assert.ok(html.includes(`class="codex-diff-comment-name" title="${name}">${name}</span>`));
      assert.match(html, /第 R309 行的本地评论/);
    }
  }
});

test('the diff styles change rows and preserves old and new line numbers', () => {
  const text = [
    '--- a/calc.cpp', '+++ b/calc.cpp', '@@ -47,3 +47,4 @@',
    ' // context', '---value;', '+++value;', '+return value;', ' }',
    '--- a/next.cpp', '+++ b/next.cpp', '@@ -0,0 +1 @@', '+new line',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(UnifiedDiffView, { text, line: 48 }));
  assert.doesNotMatch(html, /--- a\/calc\.cpp|@@ -47/);
  assert.match(html, /46 行未修改/);
  assert.match(html, /codex-diff-row is-del">.*?删除行 48.*?codex-diff-mark-del">--<\/mark>value;/);
  assert.match(html, /codex-diff-row is-add is-target">.*?第 48 行.*?codex-diff-mark-add">\+\+<\/mark>value;/);
  assert.match(html, /codex-diff-row is-add">.*?第 49 行.*?return<\/span> value;/);
  const grouped = renderToStaticMarkup(createElement(UnifiedDiffView, { text, showFileHeadings: true }));
  assert.match(grouped, /codex-diff-file-row"><span>calc\.cpp<\/span>.*?codex-diff-file-row"><span>next\.cpp<\/span>.*?第 1 行/);
  const missing = renderToStaticMarkup(createElement(UnifiedDiffView, { text, line: 999 }));
  assert.match(missing, /第 999 行未出现在差异中/);
});

test('untracked worktree files show new line numbers with added-line styling', () => {
  const text = '+ first\n+   indented';
  const html = renderToStaticMarkup(createElement(UnifiedDiffView, { text, line: 2, untracked: true }));
  assert.match(html, /codex-diff-row is-add is-target">.*?第 2 行.*?<code class="codex-diff-code">  indented<\/code>/);
});

test('source references in prose and tables render as clickable file links', () => {
  const html = renderMarkdownWithMath([
    '查看 [Host 分支](src/kernel helpers/tiling.cpp:49)。',
    '',
    '| 源码 | 行号 |',
    '| --- | --- |',
    '| [tiling.cpp](src/kernel%20helpers/tiling.cpp#L53) | 53 |',
    '',
    '[在线源码](https://example.com/src/tiling.cpp#L53)',
  ].join('\n'), 'D:\\project');
  const links = Array.from(html.matchAll(/<a [^>]+>/g), ([anchor]) => anchor);
  assert.equal(links.length, 3);
  assert.match(links[0], /href="[^"]*:49"/);
  assert.match(links[1], /href="[^"]*#L53"/);
  for (const anchor of links.slice(0, 2)) {
    assert.ok(anchor.includes('data-local-path="D:\\project\\src\\kernel helpers\\tiling.cpp"'));
  }
  assert.match(links[2], /^<a href="https:\/\//);
  assert.doesNotMatch(links[2], /data-local-path/);
});

test('an explicit PDF-to-Excel request has a checklist before any operational tool', () => {
  const initialChecklist = previewPdfWorkbookChecklist('PDF转成Excel表');
  assert.equal(initialChecklist.length, 4);
  assert.ok(initialChecklist.every((item) => item.status === 'pending'));
  const waiting = renderToStaticMarkup(createElement(RunChecklist, {
    items: initialChecklist, isStreaming: true, preview: true,
  }));
  assert.match(waiting, /预计步骤.*检查 PDF 结构和页面.*核对并交付结果/s);
  assert.doesNotMatch(waiting, /is-in_progress|is-done/);
  const running = { ...assistant, planSteps: undefined, isStreaming: true };
  const firstTool = { id: 'render', name: 'bash', status: 'running', args: {} };
  const firstStepHtml = render({ ...running, tools: [firstTool] }, { initialChecklist });
  assert.match(firstStepHtml, /is-in_progress.*检查 PDF 结构和页面/s);
  assert.doesNotMatch(firstStepHtml, /is-done/);

  const realPlan = [
    { title: '识别 PDF 版面', status: 'done' },
    { title: '提取表格', status: 'in_progress' },
  ];
  const withRealPlan = render({ ...running, tools: [firstTool], planSteps: realPlan }, { initialChecklist });
  assert.match(withRealPlan, /识别 PDF 版面.*提取表格/s);
  assert.doesNotMatch(withRealPlan, /预计步骤|检查 PDF 结构和页面/);
  assert.doesNotMatch(render({ ...running, isStreaming: false }, { initialChecklist }), /预计步骤/);
  for (const text of ['把 Excel 转成 PDF', '如何把 PDF 转成 Excel', '画一张 PDF 转 Excel 的流程图', '读取当前工作区']) {
    assert.equal(previewPdfWorkbookChecklist(text), undefined);
  }
});

test('standalone compaction renders only a small status, not a legacy summary', () => {
  const html = render({ id: 'standalone', role: 'compaction', text: '内部摘要', timestamp: 1 });
  assert.match(html, /role="status".*上下文已自动压缩/);
  assert.doesNotMatch(html, /内部摘要/);
});

test('in-progress and completed compaction notices both render above the live checklist', () => {
  const before = commentary('before', '压缩前的操作');
  const after = commentary('after', '压缩后的操作');
  const pending = render({ ...assistant, isStreaming: true, steps: [before] }, { compacting: true });
  assert.match(pending, /压缩前的操作.*正在压缩上下文.*steps-checklist-card/s);

  const complete = render({ ...assistant, isStreaming: true, steps: [before, compaction, after] });
  assert.match(complete, /压缩前的操作.*上下文已自动压缩.*压缩后的操作.*steps-checklist-card/s);
  assert.equal(complete.match(/上下文已自动压缩/g)?.length, 1);
});

test('finished turns default to a collapsed log and checklist', () => {
  const html = render({
    ...assistant,
    durationMs: 448000,
    text: '最终回复',
    steps: [commentary('before', '已收起的操作'), compaction],
  });
  assert.match(html, /用时 7分钟 28秒/);
  assert.doesNotMatch(html, /已收起的操作|上下文已自动压缩|steps-checklist-card/);
  assert.match(html, /steps-checklist-pill.*最终回复/s);
});

test('only local models show the waiting label before their first output', () => {
  const opening = { ...assistant, isStreaming: true, planSteps: [], steps: [], tools: [] };
  const local = { currentModel: { provider: 'sigma-local-ollama' } };
  assert.match(render(opening, local), /等待模型响应/);
  assert.match(render(opening, { currentModel: { baseUrl: 'http://localhost:9876/v1' } }), /等待模型响应/);
  assert.match(render(opening, { currentModel: { baseUrl: 'https://localhost.example.com/v1' } }), /正在思考/);
  assert.doesNotMatch(render({ ...opening, timestamp: Date.now() }, local), /等待模型响应/);
  assert.match(render({ ...opening, thinking: 'reasoning' }, local), /正在思考/);
  assert.doesNotMatch(render({ ...opening, text: 'reply' }, local), /等待模型响应/);
  assert.doesNotMatch(render(opening, { ...local, compacting: true }), /等待模型响应/);
});

test('streaming turns show thinking after the opening delay and keep the checklist visible through tool gaps', () => {
  const quickOpening = render({ ...assistant, timestamp: Date.now(), isStreaming: true });
  assert.doesNotMatch(quickOpening, /codex-live-thinking-row/);
  const openingHtml = render(
    { ...assistant, isStreaming: true, steps: [], tools: [] },
    { conversationSteps: 'default' }
  );
  assert.match(openingHtml, /codex-live-thinking-row.*正在思考/s);

  const thought = { kind: 'thought', id: 'th_1', text: '内部隐藏推理正文，是一段较长的思考过程说明。' };
  const toolStep = { kind: 'tool', id: 'st_read', toolId: 't_read' };
  const streamingMsg = {
    ...assistant,
    isStreaming: true,
    thinking: thought.text,
    tools: [{ id: 't_read', name: 'read_file', status: 'done', args: { path: 'src/App.tsx' } }],
    steps: [thought, commentary('note_1', '先读取入口文件定位状态。'), toolStep],
  };

  const defaultHtml = render(streamingMsg, { conversationSteps: 'default' });
  assert.doesNotMatch(defaultHtml, /内部隐藏推理正文/);
  assert.match(defaultHtml, /先读取入口文件定位状态。.*读取了文件.*steps-checklist-card/s);
  assert.doesNotMatch(defaultHtml, /codex-live-thinking-row/);
  assert.doesNotMatch(defaultHtml, /<details class="steps-operation-group" open/);

  const verboseHtml = render(streamingMsg, { conversationSteps: 'verbose' });
  assert.match(verboseHtml, /内部隐藏推理正文/);
  assert.match(verboseHtml, /<details class="steps-operation-group" open/);
});

test('inspection and PNG export never mount the media progress placeholder', () => {
  for (const tool of [
    { name: 'view_image', args: { path: 'C:/temp/page.png' } },
    { name: 'read', args: { path: 'C:/temp/page.png' } },
    { name: 'bash', args: { command: 'python -c "from PIL import Image; Image.new(\'RGB\', (30, 30)).save(\'page.png\')"' } },
  ]) {
    const html = render({
      ...assistant, isStreaming: true, thinking: '先保存为 PNG，再查看生成的图片。',
      tools: [{ id: 't', ...tool, status: 'running' }],
    });
    assert.doesNotMatch(html, /msg-image-gen-placeholder/);
  }
  const generating = render({
    ...assistant, isStreaming: true,
    tools: [{ id: 'generate', name: 'mcp__images__generate_image', status: 'running', args: {} }],
  });
  assert.match(generating, /msg-image-gen-placeholder/);
  assert.match(generating, /msg-image-gen-badge">生成中/);
  assert.doesNotMatch(generating, /codex-live-thinking-row/);
});

test('renders Codex-style expandable image-view groups with thumbnail strip and auto-collapses earlier groups', () => {
  const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
  const msg = {
    ...assistant,
    isStreaming: true,
    tools: [
      { id: 'img1', name: 'read', status: 'done', args: { path: 'C:\\tmp\\page1.png' }, images: [{ data: tinyPng, mimeType: 'image/png' }] },
      { id: 'cmd1', name: 'bash', status: 'done', args: { command: 'python crop.py' }, durationMs: 2000 },
      { id: 'img2', name: 'view_image', status: 'done', args: { path: 'C:\\tmp\\crop1.png' }, images: [{ data: tinyPng, mimeType: 'image/png' }] },
      { id: 'img3', name: 'view_image', status: 'done', args: { path: 'C:\\tmp\\crop2.png' }, images: [{ data: tinyPng, mimeType: 'image/png' }] },
    ],
    steps: [
      { kind: 'tool', id: 's1', toolId: 'img1' },
      { kind: 'tool', id: 's2', toolId: 'cmd1' },
      { kind: 'tool', id: 's3', toolId: 'img2' },
      { kind: 'tool', id: 's4', toolId: 'img3' },
    ],
  };

  const html = render(msg, { conversationSteps: 'default' });
  assert.match(html, /已查看 1 张图像.*已在 2s 内运行 python crop\.py.*已查看 2 张图像/s);
  // Latest image group is expanded with horizontal thumbnail strip; earlier group collapsed
  assert.equal(html.match(/codex-image-views-strip/g)?.length, 1);
  assert.equal(html.match(/codex-image-view-thumb/g)?.length, 2);
});

test('hides update_steps / legacy update_focus meta tools and shows Codex running/calm-error rows without red alerts', () => {
  const streamingMsg = {
    ...assistant,
    isStreaming: true,
    tools: [
      { id: 't_steps', name: 'update_steps', status: 'done', args: {} },
      { id: 't_focus', name: 'update_focus', status: 'done', args: { focus: '历史焦点' } },
      { id: 't0', name: 'codemode', status: 'error', args: {} },
      { id: 't1', name: 'bash', status: 'error', args: { command: 'npm test' } },
      { id: 't2', name: 'edit_file', status: 'running', args: { path: 'cart_report.py', old_string: 'a', new_string: 'a\nb' } },
    ],
    steps: [
      { kind: 'tool', id: 'st_steps', toolId: 't_steps' },
      { kind: 'tool', id: 'st_focus', toolId: 't_focus' },
      { kind: 'tool', id: 'st0', toolId: 't0' },
      { kind: 'tool', id: 'st1', toolId: 't1' },
      { kind: 'tool', id: 'st2', toolId: 't2' },
    ],
  };

  const html = render(streamingMsg, { conversationSteps: 'default' });
  assert.doesNotMatch(html, /更新任务步骤/);
  assert.doesNotMatch(html, /执行脚本/);
  assert.doesNotMatch(html, /项失败/);
  assert.doesNotMatch(html, /is-error/);
  assert.match(html, /正在编辑文件/);
  assert.match(html, /命令执行失败（npm test）/);
  assert.match(html, /cart_report\.py/);
  assert.match(html, /steps-checklist-card/);
});

test('plain local image links stay inline clickable links without forcing a bottom image gallery', () => {
  const linkOnlyMsg = {
    ...assistant,
    planSteps: undefined,
    text: '查看 [2 月 3 日会议通知（JPG）](C:/Users/sample/Downloads/notice.jpg) 和 [6 月 10 日审批（PNG）](file:///C:/Users/sample/Downloads/approve.png)。',
    tools: [],
  };
  const linkOnlyHtml = render(linkOnlyMsg);
  assert.match(linkOnlyHtml, /md-file-link/);
  assert.doesNotMatch(linkOnlyHtml, /msg-generated-images/);
});
