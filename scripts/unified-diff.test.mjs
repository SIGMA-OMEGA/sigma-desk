import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/unified-diff.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});

const {
  buildCodexDiffRows,
  buildCodexSplitRows,
  buildGitApplyCommand,
  computeInlineDiffSegments,
  splitUnifiedDiffByFile,
  tokenizeDiffSyntax,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('splitUnifiedDiffByFile splits combined multi-file unified diffs cleanly by relative path', () => {
  const combined = [
    '--- a/photo_match.py',
    '+++ b/photo_match.py',
    '@@ -10,2 +10,2 @@',
    '-def old():',
    '+def new():',
    ' pass',
    '',
    '--- a/docs/说明.md',
    '+++ b/docs/说明.md',
    '@@ -1,1 +1,1 @@',
    '-旧说明',
    '+新说明',
  ].join('\n');

  const map = splitUnifiedDiffByFile(combined);
  assert.equal(map.size, 2);
  assert.match(map.get('photo_match.py') || '', /def new\(\)/);
  assert.match(map.get('docs/说明.md') || '', /新说明/);
});

test('buildCodexDiffRows computes exact unmodified line fold bars and word-level inline diff segments', () => {
  const diff = [
    '--- a/photo_match.py',
    '+++ b/photo_match.py',
    '@@ -306,4 +306,4 @@',
    ' ',
    '-def fit_portrait(pic, reference_size):',
    '+def picture_geometry(pic):',
    '     return pic',
    '@@ -316,3 +316,3 @@',
    ' # next hunk',
    '-x = 1',
    '+x = 2',
    ' pass',
  ].join('\n');

  const rows = buildCodexDiffRows(diff);
  assert.equal(rows[0].kind, 'fold');
  assert.equal(rows[0].text, '305 行未修改');

  const delRow = rows.find((r) => r.kind === 'del' && r.oldLine === 307);
  const addRow = rows.find((r) => r.kind === 'add' && r.newLine === 307);
  assert.ok(delRow && addRow);
  assert.ok(delRow.segments?.some((s) => s.changed && s.text.includes('fit_portrait')));
  assert.ok(addRow.segments?.some((s) => s.changed && s.text.includes('picture_geometry')));

  const secondFold = rows.filter((r) => r.kind === 'fold')[1];
  assert.ok(secondFold);
  assert.equal(secondFold.text, '7 行未修改');
});

test('computeInlineDiffSegments highlights Chinese prose edits accurately and tokenizeDiffSyntax highlights Python', () => {
  const inline = computeInlineDiffSegments(
    '- 从原模板独立人像层取脸部大小、中心和前景遮挡位置',
    '- 从原模板独立人像层取脸部大小和中心，根据前景图层'
  );
  assert.ok(inline);
  assert.ok(inline.oldSegments.some((s) => !s.changed && s.text.includes('从原模板独立人像层取脸部大小')));
  assert.ok(inline.oldSegments.some((s) => s.changed && s.text.includes('遮挡位置')));
  assert.ok(inline.newSegments.some((s) => s.changed && s.text.includes('根据')));
  assert.ok(inline.newSegments.some((s) => s.changed && s.text.includes('图层')));

  const tokens = tokenizeDiffSyntax('def picture_geometry(pic): # helper', 'photo_match.py');
  assert.ok(tokens.some((t) => t.kind === 'kw' && t.text === 'def'));
  assert.ok(tokens.some((t) => t.kind === 'fn' && t.text === 'picture_geometry'));
  assert.ok(tokens.some((t) => t.kind === 'cmt' && t.text.includes('# helper')));
});

test('supports split diff pairing, whitespace/import filters, and git apply command wrapping', () => {
  const diff = [
    '--- a/app.py',
    '+++ b/app.py',
    '@@ -1,4 +1,4 @@',
    ' import os',
    '-from pathlib import Path',
    '+from pathlib import PurePath',
    '-x =  1',
    '+x = 1',
    ' print(x)',
  ].join('\n');

  const noWs = buildCodexDiffRows(diff, { ignoreWhitespace: true });
  // `x =  1` -> `x = 1` collapses to neutral context row when ignoreWhitespace is on
  assert.ok(noWs.some((r) => r.kind === 'context' && r.text === 'x = 1'));

  const noImports = buildCodexDiffRows(diff, { hideImports: true });
  assert.ok(noImports.some((r) => r.kind === 'fold' && r.text.includes('导入内容')));

  const split = buildCodexSplitRows(buildCodexDiffRows(diff));
  const importPair = split.find((r) => r.kind === 'pair' && r.left.kind === 'del');
  assert.ok(importPair && importPair.kind === 'pair');
  assert.equal(importPair.right.kind, 'add');

  const cmd = buildGitApplyCommand(diff);
  assert.match(cmd, /^git apply <<'EOF_SIGMA_PATCH'\n--- a\/app\.py/);
  assert.match(cmd, /\nEOF_SIGMA_PATCH$/);
});
