import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './local-models'; export * from './model-discovery';",
    resolveDir: fileURLToPath(new URL('../electron/', import.meta.url)),
  },
  write: false, bundle: true, platform: 'node', format: 'esm',
});
const {
  discoverLocalModels,
  discoverLanModels,
  isPrivateLanIpv4,
  parseArpNeighbors,
  parsePorts,
  serverBaseUrl,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigma-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'models.json') };
}

test('fixed loopback catalogues only, excludes cloud and embeddings, no duplicates on rescan', async t => {
  const { dir, file } = fixture(t);
  const urls = [];
  const read = async url => {
    urls.push(url);
    switch (new URL(url).port) {
      case '11434': return { models: [{ name: 'qwen3:1.7b' }, { name: 'qwen3:cloud' }, { name: 'nomic-embed-text' }] };
      case '8080': return { data: [{ object: 'model', id: 'qwen3-1.7b', meta: { n_ctx: 32768 }, max_output_tokens: 12288 }, { object: 'model', id: 'qwen3-1.7b' }] };
      case '1234': return { data: [{ object: 'model', id: 'team/chat', context_length: '131072', max_completion_tokens: 32768 }, { object: 'model', id: '!bad' }] };
      default: throw new Error('offline');
    }
  };
  assert.deepEqual(await discoverLocalModels(dir, read), { found: 3, added: 3 });
  assert.deepEqual(urls.sort(), [11434,1234,8000,8080,5001,9997,30000].map(p =>
    'http://127.0.0.1:' + p + (p === 11434 ? '/api/tags' : '/v1/models')).sort());
  const saved = fs.readFileSync(file, 'utf8');
  const providers = JSON.parse(saved).providers;
  for (const provider of Object.values(providers)) {
    assert.equal(provider.models[0].reasoning, true);
    assert.deepEqual(provider.models[0].input, ['text', 'image']);
  }
  assert.equal(providers['sigma-local-llama'].models[0].maxTokens, 12288);
  assert.equal(providers['sigma-local-lmstudio'].models[0].contextWindow, 131072);
  assert.equal(providers['sigma-local-lmstudio'].models[0].maxTokens, 32768);
  assert.equal(providers['sigma-local-ollama'].models[0].maxTokens, undefined);
  assert.equal(providers['sigma-local-llama'].models[0].compat, undefined);
  assert.equal(providers['sigma-local-llama'].models[0].thinkingLevelMap, undefined);
  assert.equal(JSON.parse(saved).providers['sigma-local-llama'].models[0].contextWindow, 32768);
  assert.deepEqual(await discoverLocalModels(dir, read), { found: 3, added: 0 });
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

test('preserves private and existing localhost providers, appends only to managed entries', async t => {
  const { dir, file } = fixture(t);
  const providers = { existing: { baseUrl: 'http://localhost:1234/v1/', apiKey: 'custom' }, remote: { models: [{ id: 'original' }] } };
  fs.writeFileSync(file, JSON.stringify({ providers, extra: 42 }));
  const read = id => async url => url.endsWith('/v1/models') ? { data: [{ object: 'model', id }] } : {};
  assert.equal((await discoverLocalModels(dir, read('one'))).added, 5);
  assert.equal((await discoverLocalModels(dir, read('two'))).added, 5);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.providers.remote, providers.remote);
  assert.deepEqual(saved.providers.existing, providers.existing);
  assert.equal(saved.extra, 42);
  assert.deepEqual(saved.providers['sigma-local-vllm'].models.map(m => m.id), ['one','two']);
  assert.equal(saved.providers['sigma-local-lmstudio'], undefined);
});

test('offline hosts do not create a config and invalid JSON is never replaced', async t => {
  const { dir, file } = fixture(t);
  await discoverLocalModels(dir, async () => null);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, '{invalid');
  await assert.rejects(discoverLocalModels(dir, async () => ({ models: [{ name: 'qwen3' }] })));
  assert.equal(fs.readFileSync(file, 'utf8'), '{invalid');
});

