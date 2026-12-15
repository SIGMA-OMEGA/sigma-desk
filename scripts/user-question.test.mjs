import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/user-question.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});

const { normalizeUserQuestions, piUserQuestion, readQuestionAnswers, stripQuestionNumberPrefix } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

test('strips model-added question prefixes like 3) while keeping leading dates like 4.15 intact', () => {
  assert.equal(
    stripQuestionNumberPrefix('3) 4.15、6.10、6.24 缺会议通知，怎么处理?'),
    '4.15、6.10、6.24 缺会议通知，怎么处理?'
  );
  assert.equal(
    stripQuestionNumberPrefix('4.15、6.10、6.24 缺会议通知，怎么处理?'),
    '4.15、6.10、6.24 缺会议通知，怎么处理?'
  );
  assert.equal(stripQuestionNumberPrefix('1. 日期放在文件名的哪个位置?'), '日期放在文件名的哪个位置?');
  assert.equal(stripQuestionNumberPrefix('（2）选择输出格式'), '选择输出格式');
  assert.equal(stripQuestionNumberPrefix('第3题：是否保留原文件？'), '是否保留原文件？');
});

test('promotes recommended option to first position and preserves exact label for wire validation', () => {
  const title =
    'SigmaDesk.question:' +
    JSON.stringify({
      question: '“时间”用哪个日期？',
      options: [
        { label: '开票日期' },
        { label: '乘车日期（当前）', recommended: true },
        { label: '乘车日期简写' },
      ],
    });

  const questions = piUserQuestion(title);
  assert.equal(questions.length, 1);
  assert.deepEqual(
    questions[0].options.map((o) => ({ label: o.label, recommended: Boolean(o.recommended) })),
    [
      { label: '乘车日期（当前）', recommended: true },
      { label: '开票日期', recommended: false },
      { label: '乘车日期简写', recommended: false },
    ]
  );

  const answers = readQuestionAnswers(questions, { answer: { answers: ['乘车日期（当前）'] } });
  assert.deepEqual({ ...answers }, { answer: { answers: ['乘车日期（当前）'] } });
});

test('detects (Recommended) / （推荐） label markers and keeps at most one recommended option', () => {
  const questions = normalizeUserQuestions([
    {
      id: 'q1',
      question: '导出格式？',
      options: [
        { label: 'CSV' },
        { label: 'Excel (.xlsx) (Recommended)' },
        { label: '（推荐）PDF' },
      ],
      isOther: false,
    },
  ]);

  assert.equal(questions[0].options[0].label, 'Excel (.xlsx) (Recommended)');
  assert.equal(questions[0].options[0].recommended, true);
  assert.equal(questions[0].options[1].recommended, undefined);
  assert.equal(questions[0].options[2].recommended, undefined);

  assert.deepEqual(
    { ...readQuestionAnswers(questions, { q1: { answers: ['Excel (.xlsx) (Recommended)'] } }) },
    { q1: { answers: ['Excel (.xlsx) (Recommended)'] } }
  );
});
