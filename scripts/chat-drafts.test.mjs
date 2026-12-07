import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/chat-drafts.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { consumeNewChatDraft, newChatDraftKey, patchNewChatDraft } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('reopening the same new-chat entry restores its text, attachments and target without mixing drafts', () => {
  const general = newChatDraftKey();
  const project = newChatDraftKey('project-a');
  const standalone = newChatDraftKey('__conversations__');
  const attachments = [{ kind: 'file', path: 'notes.md' }];
  let drafts = patchNewChatDraft({}, general, { text: '继续编辑', attachments, projectId: 'project-a' });
  drafts = patchNewChatDraft(drafts, project, { text: '新的项目草稿' });
  drafts = patchNewChatDraft(drafts, standalone, { text: '独立对话' });
  assert.deepEqual(drafts[newChatDraftKey(null)], { text: '继续编辑', attachments, projectId: 'project-a' });
  assert.equal(drafts[newChatDraftKey('project-a')].text, '新的项目草稿');
  assert.equal(drafts[newChatDraftKey('__conversations__')].text, '独立对话');
});

test('creating a conversation consumes only the submitted draft; edits while creating stay intact', () => {
  const general = newChatDraftKey();
  const project = newChatDraftKey('project-a');
  const attachments = [{ kind: 'file', path: 'notes.md' }];
  let drafts = patchNewChatDraft({}, general, { text: ' 已发送 ', attachments });
  drafts = patchNewChatDraft(drafts, project, { text: '项目草稿' });
  const editedText = patchNewChatDraft(drafts, general, { text: '继续输入' });
  const editedFiles = patchNewChatDraft(drafts, general, { attachments: [] });
  assert.equal(consumeNewChatDraft(editedText, general, '已发送', attachments), editedText);
  assert.equal(consumeNewChatDraft(editedFiles, general, '已发送', attachments), editedFiles);
  assert.deepEqual(consumeNewChatDraft(drafts, general, '已发送', attachments), {
    [project]: { text: '项目草稿' },
  });
  assert.deepEqual(consumeNewChatDraft(patchNewChatDraft({}, general, { text: '语音消息' }), general, '语音消息', []), {});
});
