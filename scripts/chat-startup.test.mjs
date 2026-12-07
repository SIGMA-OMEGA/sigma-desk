import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/chat-startup.ts', import.meta.url))],
  write: false,
  platform: 'node',
  format: 'esm',
});
const { sendPreparedPrompt } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

test('first prompt waits for CLI and preferences, not background UI data', async () => {
  const preparing = Promise.withResolvers();
  const metadata = Promise.withResolvers();
  const calls = [];
  const result = sendPreparedPrompt({ cancelled: false }, () => preparing.promise,
    async () => { calls.push('sent'); },
    async (state) => {
      calls.push(state);
      await metadata.promise;
      calls.push('synced');
    });

  assert.deepEqual(calls, []);
  preparing.resolve('prepared');
  await result;
  assert.deepEqual(calls, ['sent', 'prepared']);
  metadata.resolve();
  await metadata.promise;
  assert.deepEqual(calls, ['sent', 'prepared', 'synced']);
});

test('cancelling during startup still syncs the connected CLI without sending a prompt', async () => {
  const pending = { cancelled: false };
  const preparing = Promise.withResolvers();
  let synced = false;
  const result = sendPreparedPrompt(pending, () => preparing.promise,
    () => assert.fail('Cancelled prompt was sent'),
    () => { synced = true; });
  pending.cancelled = true;
  preparing.resolve();
  await result;
  assert.equal(synced, true);
});

test('a failed CLI connection does not attempt to send or sync a disconnected session', async () => {
  await assert.rejects(sendPreparedPrompt({ cancelled: false },
    async () => { throw new Error('connection failed'); },
    () => assert.fail('Prompt was sent without a connection'),
    () => assert.fail('UI sync started without a connection')), /connection failed/);
});
