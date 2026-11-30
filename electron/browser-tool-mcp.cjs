const fs = require('node:fs');
const readline = require('node:readline');
const path = require('node:path');

const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'browser-tool.json'), 'utf8'));
const url = process.env.SIGMA_BROWSER_URL;
const token = process.env.SIGMA_BROWSER_TOKEN;
if (!url || !token) process.exit(1);
const pending = new Map();
const input = readline.createInterface({ input: process.stdin });
const output = (value) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');

function content(value) {
  return value?.image?.data ? [{ type: 'image', data: value.image.data, mimeType: value.image.mimeType }]
    : [{ type: 'text', text: JSON.stringify(value ?? null) }];
}

async function handle(req) {
  if (req.method === 'notifications/cancelled') {
    pending.get(req.params?.requestId)?.abort();
    return;
  }
  if (req.id === undefined) return;
  const { id, method, params } = req;
  if (method === 'initialize') {
    output({ id, result: {
      protocolVersion: params?.protocolVersion || '2025-06-18',
      serverInfo: { name: 'sigma-desk-browser', version: '1.0.0' },
      capabilities: { tools: {} },
      instructions: 'For browser tasks use sigma_browser. Select an existing tab in Sigma Desk, look at a snapshot before clicking, and pause when access is denied.',
    } });
  } else if (method === 'tools/list') {
    output({ id, result: { tools: [spec] } });
  } else if (method === 'ping') {
    output({ id, result: {} });
  } else if (method === 'tools/call' && params?.name === spec.name) {
    const controller = new AbortController();
    pending.set(id, controller);
    try {
      const res = await fetch(url + '/api/browser/tool', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ input: params.arguments }),
      });
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(result.error || '浏览器操作失败。');
      output({ id, result: { content: content(result.value) } });
    } catch (error) {
      output({ id, result: { isError: true, content: [{ type: 'text', text: error.message }] } });
    } finally {
      pending.delete(id);
    }
  } else {
    output({ id, error: { code: -32601, message: 'Method not found' } });
  }
}

input.on('line', (line) => {
  try { void handle(JSON.parse(line)); } catch { /* ignore non-JSON output */ }
});
input.on('close', () => { for (const controller of pending.values()) controller.abort(); });
