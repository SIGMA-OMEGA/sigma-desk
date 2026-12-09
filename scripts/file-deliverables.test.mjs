import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/file-deliverables.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});

const mod = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const {
  classifyFileKind,
  normalizeLocalFilePath,
  extractMarkdownLinkHrefs,
  protectLocalFileMarkdownLinks,
  extractDeliverableFilesFromMessage,
  rankDeliverableFilesFromMessage,
  buildChangedFileStatusMap,
  lookupFileChangeStatus,
} = mod;

test('classifyFileKind recognizes Office, PDF, archive, image, and code files with distinct colors', () => {
  const xlsx = classifyFileKind('D:\\reports\\战报表 12.4.xlsx');
  assert.equal(xlsx.kind, 'excel');
  assert.equal(xlsx.label, 'Excel');
  assert.equal(xlsx.deliverableCard, true);

  const pptx = classifyFileKind('D:\\slides\\年度排行汇总.pptx');
  assert.equal(pptx.kind, 'powerpoint');
  assert.equal(pptx.label, 'PowerPoint');
  assert.equal(pptx.deliverableCard, true);

  const zip = classifyFileKind('C:\\Users\\sample\\Desktop\\新建文件夹 (7)\\自动化程序-v2.zip');
  assert.equal(zip.kind, 'archive');
  assert.equal(zip.label, '压缩包');
  assert.equal(zip.deliverableCard, true);

  const png = classifyFileKind('C:\\out\\件数榜.png');
  assert.equal(png.kind, 'image');
  assert.equal(png.deliverableCard, false);

  const ts = classifyFileKind('src/components/MessageItem.tsx');
  assert.equal(ts.kind, 'code');
  assert.equal(ts.previewableInPanel, true);
});

test('handles Windows paths containing spaces and balanced parentheses in Markdown links', () => {
  const rawPath =
    'C:\\Users\\sample\\Desktop\\新建文件夹 (7)\\工具 (10)\\工具交付-v2.zip';
  const md = `已更新并校验 [V2 压缩包](${rawPath})。`;

  const hrefs = extractMarkdownLinkHrefs(md);
  assert.deepEqual(hrefs, [rawPath]);

  const protectedMd = protectLocalFileMarkdownLinks(md);
  assert.equal(protectedMd, `已更新并校验 [V2 压缩包](<${rawPath}>)。`);

  assert.equal(
    normalizeLocalFilePath('file:///C:/Users/sample/Desktop/%E6%96%B0%E5%BB%BA%E6%96%87%E4%BB%B6%E5%A4%B9%20(7)/a.xlsx'),
    'C:\\Users\\sample\\Desktop\\新建文件夹 (7)\\a.xlsx'
  );
  assert.equal(normalizeLocalFilePath('https://example.com/a.xlsx'), null);
  assert.equal(
    normalizeLocalFilePath('out/report.pptx', 'D:\\workspace\\demo'),
    'D:\\workspace\\demo\\out\\report.pptx'
  );
});

test('extractDeliverableFilesFromMessage selects the single primary deliverable and filters noise', () => {
  const projectPath = 'D:\\workspace\\sales';
  const msg = {
    text: [
      '已生成 [可编辑 PPTX](file:///D:/workspace/sales/out/年度排行汇总.pptx) 与 [件数榜 PNG](file:///D:/workspace/sales/out/chart.png)。',
      '同时更新了 [12.4 快速打开版](out/汇总表12.4.xlsx)。',
    ].join('\n'),
    tools: [],
  };
  const changedFiles = [
    { path: 'out/年度排行汇总.pptx', status: 'A' },
    { path: 'out/汇总表12.4.xlsx', status: 'M' },
    { path: 'out/bundle.zip', status: '??' },
    { path: 'out/~$汇总表12.4.xlsx', status: '??' },
    { path: 'out/old.pptx', status: 'D' },
  ];

  // Ranked list prioritizes text-mentioned changed deliverables and excludes unmentioned/deleted/lock files
  const ranked = rankDeliverableFilesFromMessage(msg, changedFiles, projectPath);
  assert.deepEqual(
    ranked.map((d) => ({
      fileName: d.fileName,
      kind: d.kind,
      changeStatus: d.changeStatus,
    })),
    [
      { fileName: '年度排行汇总.pptx', kind: 'powerpoint', changeStatus: 'added' },
      { fileName: '汇总表12.4.xlsx', kind: 'excel', changeStatus: 'modified' },
    ]
  );

  // Single primary deliverable card returned for UI
  const deliverables = extractDeliverableFilesFromMessage(msg, changedFiles, projectPath);
  assert.deepEqual(
    deliverables.map((d) => ({
      fileName: d.fileName,
      kind: d.kind,
      changeStatus: d.changeStatus,
    })),
    [{ fileName: '年度排行汇总.pptx', kind: 'powerpoint', changeStatus: 'added' }]
  );

  // When two Excel workbooks changed in workspace, naming one in final reply selects ONLY that one
  const signInReply = {
    text: '已将 5 页原件 PDF（原件.pdf）整理到 `2026年12月骨干会签到表.xlsx` 并补齐核对标记。',
    tools: [],
  };
  const signInChanged = [
    { path: '2026年12月骨干会签到名单.xlsx', status: 'A' },
    { path: '2026年12月骨干会签到表.xlsx', status: 'M' },
  ];
  assert.deepEqual(
    extractDeliverableFilesFromMessage(signInReply, signInChanged, projectPath).map((d) => d.fileName),
    ['2026年12月骨干会签到表.xlsx']
  );

  // When reply does not name either workbook, newly generated (`added`) wins over `modified`
  const unnamedReply = {
    text: '转换已完成，生成脚本保留为 `build_list.py`。',
    tools: [],
  };
  assert.deepEqual(
    extractDeliverableFilesFromMessage(unnamedReply, signInChanged, projectPath).map((d) => d.fileName),
    ['2026年12月骨干会签到名单.xlsx']
  );

  const statusMap = buildChangedFileStatusMap(changedFiles, projectPath);
  assert.equal(
    lookupFileChangeStatus('D:\\workspace\\sales\\out\\汇总表12.4.xlsx', statusMap, projectPath),
    'modified'
  );
  assert.equal(
    lookupFileChangeStatus('d:\\workspace\\sales\\out\\年度排行汇总.pptx', statusMap, projectPath),
    'added'
  );
});
