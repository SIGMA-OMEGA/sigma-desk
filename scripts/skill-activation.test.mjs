import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import registerCore from '../electron/pi-desk-core-extension.mjs';

async function loadTs(relativePath) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

test('skill changes require a direct request or the confirmation option', async (t) => {
  const { piUserQuestion, readQuestionAnswers } = await loadTs('../electron/user-question.ts');
  const registration = new Map();
  let beforeStart;
  registerCore({
    registerTool: (tool) => registration.set(tool.name, tool),
    on: (name, fn) => {
      if (name === 'before_agent_start') beforeStart = fn;
    },
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    calls.push([url, JSON.parse(request.body)]);
    return { ok: true, text: async () => '{"ok":true}' };
  });
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  process.env.PI_DESK_BRIDGE_URL = 'http://127.0.0.1:1';
  process.env.PI_DESK_BRIDGE_TOKEN = 'test';
  delete process.env.PI_DESK_PERMISSION_MODE;

  const scope = registration.get('sigma_set_skill_scope');
  const params = { skillIdOrName: 'invoice', scopeMode: 'current_project' };
  let selectCount = 0;
  let selected;
  const ctx = { ui: { select: async (title, labels) => {
    selectCount += 1;
    const questions = piUserQuestion(title);
    assert.equal(questions[0].allowCustom, false);
    assert.equal(readQuestionAnswers(questions, { answer: { answers: ['其他文本'] } }), null);
    return selected === 'confirm' ? labels[0] : selected;
  } } };
  const execute = () => scope.execute('id', params, undefined, undefined, ctx);
  beforeStart({ prompt: '帮我找 invoice 技能' });
  await execute();
  selected = '取消';
  await execute();
  assert.equal(calls.length, 0);
  selected = 'confirm';
  await execute();
  assert.equal(calls.length, 1);
  beforeStart({ prompt: '请帮我启用 invoice 技能' });
  await execute();
  assert.equal(selectCount, 3);
  assert.equal(calls.length, 2);
});

test('skill activity uses confirmed invocation and successful reads', async () => {
  const { observedSkills } = await loadTs('../src/skill-activity.ts');
  const skill = { name: 'invoice', path: 'C:\\desk\\invoice' };
  const read = { name: 'read', args: { path: 'C:/desk/invoice/SKILL.md' }, output: 'Run the workflow', status: 'done' };
  const command = { name: 'bash', args: { command: 'Get-Content "C:/desk/invoice/SKILL.md"' }, status: 'done', output: '---\nname: invoice\n---\nRun the workflow' };
  assert.deepEqual(observedSkills(undefined, [{ ...read, status: 'error' }], [skill]), []);
  assert.deepEqual(observedSkills(undefined, [read, command], [skill]), ['invoice']);
  assert.deepEqual(observedSkills(undefined, [command], [skill]), ['invoice']);
  assert.deepEqual(observedSkills('sigma-deep-research', [], [skill]), ['sigma-deep-research']);
});

test('external agents load a manual skill only from a leading command', async (t) => {
  const { buildExternalCliSkillInjection } = await loadTs('../electron/skills-manager.ts');
  const directory = mkdtempSync(join(tmpdir(), 'sigma-skill-trigger-'));
  const file = join(directory, 'SKILL.md');
  t.after(() => {
    rmSync(file, { force: true });
    rmdirSync(directory);
  });
  writeFileSync(file, '---\nname: sigma-deep-research\ndescription: Research\n---\nCheck primary sources.');
  const store = {
    getEffectiveSkillsForProject: () => [{ name: 'sigma-deep-research', path: directory, disableModelInvocation: true }],
    formatRulesPromptForProject: () => ({ text: '' }),
    formatMemoryPromptForProject: () => ({ text: '' }),
  };
  const inject = (userMessage) => buildExternalCliSkillInjection({ store, engineId: 'codex', userMessage, lastInjectedSignature: '' });
  const question = '哪里能找到 /skill:sigma-deep-research';
  assert.equal(inject(question).promptText, question);
  const invocation = inject('/skill:sigma-deep-research 调研公开资料');
  assert.equal(invocation.invokedSkill, 'sigma-deep-research');
  assert.match(invocation.promptText, /Check primary sources/);
});
