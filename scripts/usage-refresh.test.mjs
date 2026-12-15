import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

async function loadModule(relPath) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(relPath, import.meta.url))],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'stub-electron',
        setup(builder) {
          builder.onResolve({ filter: /^electron$/ }, () => ({
            path: 'electron',
            namespace: 'stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export const app = { getPath: () => ${JSON.stringify(tmpdir())} };
              export const shell = { openExternal: async () => {} };
            `,
          }));
        },
      },
    ],
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
  );
}

const { collectCliQuotas, computeUsageAnalytics } = await loadModule('../electron/usage-stats.ts');
const { CodexRpcManager } = await loadModule('../electron/codex-rpc.ts');

function createTempCodexHome(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-usage-refresh-'));
  const oldCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = dir;
  t.after(() => {
    if (oldCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = oldCodexHome;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeFakeStore(overrides = {}) {
  const settings = {
    cliProviders: [
      {
        id: 'codex',
        presetId: 'codex',
        displayName: 'Codex',
        enabled: true,
        protocol: 'codex-app-server',
        binaryPath: '',
        args: [],
        builtIn: true,
      },
    ],
    ...overrides,
  };
  return {
    getSettings: () => settings,
    getSnapshot: () => ({ settings, projects: [], threads: [] }),
    getEffectiveSkillsForProject: () => [],
  };
}

test('Pi compaction without model identity is counted without creating a fake model or pricing it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-usage-compaction-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, 'thread.jsonl');
  const timestamp = new Date().toISOString();
  const records = [
    { type: 'message', id: 'reply', timestamp, message: {
      role: 'assistant', provider: 'example', model: 'test-model', usage: { input: 120, output: 20, cost: { total: 0.012 } },
    } },
    { type: 'compaction', id: 'native', timestamp, usage: { input: 32, output: 8, cacheRead: 5, cost: { total: 0.007 } } },
    { type: 'compaction', id: 'legacy', timestamp, provider: 'compaction', model: 'compaction', usage: { input: 80, output: 15 } },
    { type: 'compaction', id: 'known', timestamp, provider: 'example', model: 'test-model', usage: { input: 16, output: 4 } },
    { type: 'compaction', id: 'local', timestamp, tokensBefore: 9000 },
  ];
  writeFileSync(file, records.map((row) => JSON.stringify(row)).join('\n') + '\n');
  const settings = { modelPricing: {
    'compaction/compaction': { input: 1000, output: 1000, currency: 'USD' },
  } };
  const project = { id: 'project', name: 'Project', path: dir };
  const thread = { id: 'thread', projectId: project.id, sessionFile: file };
  const report = computeUsageAnalytics({
    getSnapshot: () => ({ settings, projects: [project], threads: [thread] }),
  });
  assert.equal(report.totals.totalTokens, 300);
  assert.equal(report.totals.turns, 1);
  assert.equal(report.totals.costUsd, 0.019);
  assert.equal(report.totals.modelCount, 1);
  assert.deepEqual(report.byModel.map((m) => [m.provider, m.model, m.totalTokens]), [
    ['example', 'test-model', 160],
  ]);
  const [projectReport] = report.byProject;
  assert.equal(projectReport.totalTokens, 300);
  assert.equal(projectReport.costUsd, 0.019);
  assert.deepEqual(projectReport.models.map((m) => m.model), ['test-model']);
  assert.equal(projectReport.topThreads[0].totalTokens, 300);
});

test('team usage appears by actual model and branched sessions do not double count it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sigma-team-stats-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modelUsage = [
    { provider: 'test-team-provider', model: 'test-scout', usage: { input: 30, output: 15, cost: { total: 0.01 } } },
    { provider: 'test-team-provider', model: 'test-reviewer', usage: { input: 80, output: 20, cost: { total: 0.02 } } },
  ];
  const row = { type: 'message', id: 'team-result', timestamp: new Date().toISOString(), message: {
    role: 'toolResult', toolName: 'agent_team', details: { agentTeamUsage: modelUsage },
  } };
  const project = { id: 'team-project', name: 'Project', path: dir };
  const threads = ['a', 'b'].map((id) => {
    const sessionFile = join(dir, id + '.jsonl');
    writeFileSync(sessionFile, JSON.stringify(row) + '\n');
    return { id, projectId: project.id, sessionFile };
  });
  const report = computeUsageAnalytics({getSnapshot: () => ({settings: {}, projects: [project], threads})});
  assert.deepEqual(report.byModel.map((item) => [item.model, item.totalTokens, item.costUsd]), [
    ['test-reviewer', 100, 0.02], ['test-scout', 45, 0.01],
  ]);
  assert.equal(report.totals.totalTokens, 145);
  assert.equal(report.totals.turns, 0);
  assert.equal(report.totals.toolCalls, 0);
  assert.equal(report.byProject[0].totalTokens, 145);
});

test('collectCliQuotas prefers live RPC result over cached or file snapshot', (t) => {
  const codexHome = createTempCodexHome(t);
  const sessionsDir = join(codexHome, 'sessions', '2026', '12', '05');
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(
    join(sessionsDir, 'rollout-1.jsonl'),
    JSON.stringify({
      timestamp: Date.now() - 60_000,
      payload: {
        rate_limits: {
          primary: { used_percent: 45, window_minutes: 300 },
          secondary: { used_percent: 30, window_minutes: 10080 },
        },
      },
    }) + '\n'
  );

  const now = Date.now();
  const res = collectCliQuotas(
    makeFakeStore(),
    {
      source: 'live',
      updatedAt: now,
      rateLimits: {
        planType: 'team',
        primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: now + 3_600_000 },
        secondary: { usedPercent: 25, windowDurationMins: 10080, resetsAt: now + 86_400_000 },
      },
    },
    { forceRefresh: true }
  );

  assert.equal(res.length, 1);
  assert.equal(res[0].status, 'available');
  assert.equal(res[0].sourceLabel, '实时 RPC 查询');
  assert.equal(res[0].updatedAt, now);
  assert.equal(res[0].windows[0].remainingPercent, 88);
  assert.equal(res[0].syncError, undefined);
});

test('collectCliQuotas prefers newer disk snapshot over stale in-memory cache and surfaces syncError', (t) => {
  const codexHome = createTempCodexHome(t);
  const sessionsDir = join(codexHome, 'sessions', '2026', '12', '05');
  mkdirSync(sessionsDir, { recursive: true });

  const staleTs = Date.now() - 3 * 3_600_000;
  const freshDiskTs = Date.now() - 120_000;
  writeFileSync(
    join(sessionsDir, 'rollout-fresh.jsonl'),
    JSON.stringify({
      timestamp: freshDiskTs,
      payload: {
        rate_limits: {
          plan_type: 'team',
          primary: { used_percent: 18, window_minutes: 300 },
          secondary: { used_percent: 28, window_minutes: 10080 },
        },
      },
    }) + '\n'
  );

  const res = collectCliQuotas(
    makeFakeStore(),
    {
      source: 'cached',
      updatedAt: staleTs,
      error: '连接超时',
      rateLimits: {
        planType: 'team',
        primary: { usedPercent: 0, windowDurationMins: 300 },
        secondary: { usedPercent: 24, windowDurationMins: 10080 },
      },
    },
    { forceRefresh: true }
  );

  assert.equal(res[0].status, 'available');
  assert.equal(res[0].sourceLabel, '最近 Codex 会话快照');
  assert.equal(res[0].updatedAt, freshDiskTs);
  assert.equal(res[0].windows[0].remainingPercent, 82);
  assert.equal(res[0].syncError, '连接超时');
});

test('collectCliQuotas with forceRefresh bypasses 30s disk snapshot cache', (t) => {
  const codexHome = createTempCodexHome(t);
  const sessionsDir = join(codexHome, 'sessions', '2026', '12', '05');
  mkdirSync(sessionsDir, { recursive: true });
  const file = join(sessionsDir, 'rollout-1.jsonl');

  writeFileSync(
    file,
    JSON.stringify({
      timestamp: Date.now() - 10_000,
      payload: {
        rate_limits: {
          primary: { used_percent: 10, window_minutes: 300 },
        },
      },
    }) + '\n'
  );
  const first = collectCliQuotas(makeFakeStore(), null, { forceRefresh: true });
  assert.equal(first[0].windows[0].remainingPercent, 90);

  // Immediately overwrite disk snapshot within 30s cache window
  writeFileSync(
    file,
    JSON.stringify({
      timestamp: Date.now(),
      payload: {
        rate_limits: {
          primary: { used_percent: 35, window_minutes: 300 },
        },
      },
    }) + '\n'
  );
  const second = collectCliQuotas(makeFakeStore(), null, { forceRefresh: true });
  assert.equal(second[0].windows[0].remainingPercent, 65);
});

test('CodexRpcManager.readLiveRateLimits probes one-shot app-server when no active runtime exists', async (t) => {
  const dir = createTempCodexHome(t);
  const fakeCliPath = join(dir, 'fake-codex.mjs');
  writeFileSync(
    fakeCliPath,
    `
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  const lines = buf.split(/\\r?\\n/);
  buf = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-test/1.0' } }) + '\\n');
    } else if (msg.method === 'account/rateLimits/read') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          rateLimits: {
            planType: 'team',
            primary: { usedPercent: 15, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
            secondary: { usedPercent: 26, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 }
          }
        }
      }) + '\\n');
    }
  }
});
`
  );

  const store = makeFakeStore({
    codexBinaryPath: fakeCliPath,
    cliProviders: [
      {
        id: 'codex',
        presetId: 'codex',
        displayName: 'Codex',
        enabled: true,
        protocol: 'codex-app-server',
        binaryPath: fakeCliPath,
        args: [],
        builtIn: true,
      },
    ],
  });

  const manager = new CodexRpcManager(store, () => {}, () => {});
  const live = await manager.readLiveRateLimits({ forceRefresh: true });
  assert.ok(live);
  assert.equal(live.source, 'live');
  assert.equal(live.rateLimits.primary.usedPercent, 15);
  assert.equal(live.rateLimits.secondary.usedPercent, 26);
});

test('Codex connection testing requires account status and verifies ChatGPT with the service', async (t) => {
  const dir = createTempCodexHome(t);
  const fake = join(dir, 'codex-auth.mjs');
  const store = makeFakeStore({ codexBinaryPath: fake });
  const manager = new CodexRpcManager(store, () => {}, () => {});

  async function check(account, failure) {
    writeFileSync(fake, `
      import readline from 'node:readline';
      for await (const line of readline.createInterface({input: process.stdin})) {
        const {id, method} = JSON.parse(line);
        let response;
        if (method === 'initialize') response = {result: {userAgent: 'codex-test'}};
        if (method === 'account/read') response = {result: {account: ${JSON.stringify(account)}, requiresOpenaiAuth: true}};
        if (method === 'account/rateLimits/read') response = ${JSON.stringify(failure
          ? {error: {message: 'HTTP 401 Unauthorized'}} : {result: {rateLimits: {}}})};
        if (response) console.log(JSON.stringify({id, ...response}));
      }
    `);
    return manager.testConnection();
  }

  const signedOut = await check(null);
  assert.equal(signedOut.ok, false);
  assert.match(signedOut.error, /尚未登录/);
  const rejected = await check({type: 'chatgpt'}, true);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /重新登录/);
  assert.match((await check({type: 'chatgpt'})).detail, /服务已通过验证/);
  assert.match((await check({type: 'apiKey'})).detail, /请求时验证/);
});
