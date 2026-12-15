import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/chat-preferences.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { preferredChatEngine, matchingChatModel, draftThinkingLevels, applyChatPreference } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const defaultModel = { id: 'shared-id', provider: 'default', reasoning: true };
test('Pi local and cloud models use the same advertised levels and keep explicit choices', async () => {
  for (const provider of ['sigma-local-llama', 'cloud']) {
    const model = { provider, id: 'qwen3-1.7b', reasoning: true };
    const levels = ['off', 'low', 'high'];
    assert.deepEqual(draftThinkingLevels(model, model, levels), levels);
    for (const thinkingLevel of ['low', 'off']) {
      const state = { model, thinkingLevel };
      await applyChatPreference({ model }, [model], state, levels, () => assert.fail('unexpected override'));
    }
  }
});

const preferredModel = { id: 'shared-id', provider: 'custom', reasoning: true };
const preference = { model: { id: preferredModel.id, provider: preferredModel.provider }, thinkingLevel: 'high' };

function fakeCli(models, levelsAfterSwitch = ['low', 'medium', 'high']) {
  let state = { model: defaultModel, thinkingLevel: 'medium' };
  const calls = [];
  return {
    calls,
    initialState: state,
    command: async (payload) => {
      calls.push(payload);
      switch (payload.type) {
        case 'set_model':
          state = { model: matchingChatModel(models, { id: payload.modelId, provider: payload.provider }), thinkingLevel: 'low' };
          return state.model;
        case 'get_state':
          return state;
        case 'get_available_thinking_levels':
          return { levels: levelsAfterSwitch };
        case 'set_thinking_level':
          state = { ...state, thinkingLevel: payload.level };
          return null;
        default:
          assert.fail(`Unexpected command ${payload.type}`);
      }
    },
  };
}

test('uses the last selected enabled CLI or falls back to configured default', () => {
  const providers = [{ id: 'pi', enabled: true }, { id: 'codex', enabled: true }];
  const recent = { engine: 'codex', byEngine: {} };
  const settings = { defaultEngine: 'pi', cliProviders: providers };
  assert.equal(preferredChatEngine(recent, settings), 'codex');
  assert.equal(preferredChatEngine({ byEngine: {} }, settings), 'pi');
  providers[1].enabled = false;
  assert.equal(preferredChatEngine(recent, settings), 'pi');
});

test('finds the exact provider and model pair for the draft preview', () => {
  assert.equal(matchingChatModel([defaultModel, preferredModel], preference.model), preferredModel);
  assert.equal(matchingChatModel([defaultModel], preference.model), undefined);
  assert.deepEqual(draftThinkingLevels({ ...preferredModel, supportedEfforts: ['low', 'high'] }, defaultModel, ['medium']), ['low', 'high']);
  assert.deepEqual(draftThinkingLevels(preferredModel, defaultModel, ['low', 'high'], { ...preference, thinkingLevel: 'xhigh' }), ['low', 'high', 'xhigh']);
});

test('sets the model before validating and applying the thinking level', async () => {
  const models = [defaultModel, preferredModel];
  const cli = fakeCli(models);
  const result = await applyChatPreference(preference, models, cli.initialState, ['low', 'medium'], cli.command);
  assert.deepEqual(result.state, { model: preferredModel, thinkingLevel: 'high' });
  assert.deepEqual(cli.calls.map(({ type }) => type), ['set_model', 'get_state', 'get_available_thinking_levels', 'set_thinking_level', 'get_state']);
  assert.equal(cli.calls[0].provider, 'custom');
});

test('falls back quietly if the saved model is missing or its effort is unavailable', async () => {
  const unlisted = fakeCli([defaultModel]);
  const fallback = await applyChatPreference(preference, [defaultModel], unlisted.initialState, ['medium'], unlisted.command);
  assert.equal(fallback.state, unlisted.initialState);
  assert.deepEqual(unlisted.calls, []);

  const models = [defaultModel, preferredModel];
  const cli = fakeCli(models, ['low']);
  const supported = await applyChatPreference(preference, models, cli.initialState, ['medium', 'high'], cli.command);
  assert.deepEqual(supported.state, { model: preferredModel, thinkingLevel: 'low' });
  assert.equal(cli.calls.some(({ type }) => type === 'set_thinking_level'), false);
});

test('skips redundant writes if the CLI already matches the saved settings', async () => {
  const state = { model: preferredModel, thinkingLevel: 'high' };
  const result = await applyChatPreference(preference, [preferredModel], state, ['medium', 'high'], () => assert.fail('Unexpected write'));
  assert.equal(result.state, state);
});