test('extra ports are validated, deduplicated and never form remote targets', async t => {
  const { dir, file } = fixture(t);
  assert.deepEqual(parsePorts('1234，9000 18080;9000、65535'), [9000, 18080, 65535]);
  assert.deepEqual(parsePorts(' '), []);
  for (const value of ['65536', '0', '90x', '1.5', '192.168.0.1:1234', Array.from({length: 17}, (_, i) => i + 1).join(',')]) {
    assert.throws(() => parsePorts(value));
  }
  const urls = [];
  const read = async url => {
    urls.push(url);
    return url.endsWith(':9876/v1/models') ? { object: 'list', data: [{ id: 'office-chat' }] } : null;
  };
  const ports = ['9876@some.host', '9000', -1, null, 9876, 9876, 8080, 65536];
  assert.deepEqual(await discoverLocalModels(dir, read, ports), { found: 1, added: 1 });
  assert.equal(urls.length, 8);
  assert.ok(urls.every(url => new URL(url).hostname === '127.0.0.1'));
  const saved = fs.readFileSync(file, 'utf8');
  assert.equal(JSON.parse(saved).providers['sigma-local-port-9876'].baseUrl, 'http://127.0.0.1:9876/v1');
  assert.deepEqual(await discoverLocalModels(dir, read, ports), { found: 1, added: 0 });
  assert.deepEqual(await discoverLocalModels(dir, read, []), { found: 0, added: 0 });
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
});

test('server accepts explicit HTTP(S) addresses and preserves gateway paths', () => {
  assert.equal(serverBaseUrl(' http://192.168.1.20:8000/ '), 'http://192.168.1.20:8000/v1');
  assert.equal(serverBaseUrl('https://ai.example.org/team/v1/models/'), 'https://ai.example.org/team/v1');
  assert.equal(serverBaseUrl('https://ai.example.org/api/chat/completions'), 'https://ai.example.org/api');
  for (const url of ['file:///tmp', 'http://user:key@host', 'https://host/?api_key=123', 'https://host/#foo', 'host:8080']) {
    assert.throws(() => serverBaseUrl(url));
  }
});

test('LAN discovery filters private IPv4 ranges, parses ARP neighbors, skips self, and detects open & auth-gated services', async () => {
  assert.equal(isPrivateLanIpv4('192.168.1.20'), true);
  assert.equal(isPrivateLanIpv4('10.0.5.8'), true);
  assert.equal(isPrivateLanIpv4('172.16.0.10'), true);
  assert.equal(isPrivateLanIpv4('172.31.255.10'), true);
  assert.equal(isPrivateLanIpv4('100.64.12.3'), true);
  assert.equal(isPrivateLanIpv4('8.8.8.8'), false);
  assert.equal(isPrivateLanIpv4('172.32.0.1'), false);
  assert.equal(isPrivateLanIpv4('192.168.1.0'), false);
  assert.equal(isPrivateLanIpv4('192.168.1.255'), false);

  const arpSample = [
    'Interface: 192.168.1.5 --- 0x6',
    '  192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic',
    '  192.168.1.20          11-22-33-44-55-66     dynamic',
    '  192.168.1.255         ff-ff-ff-ff-ff-ff     static',
    '  224.0.0.22            01-00-5e-00-00-16     static',
    '  8.8.8.8               00-11-22-33-44-55     dynamic',
  ].join('\n');
  assert.deepEqual(parseArpNeighbors(arpSample), ['192.168.1.1', '192.168.1.20']);

  const probed = [];
  const res = await discoverLanModels([9000], {
    interfaces: {
      Ethernet: [{ address: '192.168.1.5', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.1.5/24' }],
      Loopback: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
    },
    arpOutput: arpSample,
    probePort: async (host, port) => {
      probed.push(`${host}:${port}`);
      return (host === '192.168.1.20' && port === 11434) || (host === '192.168.1.88' && port === 8000);
    },
    readCatalog: async (url) => {
      if (url === 'http://192.168.1.20:11434/api/tags') {
        return { status: 200, data: { models: [{ name: 'qwen3:8b' }] } };
      }
      if (url === 'http://192.168.1.88:8000/v1/models') {
        return { status: 401, data: null };
      }
      return { status: 404, data: null };
    },
  });

  assert.deepEqual(res.subnets, ['192.168.1.0/24']);
  assert.equal(probed.some((item) => item.startsWith('192.168.1.5:')), false);
  assert.equal(probed.some((item) => item.startsWith('8.8.8.8:')), false);
  assert.equal(res.services.length, 2);
  assert.equal(res.services[0].host, '192.168.1.20');
  assert.equal(res.services[0].port, 11434);
  assert.equal(res.services[0].requiresAuth, false);
  assert.equal(res.services[0].models[0].id, 'qwen3:8b');
  assert.equal(res.services[0].models[0].reasoning, true);
  assert.deepEqual(res.services[0].models[0].input, ['text', 'image']);
  assert.equal(res.services[1].host, '192.168.1.88');
  assert.equal(res.services[1].port, 8000);
  assert.equal(res.services[1].requiresAuth, true);
});
