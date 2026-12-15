import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from '../electron/cli-engines'; export { PiRpcManager } from '../electron/pi-rpc';",
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  platform: 'node', format: 'cjs', bundle: true, write: false, external: ['electron'],
});
const require = createRequire(import.meta.url);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', outputFiles[0].text)(
  (name) => name === 'electron' ? { app: { getPath: () => tmpdir() }, shell: {} } : require(name),
  compiled,
  compiled.exports,
);
const { checkAllCliEngines, launchCliEngineLogin, PiRpcManager } = compiled.exports;

test('Codex checks the active CLI account and does not treat a configured key as signed in', async (t) => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'sigma-codex-login-'));
  const homeKey = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const original = Object.fromEntries([homeKey, 'CODEX_HOME', 'OPENAI_API_KEY'].map((key) => [key, process.env[key]]));
  process.env[homeKey] = root;
  process.env.CODEX_HOME = path.join(root, 'active-codex-home');
  delete process.env.OPENAI_API_KEY;
  t.after(async () => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(path.dirname(root), temp);
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(root, '.codex'));
  await writeFile(path.join(root, '.codex', 'auth.json'), '{"tokens":{}}');
  const fake = path.join(root, 'codex.mjs');
  const writeStatus = (message, exitCode) => writeFile(fake, `
    const args = process.argv.slice(2);
    if (args[0] === '--version') console.log('codex-cli 1.2.3');
    if (args[1] === 'status') { console.error(${JSON.stringify(message)}); process.exitCode = ${exitCode}; }
  `);
  const provider = { id: 'codex', presetId: 'codex', protocol: 'codex-app-server', enabled: true, binaryPath: fake };
  const store = { getSettings: () => ({ cliProviders: [provider] }), updateSettings: () => assert.fail('Unverified login was persisted') };
  const status = async () => (await checkAllCliEngines(store)).engines[0];

  await writeStatus('Not logged in', 1);
  assert.equal((await status()).authState, 'unauthenticated');
  const login = await new Promise((resolve) => launchCliEngineLogin('codex', store, (event) => {
    if (event.state === 'success' || event.state === 'error') resolve(event);
  }));
  assert.equal(login.state, 'error');
  assert.match(login.error, /仍未确认登录/);

  await writeStatus('API key configured - masked-example', 0);
  const key = await status();
  assert.equal(key.loggedIn, false);
  assert.equal(key.authState, 'unchecked');
  assert.match(key.authDetail, /请求时验证/);
  assert.doesNotMatch(key.authDetail, /masked-example/);

  await writeStatus('Logged in using ChatGPT', 0);
  assert.equal((await status()).loggedIn, true);
  await writeStatus('Warning: the config could not be read', 0);
  assert.equal((await status()).authState, 'unchecked');
});

test('Windows finds npm Pi with stale PATH and probes the declared entry', { skip: process.platform !== 'win32' }, async (t) => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'sigma-cli 中文-'));
  const env = {
    PATH: path.dirname(process.execPath),
    APPDATA: path.join(root, 'Roaming'),
    NPM_CONFIG_PREFIX: '',
    PI_CODING_AGENT_DIR: path.join(root, 'pi-agent'),
  };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(async () => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(path.dirname(root), temp);
    await rm(root, { recursive: true, force: true });
  });

  const prefix = path.join(env.APPDATA, 'npm');
  const packageDir = path.join(prefix, 'node_modules', '@earendil-works', 'pi-coding-agent');
  const entry = path.join(packageDir, 'dist', 'bundle', 'cli.js');
  await mkdir(path.dirname(entry), { recursive: true });
  await writeFile(path.join(prefix, 'pi.cmd'), '@exit /b 99\r\n');
  await writeFile(path.join(packageDir, 'package.json'), JSON.stringify({
    name: '@earendil-works/pi-coding-agent', bin: { pi: 'dist/bundle/cli.js' },
  }));
  await writeFile(path.join(packageDir, 'dist', 'cli.js'), 'process.exit(99);');
  await writeFile(entry, "console.log('1.6.0');");
  const provider = { id: 'pi', presetId: 'pi', protocol: 'pi-rpc', enabled: true, binaryPath: '' };
  const codex = { id: 'codex', presetId: 'codex', protocol: 'codex-app-server', enabled: true, binaryPath: path.join(root, 'missing-codex.exe') };
  const store = { getSettings: () => ({ defaultEngine: 'codex', cliProviders: [provider, codex] }) };
  const { engines: [found, missingDefault] } = await checkAllCliEngines(store);
  assert.equal(found.version, '1.6.0');
  assert.equal(found.installed, true);
  assert.equal(found.resolvedPath, entry);
  assert.equal(found.loggedIn, false);
  assert.equal(found.authState, 'unauthenticated');
  assert.match(found.authDetail, /Pi CLI 已安装.*\/login/);
  assert.equal(found.binaryPath, '');
  assert.equal(missingDefault.installed, false);

  await writeFile(entry, 'process.exit(1);');
  const { engines: [broken] } = await checkAllCliEngines(store);
  assert.equal(broken.installed, false);
  assert.equal(broken.detectionFailed, true);
  assert.equal(broken.authState, 'unchecked');

  process.env.APPDATA = path.join(root, 'missing');
  const { engines: [missing] } = await checkAllCliEngines(store);
  assert.equal(missing.installed, false);
  assert.equal(missing.detectionFailed, undefined);
  assert.equal(missing.authState, 'not_installed');
});

