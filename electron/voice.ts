import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { app } from 'electron';
import type { AppStore } from './store';
import type { VoiceSttEngine } from './types';

export interface TranscribeAudioInput {
  audioBase64: string;
  mimeType?: string;
  language?: string;
}

export interface TranscribeAudioResult {
  ok: boolean;
  text?: string;
  providerLabel?: string;
  needsSetup?: boolean;
  error?: string;
}

export interface VoiceStreamEventPayload {
  type: 'ready' | 'hypothesis' | 'final' | 'error' | 'ended';
  text?: string;
  loadMs?: number;
  message?: string;
}

interface ResolvedSttEndpoint {
  baseUrl: string;
  apiKey: string;
  model: string;
  label: string;
}

const KNOWN_OFFICIAL_STT_HOSTS = new Set([
  'api.openai.com',
  'api.siliconflow.cn',
  'api.siliconflow.com',
  'api.groq.com',
]);

function getHostnameSafe(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeSttUrl(rawBase: string): string {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/audio\/transcriptions$/i.test(trimmed)) return trimmed;
  if (/\/v1$/i.test(trimmed) || /\/compatible-mode\/v1$/i.test(trimmed)) {
    return `${trimmed}/audio/transcriptions`;
  }
  return `${trimmed}/v1/audio/transcriptions`;
}

