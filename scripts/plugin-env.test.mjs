import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../electron/plugins-manager.ts', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const { PluginsManager } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

function setup(t, overrides = {}, settings = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'sigma-plugin-env-'));
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = cwd;
  t.after(() => {
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
    rmSync(cwd, { recursive: true, force: true });
  });
  let plugins = [{
    id: 'sample', path: join(cwd, 'plugins', 'package-sample'), enabled: true,
    mcpServer: { serverKey: 'sample', transport: 'stdio', command: 'sample' },
    envFields: [{ key: 'TOKEN', required: true }],
    ...overrides,
  }];
  const manager = new PluginsManager({
    getBaseDir: () => cwd, getPlugins: () => plugins, getSettings: () => settings,
    savePlugins: (next) => { plugins = next; },
  });
  return { manager, config: join(cwd, 'mcp.json'), stored: () => plugins[0].envValues };
}

test('browser connection settings do not alter a generic MCP manifest', (t) => {
  const settings = { browser: { agentBrowser: 'edge-existing', actuationMode: 'disabled' } };
  const { manager, config } = setup(t, {
    id: 'chrome-devtools', source: 'library', envFields: [],
    mcpServer: { serverKey: 'chrome-devtools', transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
  }, settings);
  const unrelated = { url: 'https://example.invalid/mcp' };
  writeFileSync(config, JSON.stringify({ mcpServers: { unrelated } }));
  manager.reconcileAllMcpEntries();
  const servers = JSON.parse(readFileSync(config, 'utf8')).mcpServers;
  assert.deepEqual(servers, {
    unrelated,
    'chrome-devtools': { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
  });
  assert.equal(manager.getEnvMcpStatus('chrome-devtools'), 'synced');
});

test('a credential save reports synchronization and preserves other MCP entries', (t) => {
  const { manager, config, stored } = setup(t);
  const other = { url: 'https://example.invalid/mcp' };
  writeFileSync(config, JSON.stringify({ mcpServers: { other } }));
  const result = manager.saveEnv('sample', { TOKEN: ' fake-token  ' });
  assert.equal(result.mcpSync, 'synced');
  assert.deepEqual(stored(), { TOKEN: 'fake-token' });
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')).mcpServers, {
    other, sample: { command: 'sample', args: [], env: { TOKEN: 'fake-token' } },
  });
  const cleared = manager.saveEnv('sample', { TOKEN: '  ' });
  assert.equal(cleared.mcpSync, 'missing-required');
  assert.equal(manager.getEnvMcpStatus('sample'), 'missing-required');
  assert.deepEqual(stored(), {});
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')).mcpServers, { other });
});

test('a malformed MCP file survives a credential save and synchronization can be retried', (t) => {
  const { manager, config, stored } = setup(t);
  writeFileSync(config, 'not valid JSON');
  assert.equal(manager.saveEnv('sample', { TOKEN: 'fake-token' }).mcpSync, 'failed');
  assert.equal(manager.getEnvMcpStatus('sample'), 'failed');
  assert.deepEqual(stored(), { TOKEN: 'fake-token' });
  assert.equal(readFileSync(config, 'utf8'), 'not valid JSON');
  writeFileSync(config, '{}');
  assert.equal(manager.saveEnv('sample', stored()).mcpSync, 'synced');
});

test('reopening derives sync state from already saved credentials without rewriting config', (t) => {
  const { manager, config } = setup(t, { envValues: { TOKEN: 'old-saved-token' } });
  assert.equal(manager.getEnvMcpStatus('sample'), 'failed');
  assert.equal(existsSync(config), false);
  const json = JSON.stringify({ mcpServers: {
    sample: { command: 'sample', args: [], env: { TOKEN: 'old-saved-token' } },
  } });
  writeFileSync(config, json);
  assert.equal(manager.getEnvMcpStatus('sample'), 'synced');
  assert.equal(readFileSync(config, 'utf8'), json);
  const stale = json.replace('old-saved-token', 'stale-token');
  writeFileSync(config, stale);
  assert.equal(manager.getEnvMcpStatus('sample'), 'failed');
  assert.equal(readFileSync(config, 'utf8'), stale);
});

test('a disabled plugin saves credentials without claiming MCP sync', (t) => {
  const { manager, config, stored } = setup(t, { enabled: false });
  assert.equal(manager.saveEnv('sample', { TOKEN: 'fake-token' }).mcpSync, 'disabled');
  assert.equal(manager.getEnvMcpStatus('sample'), 'disabled');
  assert.deepEqual(stored(), { TOKEN: 'fake-token' });
  assert.equal(existsSync(config), false);
});
