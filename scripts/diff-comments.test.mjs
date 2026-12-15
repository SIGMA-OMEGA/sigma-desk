import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/diff-comments.ts', import.meta.url))],
  write: false,
  bundle: true,
  platform: 'node',
  format: 'esm',
});

const mod = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const {
  formatDiffCommentLocation,
  formatDiffCommentBadge,
  formatDiffCommentsForPrompt,
} = mod;

test('formats Codex-style location label and badge', () => {
  assert.equal(formatDiffCommentLocation('L', 44), '第 L44 行的本地评论');
  assert.equal(formatDiffCommentLocation('R', 41), '第 R41 行的本地评论');
  assert.equal(
    formatDiffCommentBadge({
      filePath: 'src/cart_celebration.py',
      side: 'L',
      line: 44,
    }),
    'cart_celebration.py:L44'
  );
});

test('formats single and multiple diff comments for assistant prompt', () => {
  const comments = [
    {
      id: 'c1',
      filePath: 'cart_celebration.py',
      side: 'L',
      line: 44,
      codeLine: "    RANK: 'rankTemplatePath', SPEED: 'speedTemplatePath'}",
      body: '这里应该补上默认的 fallback 模板键。',
      createdAt: 1,
    },
    {
      id: 'c2',
      filePath: 'src/helpers/tiling.cpp',
      side: 'R',
      line: 49,
      codeLine: '  if (k == 0) return UseBmm();',
      body: '同步检查旧图 FusedMatMul 分支。\n需要覆盖 batch 广播。',
      createdAt: 2,
    },
  ];

  const promptDefault = formatDiffCommentsForPrompt(comments);
  assert.match(promptDefault, /cart_celebration\.py.*第 L44 行的本地评论/);
  assert.match(promptDefault, /src\/helpers\/tiling\.cpp.*第 R49 行的本地评论/);
  assert.match(promptDefault, /请根据以上代码审阅评论进行修改或回复。$/);

  const promptWithExtra = formatDiffCommentsForPrompt(comments, '修改后顺便跑一下单元测试。');
  assert.match(promptWithExtra, /修改后顺便跑一下单元测试。$/);
  assert.doesNotMatch(promptWithExtra, /请根据以上代码审阅评论进行修改或回复。$/);
  assert.equal(formatDiffCommentsForPrompt([], '直接回答'), '直接回答');
});
