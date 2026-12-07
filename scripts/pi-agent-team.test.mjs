import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

import registerAgentTeam from '../electron/pi-team-extension.mjs';

test('team extension reports the active tool, not just registration', () => {
  const handlers = new Map();
  const statuses = [];
  let registered;
  let tools = [];
  registerAgentTeam({
    on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    registerTool: (tool) => { registered = tool.name; },
    getActiveTools: () => tools,
  });
  const ctx = { ui: { setStatus: (...args) => statuses.push(args) } };
  assert.equal(registered, 'agent_team');
  for (const onStart of handlers.get('session_start')) onStart({}, ctx);
  tools = ['agent_team'];
  for (const onStart of handlers.get('before_agent_start')) onStart({}, ctx);
  assert.deepEqual(statuses, [['sigma-agent-team', 'unavailable'], ['sigma-agent-team', 'ready']]);
});

test('parallel team result carries actual provider usage from both child processes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-team-usage-'));
  const old = process.env.PI_DESK_LAUNCH_SPEC;
  t.after(() => {
    if (old === undefined) delete process.env.PI_DESK_LAUNCH_SPEC;
    else process.env.PI_DESK_LAUNCH_SPEC = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const fake = join(dir, 'child.mjs');
  writeFileSync(fake, `
    const scout = process.argv.at(-1).includes('first job');
    const message = { role: 'assistant', provider: scout ? 'provider-a' : 'provider-b',
      model: 'configured', responseModel: scout ? 'actual-a' : 'actual-b', timestamp: Date.now(),
      usage: {input: 30, output: 15, cost: {total: 0.01}}, content: [{type:'text',text:'done'}] };
    console.log(JSON.stringify({type:'message_end',message}));
  `);
  process.env.PI_DESK_LAUNCH_SPEC = JSON.stringify({ command: process.execPath, prefixArgs: [fake] });
  let team;
  registerAgentTeam({on: () => {}, registerTool: (tool) => { team = tool; }});
  const result = await team.execute('test', {tasks:[
    {role:'scout',task:'first job'}, {role:'reviewer',task:'second job'}
  ]}, undefined, undefined, {cwd:dir});
  assert.deepEqual(result.details.agentTeamUsage.map(({provider,model,usage}) => [provider,model,usage.input,usage.cost.total]), [
    ['provider-a','actual-a',30,0.01], ['provider-b','actual-b',30,0.01],
  ]);
});

test('a prompt racing a team toggle uses one updated runtime and preserves in-flight turns', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-team-runtime-'));
  const fakePi = join(dir, 'fake-pi.mjs');
  const entry = join(dir, 'manager.cjs');
  const launches = join(dir, 'launches.jsonl');
  await build({
    entryPoints: [fileURLToPath(new URL('../electron/pi-rpc.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', outfile: entry,
  });
  copyFileSync(new URL('../electron/pi-team-extension.mjs', import.meta.url), join(dir, 'pi-team-extension.mjs'));
  writeFileSync(fakePi, `
    import fs from 'node:fs';
    import readline from 'node:readline';
    const args = process.argv.slice(2);
    const enabled = args.some(arg => arg.endsWith('pi-team-extension.mjs'));
    const send = data => console.log(JSON.stringify(data));
    fs.appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ enabled, prompt: args.includes('--append-system-prompt') && args.some(arg => arg.includes('实际调用')) }) + '\\n');
    if (enabled) send({type:'extension_ui_request',method:'setStatus',statusKey:'sigma-agent-team',statusText:'ready'});
    const rpc = readline.createInterface({input:process.stdin});
    for await (const line of rpc) {
      const cmd = JSON.parse(line);
      if (cmd.type === 'prompt') send({type:'agent_start'});
      if (cmd.type === 'test_settle') send({type:'agent_settled'});
      send({type:'response',id:cmd.id,success:true,data:{enabled}});
    }
  `);
  const { PiRpcManager } = await import(pathToFileURL(entry));
  const settings = { piBinaryPath: fakePi, agentTeamEnabled: false, appendSystemPrompt: '' };
  const thread = { id: 'thread', projectId: 'project', permissionMode: 'full', sessionFile: join(dir, 'thread.jsonl') };
  const getLaunches = () => readFileSync(launches, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const store = {
    getSettings: () => settings,
    getThread: () => thread,
    getProject: () => ({ id: 'project', path: dir }),
    getEffectiveSkillsForProject: () => [],
    getPlugins: () => [],
    formatRulesPromptForProject: () => ({ text: '', signature: '' }),
    formatMemoryPromptForProject: () => ({ text: '', signature: '' }),
  };
  const manager = new PiRpcManager(store, () => {}, () => {});
  t.after(async () => {
    await manager.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });
  await manager.ensureRuntime(thread.id);
  assert.equal(manager.getStatus(thread.id).agentTeamLoaded, undefined);
  settings.agentTeamEnabled = true;
  const [, first] = await Promise.all([
    manager.restartAllActiveForSkillsChange(false),
    manager.sendCommand(thread.id, { type: 'prompt' }),
  ]);
  assert.deepEqual(getLaunches(), [{ enabled: false, prompt: false }, { enabled: true, prompt: true }]);
  assert.equal(first.enabled, true);
  assert.equal(manager.getStatus(thread.id).agentTeamLoaded, true);

  settings.disableExtensions = true;
  await manager.restartAllActiveForSkillsChange(false);
  assert.equal(manager.getStatus(thread.id).state, 'streaming');
  await manager.sendCommand(thread.id, { type: 'test_settle' });
  const next = await manager.sendCommand(thread.id, { type: 'prompt' });
  assert.equal(next.enabled, false);
  assert.deepEqual(getLaunches().at(-1), { enabled: false, prompt: false });
  await manager.sendCommand(thread.id, { type: 'test_settle' });

  settings.disableExtensions = false;
  thread.permissionMode = 'readonly';
  await manager.ensureRuntime(thread.id);
  assert.deepEqual(getLaunches().at(-1), { enabled: false, prompt: false });
});
