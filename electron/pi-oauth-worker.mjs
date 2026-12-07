/**
 * Sigma Desk Pi OAuth Worker
 *
 * Loads the user's installed `@earendil-works/pi-coding-agent` SDK (`ModelRuntime`)
 * directly and runs `modelRuntime.login(...)` with structured JSON-line stdio
 * callbacks so Electron can open the browser directly (`shell.openExternal`)
 * without spawning an interactive terminal window.
 */

import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const indexPath = (process.env.SIGMA_PI_INDEX_PATH || '').trim();
const authPath = (process.env.SIGMA_PI_AUTH_PATH || '').trim();
const modelsPath = (process.env.SIGMA_PI_MODELS_PATH || '').trim();
const providerRef = (process.env.SIGMA_PI_PROVIDER || '').trim();
const noBrowser = process.env.SIGMA_PI_NO_BROWSER === '1';

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

if (!indexPath || !providerRef) {
  send({ type: 'error', message: '缺少 Pi SDK 路径或提供商标识。' });
  process.exit(1);
}

const controller = new AbortController();
const pendingPrompts = new Map();
let promptSeq = 0;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'cancel') {
    controller.abort();
    for (const entry of [...pendingPrompts.values()]) {
      entry.abort();
    }
    return;
  }
  if (msg.type === 'prompt_response' && typeof msg.promptId === 'string') {
    const entry = pendingPrompts.get(msg.promptId);
    if (entry) {
      entry.resolve(String(msg.value ?? ''));
    }
  }
});

rl.on('close', () => {
  controller.abort();
});

function createAbortError() {
  const err = new Error('Login cancelled');
  err.name = 'AbortError';
  return err;
}

function askUser(prompt, promptSignal) {
  const promptId = 'p-' + (++promptSeq);
  return new Promise((resolve, reject) => {
    if (promptSignal.aborted) {
      reject(createAbortError());
      return;
    }
    let settled = false;
    const cleanup = () => {
      pendingPrompts.delete(promptId);
      promptSignal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      send({ type: 'prompt_cancelled', promptId });
      reject(createAbortError());
    };
    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    pendingPrompts.set(promptId, { resolve: finishResolve, abort: onAbort });
    promptSignal.addEventListener('abort', onAbort, { once: true });
    send({
      type: 'prompt',
      promptId,
      promptType: prompt.type || 'text',
      message: String(prompt.message || '请输入授权码或回调链接'),
      placeholder: String(prompt.placeholder || ''),
      ...(Array.isArray(prompt.options)
        ? {
            options: prompt.options.map((opt) => ({
              id: String(opt.id),
              label: String(opt.label || opt.id),
              description: opt.description ? String(opt.description) : undefined,
            })),
          }
        : {}),
    });
  });
}

function matchProvider(providers, ref) {
  const exact = providers.find((p) => p.id === ref);
  if (exact) return exact;
  const lower = ref.toLowerCase();
  return (
    providers.find((p) => p.id.toLowerCase() === lower) ||
    providers.find((p) => String(p.name || '').toLowerCase() === lower) ||
    providers.find((p) => p.id.toLowerCase().includes(lower) || String(p.name || '').toLowerCase().includes(lower))
  );
}

async function main() {
  const sdk = await import(pathToFileURL(indexPath).href);
  const ModelRuntime = sdk.ModelRuntime;
  if (!ModelRuntime || typeof ModelRuntime.create !== 'function') {
    throw new Error('已安装的 Pi CLI 版本不支持编程式 OAuth 登录（缺少 ModelRuntime）。');
  }

  const modelRuntime = await ModelRuntime.create({
    ...(authPath ? { authPath } : {}),
    ...(modelsPath ? { modelsPath } : {}),
    refreshOnCreate: false,
  });

  const providers = modelRuntime.getProviders();
  const provider = matchProvider(providers, providerRef);
  if (!provider) {
    const supported = providers
      .filter((p) => p.auth?.oauth || p.auth?.apiKey?.login)
      .map((p) => p.id)
      .sort()
      .join(', ');
    throw new Error(`未找到提供商 "${providerRef}"。支持登录的提供商：${supported}`);
  }

  const authType = provider.auth?.oauth
    ? 'oauth'
    : provider.auth?.apiKey?.login
      ? 'api_key'
      : null;
  if (!authType) {
    throw new Error(`${provider.name || provider.id} 暂不支持 OAuth 或交互式登录。`);
  }

  const interaction = {
    signal: controller.signal,
    prompt(prompt) {
      const promptSignal = prompt.signal
        ? AbortSignal.any([controller.signal, prompt.signal])
        : controller.signal;
      if (prompt.type === 'select') {
        const options = Array.isArray(prompt.options) ? prompt.options : [];
        const [first, second, ...rest] = options;
        if (authType === 'oauth' && !noBrowser && first) {
          return Promise.resolve(first.id);
        }
        if (authType === 'oauth' && noBrowser && second && rest.length === 0) {
          return Promise.resolve(second.id);
        }
        if (options.length === 1 && first) {
          return Promise.resolve(first.id);
        }
        return askUser(prompt, promptSignal);
      }
      return askUser(prompt, promptSignal);
    },
    notify(event) {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'auth_url') {
        send({
          type: 'auth_url',
          url: String(event.url || ''),
          instructions: event.instructions ? String(event.instructions) : '',
        });
      } else if (event.type === 'device_code') {
        send({
          type: 'device_code',
          verificationUri: String(event.verificationUri || ''),
          userCode: String(event.userCode || ''),
          openBrowser: event.openBrowserOnConfirm !== false,
        });
      } else if (event.type === 'info') {
        send({
          type: 'info',
          message: String(event.message || ''),
          links: Array.isArray(event.links)
            ? event.links.map((l) => ({ label: l.label ? String(l.label) : '', url: String(l.url || '') }))
            : [],
        });
      } else if (event.message) {
        send({ type: 'info', message: String(event.message) });
      }
    },
  };

  await modelRuntime.login(provider.id, authType, interaction);

  try {
    await modelRuntime.refresh({
      providers: [provider.id],
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    });
  } catch {
    // Catalog refresh is best-effort; credentials are already saved.
  }
  try {
    await modelRuntime.settleCredentialWrites();
  } catch {
    // ignore
  }

  send({
    type: 'success',
    provider: provider.id,
    providerName: provider.name || provider.id,
  });
  process.exit(0);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (controller.signal.aborted || message === 'Login cancelled') {
    send({ type: 'cancelled', provider: providerRef });
    process.exit(0);
  }
  send({ type: 'error', message });
  process.exit(1);
});