function readPiModelsJson(): Record<string, any> | null {
  try {
    const piDir = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
    const modelsFile = path.join(piDir, 'models.json');
    if (!fs.existsSync(modelsFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(modelsFile, 'utf-8'));
    return parsed?.providers && typeof parsed.providers === 'object' ? parsed.providers : null;
  } catch {
    return null;
  }
}

export function resolveAutoSttEndpoint(store: AppStore): ResolvedSttEndpoint | null {
  const voice = store.getSettings().voice;

  // 1. Explicit user-configured Voice STT API
  if (voice?.sttApiKey?.trim()) {
    const base = voice.sttBaseUrl?.trim() || 'https://api.siliconflow.cn/v1';
    const model =
      voice.sttModel?.trim() ||
      (base.includes('siliconflow')
        ? 'FunAudioLLM/SenseVoiceSmall'
        : base.includes('groq')
          ? 'whisper-large-v3-turbo'
          : 'gpt-4o-mini-transcribe');
    return {
      baseUrl: normalizeSttUrl(base),
      apiKey: voice.sttApiKey.trim(),
      model,
      label: base.includes('siliconflow')
        ? '硅基流动 SenseVoice'
        : base.includes('groq')
          ? 'Groq Whisper'
          : '语音转写 API',
    };
  }

  // 2. Local self-hosted Whisper server (no API key required)
  if (
    voice?.sttBaseUrl?.trim() &&
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(voice.sttBaseUrl.trim())
  ) {
    return {
      baseUrl: normalizeSttUrl(voice.sttBaseUrl.trim()),
      apiKey: 'local',
      model: voice.sttModel?.trim() || 'whisper-1',
      label: '本地 Whisper 服务',
    };
  }

  // 3. Official environment variables (never third-party text chat relays)
  if (process.env.SILICONFLOW_API_KEY?.trim()) {
    return {
      baseUrl: 'https://api.siliconflow.cn/v1/audio/transcriptions',
      apiKey: process.env.SILICONFLOW_API_KEY.trim(),
      model: 'FunAudioLLM/SenseVoiceSmall',
      label: '硅基流动 SenseVoice',
    };
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    return {
      baseUrl: 'https://api.groq.com/openai/v1/audio/transcriptions',
      apiKey: process.env.GROQ_API_KEY.trim(),
      model: 'whisper-large-v3-turbo',
      label: 'Groq Whisper',
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      baseUrl: 'https://api.openai.com/v1/audio/transcriptions',
      apiKey: process.env.OPENAI_API_KEY.trim(),
      model: 'gpt-4o-mini-transcribe',
      label: 'OpenAI Whisper',
    };
  }

  // 4. Strictly match ONLY official known STT hosts in ~/.pi/agent/models.json
  const providers = readPiModelsJson();
  if (providers) {
    for (const cfg of Object.values<any>(providers)) {
      const key = typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '';
      const url = typeof cfg?.baseUrl === 'string' ? cfg.baseUrl.trim() : '';
      if (!key || !url) continue;
      const host = getHostnameSafe(url);
      if (!KNOWN_OFFICIAL_STT_HOSTS.has(host)) continue;
      if (host.includes('siliconflow')) {
        return {
          baseUrl: normalizeSttUrl(url),
          apiKey: key,
          model: 'FunAudioLLM/SenseVoiceSmall',
          label: '硅基流动 SenseVoice',
        };
      }
      if (host.includes('groq')) {
        return {
          baseUrl: normalizeSttUrl(url),
          apiKey: key,
          model: 'whisper-large-v3-turbo',
          label: 'Groq Whisper',
        };
      }
      if (host === 'api.openai.com') {
        return {
          baseUrl: normalizeSttUrl(url),
          apiKey: key,
          model: 'gpt-4o-mini-transcribe',
          label: 'OpenAI Whisper',
        };
      }
    }
  }

  return null;
}

// ============ Local Offline Paraformer-zh + Silero VAD + CT-Transformer Worker ============

interface LocalParaformerRuntimeInfo {
  runtimeDir: string;
  modelsDir: string;
  hasPunctuation: boolean;
  hasVad: boolean;
  label: string;
}

export function resolveLocalParaformerRuntime(): LocalParaformerRuntimeInfo | null {
  const candidates: string[] = [];
  const configuredRuntime = process.env.PI_VOICE_RUNTIME_DIR?.trim();
  if (configuredRuntime) candidates.push(path.resolve(configuredRuntime));
  try {
    candidates.push(path.join(app.getPath('userData'), 'voice-runtime'));
    candidates.push(path.join(app.getAppPath(), 'vendor', 'voice-runtime'));
  } catch {
    // app may not be initialized in standalone test scripts
  }
  candidates.push(
    path.resolve(__dirname, '..', 'vendor', 'voice-runtime'),
    path.resolve(process.cwd(), 'vendor', 'voice-runtime'),
  );

  for (const dir of candidates) {
    try {
      const modelsDir = path.join(dir, 'models');
      const addonDir = path.join(dir, 'node_modules', 'sherpa-onnx-node');
      if (
        fs.existsSync(addonDir) &&
        fs.existsSync(path.join(modelsDir, 'model.int8.onnx')) &&
        fs.existsSync(path.join(modelsDir, 'tokens.txt'))
      ) {
        const hasPunctuation = fs.existsSync(path.join(modelsDir, 'punctuation.int8.onnx'));
        const hasVad = fs.existsSync(path.join(modelsDir, 'silero_vad.onnx'));
        return {
          runtimeDir: dir,
          modelsDir,
          hasPunctuation,
          hasVad,
          label: hasPunctuation
            ? '本地离线 Paraformer-zh（实时流式 · 自动标点）'
            : '本地离线 Paraformer-zh（实时流式）',
        };
      }
    } catch {
      // continue
    }
  }
  return null;
}

function resolveLocalAsrWorkerScript(): string | null {
  const candidates = [
    path.join(__dirname, 'local-asr-worker.cjs'),
    path.resolve(process.cwd(), 'dist-electron', 'local-asr-worker.cjs'),
    path.resolve(process.cwd(), 'electron', 'local-asr-worker.cjs'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolveNodeExecutableForAsr(runtimeDir: string): string {
  const candidates = [
    path.join(runtimeDir, 'node.exe'),
    process.env.NODE?.trim() || '',
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (fs.existsSync(c)) return c;
  }
  return process.execPath;
}

interface PendingAsrRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
}

let localAsrProc: ChildProcessWithoutNullStreams | null = null;
let localAsrStdoutBuf = '';
let localAsrStderrTail = '';
let localAsrReqSeq = 0;
const localAsrPending = new Map<number, PendingAsrRequest>();
let activeStreamEmitter: ((payload: VoiceStreamEventPayload) => void) | null = null;

function rejectAllLocalAsrPending(reason: string): void {
  for (const [id, item] of localAsrPending.entries()) {
    clearTimeout(item.timer);
    item.reject(new Error(reason));
    localAsrPending.delete(id);
  }
}

function ensureLocalAsrWorker(): { proc: ChildProcessWithoutNullStreams; runtime: LocalParaformerRuntimeInfo } {
  const runtime = resolveLocalParaformerRuntime();
  if (!runtime) {
    throw new Error('未找到本地 Paraformer 离线语音模型目录（vendor/voice-runtime）');
  }
  if (localAsrProc && localAsrProc.exitCode === null && !localAsrProc.killed) {
    return { proc: localAsrProc, runtime };
  }

  const workerScript = resolveLocalAsrWorkerScript();
  if (!workerScript) {
    throw new Error('未找到本地语音识别 Worker 脚本（local-asr-worker.cjs）');
  }

  const nodeBin = resolveNodeExecutableForAsr(runtime.runtimeDir);
  localAsrStdoutBuf = '';
  localAsrStderrTail = '';

  const proc = spawn(nodeBin, [workerScript], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...(nodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      PI_VOICE_RUNTIME_DIR: runtime.runtimeDir,
      PI_VOICE_IDLE_MS: '600000',
    },
  });

  localAsrProc = proc;

  proc.stderr.on('data', (chunk: Buffer) => {
    localAsrStderrTail += chunk.toString('utf-8');
    if (localAsrStderrTail.length > 2000) {
      localAsrStderrTail = localAsrStderrTail.slice(-2000);
    }
  });

  proc.stdout.on('data', (chunk: Buffer) => {
    localAsrStdoutBuf += chunk.toString('utf-8');
    const lines = localAsrStdoutBuf.split(/\r?\n/);
    localAsrStdoutBuf = lines.pop() ?? '';
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const msg = JSON.parse(trimmed);
        if (typeof msg.id === 'number') {
          const pending = localAsrPending.get(msg.id);
          if (pending) {
            clearTimeout(pending.timer);
            localAsrPending.delete(msg.id);
            pending.resolve(msg);
          }
        }
        if (typeof msg.event === 'string' && activeStreamEmitter) {
          const ev = msg.event as VoiceStreamEventPayload['type'];
          activeStreamEmitter({
            type: ev,
            text: typeof msg.text === 'string' ? msg.text : undefined,
            loadMs: typeof msg.loadMs === 'number' ? msg.loadMs : undefined,
            message: typeof msg.message === 'string' ? msg.message : undefined,
          });
          if (ev === 'ended') {
            activeStreamEmitter = null;
          }
        }
      } catch {
        // ignore non-json stdout
      }
    }
  });

  proc.on('error', (err) => {
    if (localAsrProc === proc) localAsrProc = null;
    const msg = `本地语音引擎启动失败：${err.message}`;
    rejectAllLocalAsrPending(msg);
    if (activeStreamEmitter) {
      const emit = activeStreamEmitter;
      activeStreamEmitter = null;
      emit({ type: 'error', message: msg });
      emit({ type: 'ended' });
    }
  });

  proc.on('exit', (code) => {
    if (localAsrProc === proc) localAsrProc = null;
    const detail = localAsrStderrTail.trim().slice(-240);
    const msg = detail
      ? `本地语音引擎已退出 (${code})：${detail}`
      : `本地语音引擎意外退出 (exit ${code})`;
    if (localAsrPending.size > 0) {
      rejectAllLocalAsrPending(msg);
    }
    if (activeStreamEmitter) {
      const emit = activeStreamEmitter;
      activeStreamEmitter = null;
      if (code && code !== 0) {
        emit({ type: 'error', message: msg });
      }
      emit({ type: 'ended' });
    }
  });

  return { proc, runtime };
}

