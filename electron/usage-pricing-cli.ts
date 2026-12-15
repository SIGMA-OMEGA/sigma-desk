import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { net } from 'electron';
import { findProviderConfig, resolveCodexLaunchSpec, resolveGenericAcpLaunchSpec } from './cli-engines';
import { PI_CLI_NOT_FOUND, resolvePiLaunchSpec } from './pi-launch';
import type { AppStore } from './store';

interface PricingJob {
  model: string;
  startUrl: string;
  officialHosts: string[];
}

async function pricingPage(job: PricingJob): Promise<string> {
  try {
    const response = await net.fetch(job.startUrl, {
      headers: { Accept: 'text/markdown, text/html;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok || !job.officialHosts.includes(new URL(response.url || job.startUrl).hostname)) return '';
    const reader = response.body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let page = '';
    try {
      while (page.length < 3_000_000) {
        const step = await reader.read();
        if (step.done) break;
        page += decoder.decode(step.value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return (page + decoder.decode())
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<\/(?:td|th)>/gi, ' | ')
      .replace(/<\/(?:tr|p|li|h[1-6])>|<br\s*\/?\s*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:nbsp|#160);/g, ' ')
      .replace(/&(?:le|#8804);/g, '≤')
      .replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n');
  } catch {
    return '';
  }
}

async function officialExtracts(jobs: PricingJob[]): Promise<string> {
  const pages = new Map<string, Promise<string>>();
  for (const job of jobs) {
    if (!pages.has(job.startUrl)) pages.set(job.startUrl, pricingPage(job));
  }
  const excerpts = await Promise.all(jobs.map(async (job) => {
    const page = await pages.get(job.startUrl) ?? '';
    if (!page) return '';
    const search = page.toLowerCase();
    const key = job.model.toLowerCase();
    const found: string[] = [];
    for (let at = search.indexOf(key); at >= 0 && found.length < 8; at = search.indexOf(key, at + key.length)) {
      found.push(page.slice(Math.max(0, at - 1400), at + 2800));
    }
    return found.length ? job.startUrl + '\n' + [...new Set(found)].join('\n…\n') : '';
  }));
  return [...new Set(excerpts.filter(Boolean))].join('\n\n').slice(0, 64_000);
}

async function configuredCodexModel(): Promise<string | undefined> {
  try {
    const dir = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const config = await fs.readFile(path.join(dir, 'config.toml'), 'utf8');
    return config.split(/^\s*\[/m)[0].match(/^\s*model\s*=\s*["']([a-zA-Z0-9._:/-]{1,128})["']/m)?.[1];
  } catch {
    return;
  }
}

export async function askDefaultPricingCli(store: AppStore, dir: string, prompt: string, jobs: PricingJob[]): Promise<string> {
  const settings = store.getSettings();
  const provider = findProviderConfig(store, settings.defaultEngine ?? 'pi');
  const protocol = provider.protocol;
  const codex = protocol === 'codex-app-server';
  const pi = protocol === 'pi-rpc';
  let args: string[];
  let spec;
  let request = prompt;
  if (codex) {
    request = 'Use live web search for the official pricing pages. Use web search as your only tool.\n' + prompt;
    spec = resolveCodexLaunchSpec(provider.binaryPath || settings.codexBinaryPath);
    const model = await configuredCodexModel();
    args = [
      '--search', '--ask-for-approval', 'never', 'exec', '--ignore-user-config', '--ignore-rules',
      '--disable', 'apps', '--disable', 'hooks', '--disable', 'shell_tool', '--disable', 'unified_exec',
      '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral',
      '--output-schema', 'schema.json', '--color', 'never', '--json',
      ...(model ? ['--model', model] : []), '-',
    ];
  } else {
    const excerpts = await officialExtracts(jobs);
    if (!excerpts) throw new Error('暂未从对应官网读取到模型定价，请检查网络或模型地区');
    const schema = await fs.readFile(path.join(dir, 'schema.json'), 'utf8');
    request = '已从官网读取以下资料。仅使用资料回答，输出符合 JSON Schema 的 JSON。\n' + prompt +
      '\nJSON Schema\n' + schema + '\n官网资料\n' + excerpts;
    if (pi) {
      const piSpec = resolvePiLaunchSpec(provider.binaryPath || settings.piBinaryPath);
      if (piSpec.missing) throw new Error(PI_CLI_NOT_FOUND);
      spec = piSpec;
      args = ['--mode', 'rpc', '--no-session', '--no-tools', '--no-mcp', '--no-skills',
        '--no-extensions', '--no-context-files', '--no-prompt-templates', '--no-approve'];
    } else {
      const launch = resolveGenericAcpLaunchSpec(provider, store);
      spec = launch.spec;
      args = launch.acpArgs;
    }
  }

  return new Promise<string>((resolve, reject) => {
    const child = spawn(spec.command, [...spec.prefixArgs, ...args], {
      cwd: dir, shell: spec.shell, windowsHide: true,
      env: { ...process.env, ...spec.envExtra }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let answer = '';
    let searched = false;
    let done = false;
    let stderr = '';
    let pending = '';
    let session = '';
    const timer = setTimeout(() => finish(new Error('查询官网单价超时，可以稍后重试')), 180_000);
    function finish(error?: Error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!child.killed && child.exitCode === null) child.kill();
      if (error) reject(error);
      else if (!answer.trim() || (codex && !searched)) reject(new Error('默认 CLI 未返回可核验的官网单价'));
      else resolve(answer.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, ''));
    }
    const send = (event: object) => child.stdin.write(JSON.stringify(event) + '\n');
    const rpc = (id: number, method: string, params: object) => send({ jsonrpc: '2.0', id, method, params });
    const append = (text: unknown) => {
      if (typeof text === 'string') answer += text;
      if (answer.length > 250_000) finish(new Error('默认 CLI 返回的单价结果过长'));
    };
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', (part: string) => { stderr = (stderr + part).slice(-8000); });
    child.once('error', () => finish(new Error('无法启动设置中的默认 CLI')));
    child.once('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(/401|unauthori[sz]ed|not logged|login required/i.test(stderr)
        ? '请先登录设置中的默认 CLI'
        : '默认 CLI 查询失败，请检查登录和联网状态'));
    });
    const textBlocks = (content: unknown) => Array.isArray(content) ? content
      .filter((block) => block?.type === 'text').map((block) => block.text).join('') : '';
    child.stdout.setEncoding('utf8').on('data', (part: string) => {
      pending += part;
      if (pending.length > 2_000_000) return finish(new Error('默认 CLI 单价查询结果过长'));
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (done) break;
        let event: any;
        try { event = JSON.parse(line); } catch { continue; }
        if (codex) {
          if (event.type !== 'item.completed') continue;
          if (event.item?.type === 'web_search') searched = true;
          if (event.item?.type === 'agent_message') { answer = ''; append(event.item.text); }
        } else if (pi) {
          if (event.type === 'message_end' && event.message?.role === 'assistant') {
            if (event.message.stopReason === 'error') return finish(new Error('Pi CLI 的默认模型请求失败'));
            answer = '';
            append(textBlocks(event.message.content));
          }
          if (event.type === 'agent_end') finish();
          if (event.type === 'response' && event.command === 'prompt' && event.success === false) {
            finish(new Error('Pi CLI 无法处理查询，请检查默认模型和登录状态'));
          }
        } else if (event.method && event.id !== undefined) {
          if (event.method === 'session/request_permission') {
            send({ jsonrpc: '2.0', id: event.id, result: { outcome: { outcome: 'cancelled' } } });
          } else send({ jsonrpc: '2.0', id: event.id, error: { code: -32601, message: 'Method unavailable' } });
        } else if (event.method === 'session/update') {
          const update = event.params?.update;
          if (event.params?.sessionId === session && update?.sessionUpdate === 'agent_message_chunk') append(update.content?.text);
        } else if (event.error) {
          finish(new Error('默认 ACP CLI 查询失败，请检查登录和模型配置'));
        } else if (event.id === 1) {
          rpc(2, 'session/new', { cwd: dir, mcpServers: [] });
        } else if (event.id === 2) {
          session = String(event.result?.sessionId ?? '');
          if (!session) finish(new Error('默认 ACP CLI 未建立查询会话'));
          else rpc(3, 'session/prompt', { sessionId: session, prompt: [{ type: 'text', text: request }] });
        } else if (event.id === 3) {
          finish();
        }
      }
    });

    if (codex) child.stdin.end(request);
    else if (pi) send({ id: 'pricing', type: 'prompt', message: request });
    else rpc(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
  });
}