test('Windows detects and starts a standalone Pi script in the user agent directory', { skip: process.platform !== 'win32' }, async (t) => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'sigma-pi 独立安装-'));
  const env = { PATH: path.dirname(process.execPath), APPDATA: path.join(root, 'Roaming'), npm_config_prefix: '', USERPROFILE: root };
  const original = Object.fromEntries([...Object.keys(env), 'PI_CODING_AGENT_DIR'].map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  delete process.env.PI_CODING_AGENT_DIR;
  t.after(async () => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(path.dirname(root), temp);
    await rm(root, { recursive: true, force: true });
  });

  const fakePi = `
    import { createInterface } from 'node:readline';
    if (process.argv.includes('--version')) console.log('1.8.0');
    else if (process.argv.includes('rpc')) {
      const input = createInterface({ input: process.stdin });
      for await (const wire of input) {
        const request = JSON.parse(wire);
        if (request.type === 'get_available_models') {
          console.log(JSON.stringify({ type: 'response', id: request.id, data: { models: [{ id: 'fixture-model' }] } }));
        }
      }
    }
  `;
  const writeEntry = async (agentDirectory) => {
    const entry = path.join(agentDirectory, 'bin', 'pi-cli.mjs');
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(entry, fakePi);
    return entry;
  };
  const provider = { id: 'pi', presetId: 'pi', protocol: 'pi-rpc', enabled: true, binaryPath: '' };
  const store = { getSettings: () => ({ cliProviders: [provider] }) };
  const runtime = new PiRpcManager(store, () => {}, () => {});
  const defaultEntry = await writeEntry(path.join(root, '.pi', 'agent'));
  const { engines: [found] } = await checkAllCliEngines(store);
  assert.equal(found.installed, true);
  assert.equal(found.version, '1.8.0');
  assert.equal(found.resolvedPath, defaultEntry);
  assert.equal(found.authState, 'unauthenticated');
  assert.deepEqual(await runtime.listAvailableModels(), [{ id: 'fixture-model' }]);

  process.env.PI_CODING_AGENT_DIR = path.join(root, '自定义 Pi');
  assert.equal(runtime.checkInstallation().found, false);
  const configuredEntry = await writeEntry(process.env.PI_CODING_AGENT_DIR);
  assert.equal(runtime.checkInstallation().resolvedPath, configuredEntry);
  assert.equal(new PiRpcManager({ getSettings: () => ({ piBinaryPath: defaultEntry }) }).checkInstallation().resolvedPath, defaultEntry);
});

test('a broken or slow CLI does not erase other results or look uninstalled', async (t) => {
  const temp = path.resolve(tmpdir());
  const folder = await mkdtemp(path.join(temp, 'sigma-cli-detection-'));
  t.after(async () => {
    assert.equal(path.dirname(folder), temp);
    await rm(folder, { recursive: true, force: true });
  });
  const priorDirectory = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = folder;
  t.after(() => {
    if (priorDirectory === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = priorDirectory;
  });

  const valid = path.join(folder, 'valid-pi.mjs');
  const slow = path.join(folder, 'slow-pi.mjs');
  await writeFile(valid, "console.log('1.2.3');\n");
  await writeFile(slow, 'setTimeout(() => {}, 15_000);\n');
  const provider = (id, binaryPath, protocol = 'pi-rpc') => ({
    id, binaryPath, protocol, presetId: protocol === 'pi-rpc' ? 'pi' : 'opencode',
    displayName: id, enabled: true,
  });
  const providers = [
    provider('valid', valid),
    provider('invalid-config', 3),
    provider('slow-version', slow),
    provider('missing', path.join(folder, 'missing.exe'), 'acp'),
  ];
  const result = await checkAllCliEngines({ getSettings: () => ({ cliProviders: providers }) });
  const [installed, invalid, timedOut, missing] = result.engines;
  assert.equal(installed.installed, true);
  assert.equal(installed.version, '1.2.3');
  assert.equal(invalid.detectionFailed, true);
  assert.match(invalid.authDetail, /检测失败/);
  assert.equal(timedOut.detectionFailed, true);
  assert.match(timedOut.authDetail, /检测超时/);
  assert.equal(missing.authState, 'not_installed');
  assert.equal(missing.detectionFailed, undefined);
});
