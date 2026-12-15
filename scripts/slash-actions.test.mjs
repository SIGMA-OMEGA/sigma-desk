import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/slash-actions.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { BUILTIN_SLASH_ACTIONS, parseBuiltinSlashCommand, resolveThreadMentionsInPrompt } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('exposes all Antigravity-aligned built-in slash commands', () => {
  const names = BUILTIN_SLASH_ACTIONS.map((a) => a.name);
  for (const expected of ['btw', 'goal', 'compact', 'schedule', 'browser', 'plan', 'grill-me', 'teamwork', 'learn', 'boost', 'review']) {
    assert.ok(names.includes(expected), `missing slash command ${expected}`);
  }
});

test('parses immediate UI slash commands and prompt-expanding commands accurately', () => {
  assert.deepEqual(parseBuiltinSlashCommand('/btw 帮我查一下这个报错'), {
    kind: 'btw',
    command: 'btw',
    arg: '帮我查一下这个报错',
  });
  assert.equal(parseBuiltinSlashCommand('/compact')?.kind, 'compact');
  assert.equal(parseBuiltinSlashCommand('/schedule')?.kind, 'schedule-view');

  const sched = parseBuiltinSlashCommand('/schedule 每天早上 9 点汇总待办');
  assert.equal(sched?.kind, 'prompt');
  assert.match(sched.expandedPrompt, /sigma_save_automation/);

  const grill = parseBuiltinSlashCommand('/grill-me 登录模块重构');
  assert.equal(grill?.kind, 'prompt');
  assert.match(grill.expandedPrompt, /sigma_ask_user/);

  const team = parseBuiltinSlashCommand('/teamwork 搭建数据看板');
  assert.equal(team?.kind, 'prompt');
  assert.equal(team?.enableAgentTeam, true);

  const learn = parseBuiltinSlashCommand('/learn');
  assert.equal(learn?.kind, 'prompt');
  assert.match(learn.expandedPrompt, /sigma_save_skill/);

  assert.equal(parseBuiltinSlashCommand('/skill:demo hello'), null);
  assert.equal(parseBuiltinSlashCommand('普通消息'), null);
});

test('resolves @会话 mentions to structured historical thread references', () => {
  const threads = [
    { id: 't_1', title: '优化 发现模型 UI' },
    { id: 't_2', title: 'PDF 转 Excel' },
  ];
  const resolved = resolveThreadMentionsInPrompt('参考 @会话:优化-发现模型-UI 和 @会话:PDF-转-Excel 的方案', threads);
  assert.match(resolved, /threadId: t_1/);
  assert.match(resolved, /threadId: t_2/);
  assert.match(resolved, /sigma_session_search/);
  assert.equal(resolveThreadMentionsInPrompt('无提及内容', threads), '无提及内容');
});