function sendLocalAsrRequest(payload: Record<string, any>, timeoutMs = 45_000): Promise<any> {
  const { proc } = ensureLocalAsrWorker();
  const id = ++localAsrReqSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      localAsrPending.delete(id);
      reject(new Error('本地 Paraformer 语音转写超时'));
    }, timeoutMs);
    localAsrPending.set(id, { resolve, reject, timer });
    try {
      proc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`, 'utf-8');
    } catch (err) {
      clearTimeout(timer);
      localAsrPending.delete(id);
      reject(err);
    }
  });
}

export async function warmupLocalParaformer(): Promise<{ ok: boolean; loadMs?: number; error?: string }> {
  try {
    const res = await sendLocalAsrRequest({ type: 'warmup' }, 45_000);
    if (!res?.ok) {
      return { ok: false, error: res?.error || '预热本地 Paraformer 模型失败' };
    }
    return { ok: true, loadMs: res.loadMs };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export async function startLocalVoiceStream(
  emit: (payload: VoiceStreamEventPayload) => void
): Promise<{ ok: boolean; error?: string }> {
  try {
    activeStreamEmitter = emit;
    const res = await sendLocalAsrRequest({ type: 'stream_start' }, 45_000);
    if (!res?.ok) {
      activeStreamEmitter = null;
      const errMsg = res?.error || '启动本地实时语音识别失败';
      emit({ type: 'error', message: errMsg });
      emit({ type: 'ended' });
      return { ok: false, error: errMsg };
    }
    return { ok: true };
  } catch (err: any) {
    activeStreamEmitter = null;
    const errMsg = err?.message || String(err);
    emit({ type: 'error', message: errMsg });
    emit({ type: 'ended' });
    return { ok: false, error: errMsg };
  }
}

export function pushLocalVoicePcm(pcmBase64: string): void {
  if (!pcmBase64 || !localAsrProc || localAsrProc.exitCode !== null || localAsrProc.killed) return;
  try {
    if (localAsrProc.stdin.writable) {
      localAsrProc.stdin.write(`${JSON.stringify({ type: 'stream_pcm', pcmBase64 })}\n`, 'utf-8');
    }
  } catch {
    // ignore broken pipe during shutdown
  }
}

export async function stopLocalVoiceStream(): Promise<boolean> {
  if (!localAsrProc || localAsrProc.exitCode !== null || localAsrProc.killed) {
    if (activeStreamEmitter) {
      const emit = activeStreamEmitter;
      activeStreamEmitter = null;
      emit({ type: 'ended' });
    }
    return false;
  }
  try {
    await sendLocalAsrRequest({ type: 'stream_stop' }, 15_000);
    return true;
  } catch {
    if (activeStreamEmitter) {
      const emit = activeStreamEmitter;
      activeStreamEmitter = null;
      emit({ type: 'ended' });
    }
    return false;
  }
}

export function shutdownLocalParaformer(): void {
  activeStreamEmitter = null;
  const proc = localAsrProc;
  localAsrProc = null;
  if (!proc) return;
  rejectAllLocalAsrPending('应用正在退出');
  try {
    if (proc.exitCode === null && proc.stdin.writable) {
      proc.stdin.write(`${JSON.stringify({ id: ++localAsrReqSeq, type: 'shutdown' })}\n`, 'utf-8');
      proc.stdin.end();
    }
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      if (proc.exitCode === null && !proc.killed) proc.kill();
    } catch {
      // ignore
    }
  }, 800);
}

async function transcribeViaLocalParaformer(
  audioBase64: string,
  mimeType: string
): Promise<TranscribeAudioResult> {
  const runtime = resolveLocalParaformerRuntime();
  if (!runtime) {
    return {
      ok: false,
      needsSetup: true,
      error: '未检测到本地 Paraformer 离线语音模型，请检查 vendor/voice-runtime 目录或在语音设置中配置转写 API。',
    };
  }
  try {
    const res = await sendLocalAsrRequest(
      { type: 'transcribe', audioBase64, mimeType },
      45_000
    );
    if (!res?.ok) {
      return { ok: false, error: res?.error || '本地 Paraformer 转写失败' };
    }
    return {
      ok: true,
      text: String(res.text || '').trim(),
      providerLabel: runtime.label,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: `本地 Paraformer 转写出错：${err?.message || String(err)}`,
    };
  }
}

export function getVoiceCapabilities(store: AppStore): {
  activeEngine: VoiceSttEngine;
  hasLocalParaformer: boolean;
  localParaformerLabel?: string;
  hasSttApi: boolean;
  sttLabel?: string;
} {
  const voice = store.getSettings().voice;
  const apiEndpoint = resolveAutoSttEndpoint(store);
  const localParaformer = resolveLocalParaformerRuntime();

  let activeEngine: VoiceSttEngine =
    voice?.sttEngine === 'api' ? 'api' : 'local-paraformer';

  if (activeEngine === 'local-paraformer' && !localParaformer && apiEndpoint) {
    activeEngine = 'api';
  } else if (activeEngine === 'api' && !apiEndpoint && localParaformer) {
    activeEngine = 'local-paraformer';
  }

  return {
    activeEngine,
    hasLocalParaformer: Boolean(localParaformer),
    localParaformerLabel: localParaformer?.label,
    hasSttApi: Boolean(apiEndpoint),
    sttLabel:
      activeEngine === 'local-paraformer' && localParaformer
        ? localParaformer.label
        : apiEndpoint?.label || '未配置语音转写 API',
  };
}

async function transcribeViaWhisperEndpoint(
  endpoint: ResolvedSttEndpoint,
  rawBase64: string,
  mimeType: string,
  language: string
): Promise<TranscribeAudioResult> {
  const mime = mimeType || 'audio/wav';
  const ext = mime.includes('wav')
    ? 'wav'
    : mime.includes('mp4') || mime.includes('m4a')
      ? 'm4a'
      : mime.includes('ogg')
        ? 'ogg'
        : 'webm';

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length < 350) {
    return { ok: false, error: '录音时间过短' };
  }

  const form = new FormData();
  const blob = new Blob([buffer], { type: mime });
  form.append('file', blob, `voice.${ext}`);
  form.append('model', endpoint.model);
  if (language && language !== 'auto') {
    form.append('language', language);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(endpoint.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${endpoint.apiKey}`,
      },
      body: form,
      signal: controller.signal,
    });
    const rawText = await res.text();
    if (!res.ok) {
      let errMsg = `转写服务返回 HTTP ${res.status}`;
      try {
        const j = JSON.parse(rawText);
        errMsg = j?.error?.message || j?.message || errMsg;
      } catch {
        if (rawText.trim()) errMsg = rawText.trim().slice(0, 180);
      }
      return { ok: false, error: `${endpoint.label}：${errMsg}` };
    }

    let text = '';
    try {
      const parsed = JSON.parse(rawText);
      text = String(parsed?.text || '').trim();
    } catch {
      text = rawText.trim();
    }
    return { ok: true, text, providerLabel: endpoint.label };
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.name === 'AbortError'
          ? '语音转写请求超时，请检查网络连接'
          : `语音转写失败：${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeAudioBuffer(
  store: AppStore,
  input: TranscribeAudioInput
): Promise<TranscribeAudioResult> {
  const rawBase64 = String(input.audioBase64 || '').trim();
  if (!rawBase64) {
    return { ok: false, error: '未采集到有效音频数据' };
  }

  const voice = store.getSettings().voice;
  const lang = input.language || voice?.sttLanguage || 'zh';
  const caps = getVoiceCapabilities(store);

  if (caps.activeEngine === 'local-paraformer') {
    return transcribeViaLocalParaformer(rawBase64, input.mimeType || 'audio/wav');
  }

  const endpoint = resolveAutoSttEndpoint(store);
  if (!endpoint) {
    return {
      ok: false,
      needsSetup: true,
      error:
        '未配置语音转写 API。请在「设置 → 常规 → 语音输入与播报」中切换为「本地离线模型」，或填入硅基流动 / Whisper 接口。',
    };
  }

  return transcribeViaWhisperEndpoint(endpoint, rawBase64, input.mimeType || 'audio/wav', lang);
}
