import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AppStore } from './store';
import type { MediaModelConfig, MediaModelKind } from './types';
import { qwenImageTier, qwenPngTier, type ImageUsage } from './usage-rate-rules';
import {
  inferAspectRatioFromPrompt,
  inferMediaProtocol,
  normalizeReusedMediaBaseUrl,
} from './media-provider';

export interface MediaGenReferenceImage {
  data: string; // base64 without data URL prefix
  mimeType: string;
}

export interface MediaGenRequest {
  threadId: string;
  kind: MediaModelKind;
  modelConfigId?: string;
  prompt: string;
  rawUserText?: string;
  aspectRatio?: string;
  resolution?: string;
  duration?: number;
  referenceImages?: MediaGenReferenceImage[];
}

export interface MediaGenProgressEvent {
  threadId: string;
  kind: MediaModelKind;
  modelName: string;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  percent: number;
  message: string;
}

export interface MediaGenAsset {
  kind: MediaModelKind;
  filePath: string;
  fileName: string;
  mimeType: string;
  base64?: string;
}

export interface MediaGenResult {
  ok: boolean;
  kind: MediaModelKind;
  modelId: string;
  modelName: string;
  assets: MediaGenAsset[];
  text: string;
  latencyMs: number;
  error?: string;
  imageModelUsage?: {
    provider: string;
    modelId: string;
    tokens?: MediaTurnUsage;
    imageUsage?: ImageUsage;
  };
}

const activeMediaAbortControllers = new Map<string, AbortController>();

function getPiAgentDir(): string {
  return process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');
}

function readMediaChatProvider(providerId: string): { baseUrl?: unknown; apiKey?: string } | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(getPiAgentDir(), 'models.json'), 'utf-8'));
    return parsed?.providers?.[providerId];
  } catch {
    return undefined;
  }
}

export function resolveMediaBaseUrl(model: Pick<MediaModelConfig, 'baseUrl' | 'reuseBaseUrlProviderId'>): string {
  if (!model.reuseBaseUrlProviderId) return normalizeBaseUrl(model.baseUrl);
  const baseUrl = readMediaChatProvider(model.reuseBaseUrlProviderId)?.baseUrl;
  return typeof baseUrl === 'string' ? normalizeReusedMediaBaseUrl(baseUrl) : '';
}

function resolveEnvOrLiteralKey(raw?: string): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  const envMatch = val.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
  if (envMatch) {
    return String(process.env[envMatch[1]] || '').trim();
  }
  return val;
}

export function resolveMediaModelApiKey(
  model: Pick<MediaModelConfig, 'apiKey' | 'reuseProviderId'>
): string {
  const direct = resolveEnvOrLiteralKey(model.apiKey);
  if (direct) return direct;

  const piDir = getPiAgentDir();
  const providerId = (model.reuseProviderId || '').trim();
  if (providerId) {
    const configuredKey = resolveEnvOrLiteralKey(readMediaChatProvider(providerId)?.apiKey);
    if (configuredKey) return configuredKey;
    try {
      const authPath = path.join(piDir, 'auth.json');
      if (fs.existsSync(authPath)) {
        const parsed = JSON.parse(fs.readFileSync(authPath, 'utf-8'));
        const entry = parsed?.[providerId];
        const key = resolveEnvOrLiteralKey(entry?.key || entry?.access || entry?.apiKey);
        if (key) return key;
      }
    } catch {
      // ignore
    }
  }
  return '';
}

function normalizeBaseUrl(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function extractOrigin(raw: string): string {
  try {
    return new URL(raw).origin;
  } catch {
    return normalizeBaseUrl(raw).replace(/\/v\d+(beta)?.*$/i, '');
  }
}

function aspectRatioToOpenAISize(aspectRatio?: string): string | undefined {
  switch (aspectRatio) {
    case '1:1':
      return '1024x1024';
    case '16:9':
      return '1536x1024';
    case '9:16':
      return '1024x1536';
    case '4:3':
      return '1408x1056';
    case '3:4':
      return '1056x1408';
    case '3:2':
      return '1536x1024';
    case '2:3':
      return '1024x1536';
    case '21:9':
      return '1536x1024';
    default:
      return undefined;
  }
}

/** Official Alibaba DashScope Qwen-Image recommended resolutions */
function aspectRatioToQwenImageSize(aspectRatio?: string): string | undefined {
  switch (aspectRatio) {
    case '1:1':
      return '1328*1328';
    case '16:9':
      return '1664*928';
    case '9:16':
      return '928*1664';
    case '4:3':
      return '1472*1140';
    case '3:4':
      return '1140*1472';
    case '3:2':
      return '1584*1056';
    case '2:3':
      return '1056*1584';
    case '21:9':
      return '1792*768';
    default:
      return undefined;
  }
}

function extFromMime(mimeType: string, fallback: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webm')) return 'webm';
  if (m.includes('quicktime') || m.includes('mov')) return 'mov';
  if (m.includes('mp4')) return 'mp4';
  return fallback;
}

function getOutputDir(store: AppStore, threadId: string): string {
  const thread = store.getThread(threadId);
  const project = thread ? store.getProject(thread.projectId) : undefined;
  if (project?.path && fs.existsSync(project.path)) {
    const dir = path.join(project.path, '.sigma-media');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  const fallbackDir = path.join(store.getBaseDir(), 'media');
  fs.mkdirSync(fallbackDir, { recursive: true });
  return fallbackDir;
}

async function downloadToBuffer(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<{ buffer: Buffer; mimeType: string }> {
  const resp = await fetch(url, { headers, signal });
  if (!resp.ok) {
    throw new Error(`下载生成结果失败 (HTTP ${resp.status})`);
  }
  const arr = await resp.arrayBuffer();
  const mimeType = (resp.headers.get('content-type') || '').split(';')[0].trim();
  return { buffer: Buffer.from(arr), mimeType };
}

function extractApiError(status: number, text: string, parsed: any): string {
  const msg =
    parsed?.error?.message ||
    (typeof parsed?.error === 'string' ? parsed.error : '') ||
    parsed?.base_resp?.status_msg ||
    parsed?.message ||
    text.slice(0, 220);
  return `HTTP ${status}${msg ? ` · ${msg}` : ''}`;
}

function checkBaseRespError(status: number, text: string, parsed: any): void {
  const code = parsed?.base_resp?.status_code;
  if (typeof code === 'number' && code !== 0) {
    throw new Error(extractApiError(status, text, parsed));
  }
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('已取消生成'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('已取消生成'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface MediaTurnUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
}

function reportedMediaUsage(body: any): MediaTurnUsage | undefined {
  const usage = body?.usage ?? body?.output?.usage ?? body?.usageMetadata;
  if (!usage || typeof usage !== 'object') return;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
  const inputWithCache = count(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount);
  const cached = Math.min(inputWithCache, count(
    usage.input_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? usage.cachedContentTokenCount
  ));
  const input = inputWithCache - cached;
  const output = count(usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount) +
    count(usage.thoughtsTokenCount);
  const totalTokens = count(usage.total_tokens ?? usage.totalTokenCount) || input + output + cached;
  if (totalTokens > 0) return { input, output, cacheRead: cached, cacheWrite: 0, totalTokens };
}

function collectImageBilling(
  modelId: string,
  apiHost: string,
  assets: MediaGenAsset[],
  inputImages: number,
  usage: Record<string, any> | undefined
): ImageUsage | undefined {
  const id = modelId.toLowerCase();
  const qwen = id === 'qwen-image-3.0' || id === 'qwen-image-3.0-pro';
  if (!qwen && id !== 'minimax-h3-image') return;
  const outputImages = assets.filter((asset) => asset.kind === 'image');
  if (!outputImages.length) return;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  const reportedCount = count(qwen ? usage?.output_image_count : usage?.generated_images);
  const outputCount = reportedCount && reportedCount <= 64 ? reportedCount : outputImages.length;
  const fallbackTier = usage?.output_image_type === 'qima_output_1k' ? '1K'
    : usage?.output_image_type === 'qima_output_2k' ? '2K'
      : qwenImageTier(count(usage?.output_width), count(usage?.output_height));
  const outputTiers = Array.from({ length: outputCount }, (_, index) => {
    if (!qwen || fallbackTier) return qwen ? fallbackTier : null;
    return qwenPngTier(outputImages[index]?.base64);
  });
  if (qwen) return { apiHost, inputImages: count(usage?.input_image_count) ?? inputImages, outputTiers };
  return {
    apiHost, inputImages, outputTiers,
    inputTextTokens: count(usage?.input_tokens_details?.text_tokens ?? (inputImages === 0 ? usage?.input_tokens : undefined)),
    inputImageTokens: count(usage?.input_tokens_details?.image_tokens ?? (inputImages === 0 ? 0 : undefined)),
    outputTokens: count(usage?.output_tokens_details?.image_tokens ?? usage?.output_tokens),
  };
}

function appendMediaTurnToSession(
  store: AppStore,
  threadId: string,
  userText: string,
  userImages: MediaGenReferenceImage[],
  assistantText: string,
  assets: MediaGenAsset[],
  provider: string,
  modelId: string,
  tokenUsage?: MediaTurnUsage,
  imageUsage?: ImageUsage
): void {
  const thread = store.getThread(threadId);
  if (!thread?.sessionFile) return;
  try {
    fs.mkdirSync(path.dirname(thread.sessionFile), { recursive: true });
    const now = Date.now();
    const lines: string[] = [];
    if (!fs.existsSync(thread.sessionFile) || fs.statSync(thread.sessionFile).size === 0) {
      const project = store.getProject(thread.projectId);
      lines.push(
        JSON.stringify({
          type: 'session',
          version: 3,
          id: thread.id,
          timestamp: new Date(now).toISOString(),
          cwd: project?.path || process.cwd(),
        })
      );
    }

    let lastEntryId: string | null = null;
    if (fs.existsSync(thread.sessionFile)) {
      const existing = fs.readFileSync(thread.sessionFile, 'utf-8').split(/\r?\n/).filter(Boolean);
      for (let i = existing.length - 1; i >= 0; i -= 1) {
        try {
          const rec = JSON.parse(existing[i]);
          if (typeof rec?.id === 'string' && rec.id) {
            lastEntryId = rec.id;
            break;
          }
        } catch {
          // ignore
        }
      }
    }

    const userId = `m_${crypto.randomBytes(6).toString('hex')}`;
    const userContent: any[] = [];
    if (userText) userContent.push({ type: 'text', text: userText });
    for (const img of userImages) {
      userContent.push({ type: 'image', data: img.data, mimeType: img.mimeType });
    }
    lines.push(
      JSON.stringify({
        type: 'message',
        id: userId,
        parentId: lastEntryId,
        timestamp: new Date(now).toISOString(),
        message: {
          role: 'user',
          content: userContent,
          timestamp: now,
        },
      })
    );

    const asstId = `m_${crypto.randomBytes(6).toString('hex')}`;
    // Keep assistant turn lightweight: generated images are already persisted to `.sigma-media/`
    // and referenced in `assistantText` (MessageItem loads them via readLocalImage).
    // Embedding multi-MB base64 blobs into assistant `.jsonl` content causes Pi CLI to count
    // hundreds of thousands of tokens per image and hit 100% context in 1–2 turns.
    const asstContent: any[] = [{ type: 'text', text: assistantText }];
    for (const asset of assets) {
      if (asset.kind === 'image' && asset.base64 && !asset.filePath) {
        asstContent.push({ type: 'image', data: asset.base64, mimeType: asset.mimeType });
      }
    }
    lines.push(
      JSON.stringify({
        type: 'message',
        id: asstId,
        parentId: userId,
        timestamp: new Date(now + 1).toISOString(),
        message: {
          role: 'assistant',
          provider,
          model: modelId,
          ...(imageUsage ? { imageUsage } : {}),
          content: asstContent,
          stopReason: 'stop',
          usage: {
            ...(tokenUsage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }),
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          timestamp: now + 1,
        },
      })
    );

    fs.appendFileSync(thread.sessionFile, `${lines.join('\n')}\n`, 'utf-8');
  } catch (err) {
    console.warn('[media-gen] failed to append media turn to session:', err);
  }
}

export function hasActiveMediaGeneration(): boolean {
  return activeMediaAbortControllers.size > 0;
}

export function cancelMediaGeneration(threadId: string): boolean {
  const ctrl = activeMediaAbortControllers.get(threadId);
  if (!ctrl) return false;
  activeMediaAbortControllers.delete(threadId);
  ctrl.abort();
  return true;
}

export async function runMediaGeneration(
  store: AppStore,
  req: MediaGenRequest,
  emitProgress: (evt: MediaGenProgressEvent) => void,
  options?: { inAgentTurn?: boolean; signal?: AbortSignal },
): Promise<MediaGenResult> {
  const settings = store.getSettings();
  const list = (settings.mediaModels ?? []).filter((m) => m.kind === req.kind);
  const defaultId =
    req.kind === 'image' ? settings.defaultImageModelId : settings.defaultVideoModelId;
  const model =
    (req.modelConfigId ? list.find((m) => m.id === req.modelConfigId) : undefined) ||
    (defaultId ? list.find((m) => m.id === defaultId) : undefined) ||
    list[0];

  if (!model) {
    throw new Error(
      req.kind === 'image'
        ? '尚未配置生图模型，请先在「设置 → 模型 → 生图模型」中添加一个生图模型'
        : '尚未配置生视频模型，请先在「设置 → 模型 → 生视频模型」中添加一个生视频模型'
    );
  }

  const rawBase = resolveMediaBaseUrl(model);
  if (!rawBase) {
    throw new Error(`模型「${model.name}」的 Base URL 不可用，请在「设置 → 模型」检查媒体提供商连接`);
  }
  const apiHost = new URL(rawBase).hostname;
  if (req.kind === 'image' && apiHost === 'api.deepseek.com' && /^deepseek-(?:flash|v4-(?:flash(?:-vision-exp)?|pro))$/i.test(model.modelId)) {
    throw new Error(`「${model.modelId}」是 DeepSeek 对话模型。请在「设置 → 模型 → 生图模型」选择可生成图片的默认模型。`);
  }
  const protocol = model.protocolAuto ? inferMediaProtocol(req.kind, rawBase, model.modelId) : model.protocol;
  const apiKey = resolveMediaModelApiKey(model);
  if (!apiKey) {
    throw new Error(
      `模型「${model.name}」未配置 API Key（或复用的提供商尚未配置 Key），请前往「设置 → 模型」补充`
    );
  }

  const prompt = String(req.prompt || '').trim();
  if (!prompt) {
    throw new Error(req.kind === 'image' ? '请输入图片描述提示词' : '请输入视频描述提示词');
  }

  options?.signal?.throwIfAborted();
  if (options?.inAgentTurn && activeMediaAbortControllers.has(req.threadId)) {
    throw new Error('本会话正在生成媒体，请等当前生成结束。');
  }
  const startedAt = Date.now();
  const outDir = getOutputDir(store, req.threadId);
  cancelMediaGeneration(req.threadId);
  const controller = new AbortController();
  activeMediaAbortControllers.set(req.threadId, controller);
  const abort = () => controller.abort();
  options?.signal?.addEventListener('abort', abort, { once: true });
  const refImages = req.referenceImages ?? [];
  const inferredRatio = inferAspectRatioFromPrompt(prompt, req.kind);
  const aspectRatio = req.aspectRatio || inferredRatio || model.defaultAspectRatio;
  const resolution = req.resolution || model.defaultResolution;
  const duration = req.duration || model.defaultDuration;
  let tokenUsage: MediaTurnUsage | undefined;
  let imageMetrics: Record<string, any> | undefined;
  const noteUsage = (body: any) => {
    tokenUsage = reportedMediaUsage(body) ?? tokenUsage;
    if (req.kind === 'image' && body?.usage && typeof body.usage === 'object') imageMetrics = body.usage;
    return body;
  };
  const parseResponse = (text: string) => noteUsage(JSON.parse(text));

  const progress = (percent: number, message: string) => {
    emitProgress({
      threadId: req.threadId,
      kind: req.kind,
      modelName: model.name,
      status: 'running',
      percent,
      message,
    });
  };

  try {
    const assets: MediaGenAsset[] = [];

    if (req.kind === 'image') {
      progress(15, `正在调用 ${model.name} 生成图片…`);
      const isMiniMax =
        /minimax\.(cn|io)/i.test(rawBase) || /minimax/i.test(model.modelId);

      if (protocol === 'gemini-image') {
        const keyQuery = `?key=${encodeURIComponent(apiKey)}`;
        const url = /\/v1(beta)?$/i.test(rawBase)
          ? `${rawBase}/models/${encodeURIComponent(model.modelId)}:generateContent${keyQuery}`
          : `${rawBase}/v1beta/models/${encodeURIComponent(model.modelId)}:generateContent${keyQuery}`;
        const parts: any[] = [{ text: prompt }];
        for (const img of refImages) {
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        }
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));

        const candParts = parsed?.candidates?.[0]?.content?.parts ?? [];
        for (const p of candParts) {
          const inline = p?.inlineData || p?.inline_data;
          if (inline?.data) {
            const mime = inline.mimeType || inline.mime_type || 'image/png';
            const ext = extFromMime(mime, 'png');
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, Buffer.from(inline.data, 'base64'));
            assets.push({ kind: 'image', filePath, fileName, mimeType: mime, base64: inline.data });
          }
        }
      } else if (protocol === 'gemini-imagen') {
        const keyQuery = `?key=${encodeURIComponent(apiKey)}`;
        const url = /\/v1(beta)?$/i.test(rawBase)
          ? `${rawBase}/models/${encodeURIComponent(model.modelId)}:predict${keyQuery}`
          : `${rawBase}/v1beta/models/${encodeURIComponent(model.modelId)}:predict${keyQuery}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: {
              sampleCount: 1,
              ...(aspectRatio ? { aspectRatio } : {}),
            },
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        const preds: any[] = parsed?.predictions ?? [];
        for (const pred of preds) {
          const b64 = pred?.bytesBase64Encoded;
          if (typeof b64 === 'string' && b64) {
            const mime = pred?.mimeType || 'image/png';
            const ext = extFromMime(mime, 'png');
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
            assets.push({ kind: 'image', filePath, fileName, mimeType: mime, base64: b64 });
          }
        }
      } else if (protocol === 'dashscope-multimodal-image' || protocol === 'dashscope-image') {
        const origin = extractOrigin(rawBase);
        const isMultimodalQwen =
          protocol === 'dashscope-multimodal-image' ||
          /^qwen-image|^wan2\.[6-9]/i.test(model.modelId) ||
          /multimodal-generation/i.test(rawBase);

        let resultUrls: string[] = [];

        if (isMultimodalQwen) {
          // Alibaba Cloud Model Studio Qwen-Image series uses synchronous multimodal-generation endpoint
          const genUrl = rawBase.endsWith('/multimodal-generation/generation')
            ? rawBase
            : `${origin}/api/v1/services/aigc/multimodal-generation/generation`;
          const contentItems: Array<Record<string, string>> = [];
          for (const img of refImages) {
            contentItems.push({ image: `data:${img.mimeType};base64,${img.data}` });
          }
          contentItems.push({ text: prompt });
          const qwenSize = aspectRatioToQwenImageSize(aspectRatio);
          const parameters: Record<string, any> = {
            prompt_extend: true,
            watermark: false,
            n: 1,
            ...(qwenSize ? { size: qwenSize } : {}),
          };
          const resp = await fetch(genUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: model.modelId,
              input: {
                messages: [{ role: 'user', content: contentItems }],
              },
              parameters,
            }),
            signal: controller.signal,
          });
          const text = await resp.text();
          let parsed: any = null;
          try {
            parsed = parseResponse(text);
          } catch {
            parsed = null;
          }
          if (!resp.ok) {
            const baseErr = extractApiError(resp.status, text, parsed);
            if (/coding\.dashscope\.aliyuncs\.com/i.test(origin) && /url error/i.test(baseErr)) {
              throw new Error(
                `${baseErr}（提示：coding.dashscope.aliyuncs.com 为百炼 Coding Plan 编程专用地址，不支持生图；请改用标准百炼地址 https://dashscope.aliyuncs.com/compatible-mode/v1 及标准百炼 API Key）`
              );
            }
            throw new Error(baseErr);
          }

          const choices: any[] = parsed?.output?.choices ?? [];
          for (const ch of choices) {
            const parts: any[] = ch?.message?.content ?? [];
            for (const part of parts) {
              if (typeof part?.image === 'string' && part.image) {
                resultUrls.push(part.image);
              }
            }
          }
          if (resultUrls.length === 0 && Array.isArray(parsed?.output?.results)) {
            resultUrls = parsed.output.results.map((r: any) => r?.url).filter(Boolean);
          }
        } else {
          // Legacy Wanx / Wan2.1~2.5 async text2image endpoint
          const createUrl = `${origin}/api/v1/services/aigc/text2image/image-synthesis`;
          const size = aspectRatioToOpenAISize(aspectRatio)?.replace('x', '*') || '1024*1024';
          const createResp = await fetch(createUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              'X-DashScope-Async': 'enable',
            },
            body: JSON.stringify({
              model: model.modelId,
              input: { prompt },
              parameters: { n: 1, size },
            }),
            signal: controller.signal,
          });
          const createText = await createResp.text();
          let createJson: any = null;
          try {
            createJson = parseResponse(createText);
          } catch {
            createJson = null;
          }
          if (!createResp.ok) {
            throw new Error(extractApiError(createResp.status, createText, createJson));
          }
          const taskId = createJson?.output?.task_id;
          if (!taskId) throw new Error('百炼生图任务创建失败：未返回 task_id');
          for (let step = 0; step < 90; step += 1) {
            progress(
              Math.min(85, 22 + step * 3),
              `百炼生图任务处理中（${String(taskId).slice(0, 10)}…）`
            );
            await delayWithSignal(2500, controller.signal);
            const qResp = await fetch(
              `${origin}/api/v1/tasks/${encodeURIComponent(String(taskId))}`,
              {
                headers: { Authorization: `Bearer ${apiKey}` },
                signal: controller.signal,
              }
            );
            const qText = await qResp.text();
            let qJson: any = null;
            try {
              qJson = parseResponse(qText);
            } catch {
              qJson = null;
            }
            if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
            const st = String(qJson?.output?.task_status || '').toUpperCase();
            if (st === 'SUCCEEDED') {
              resultUrls = (qJson?.output?.results ?? []).map((r: any) => r?.url).filter(Boolean);
              break;
            }
            if (st === 'FAILED' || st === 'CANCELED') {
              throw new Error(qJson?.output?.message || '百炼生图任务失败');
            }
          }
        }
        progress(88, '图片已生成，正在保存到本地…');
        for (const u of resultUrls) {
          const dl = await downloadToBuffer(u, {}, controller.signal);
          const mime = dl.mimeType || 'image/png';
          const ext = extFromMime(mime, 'png');
          const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
          const filePath = path.join(outDir, fileName);
          fs.writeFileSync(filePath, dl.buffer);
          assets.push({
            kind: 'image',
            filePath,
            fileName,
            mimeType: mime,
            base64: dl.buffer.toString('base64'),
          });
        }
      } else if (protocol === 'openai-chat-image') {
        const baseV1 = /\/v\d+(beta)?$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
        const chatUrl = rawBase.endsWith('/chat/completions')
          ? rawBase
          : `${baseV1}/chat/completions`;
        const contentParts: any[] = [{ type: 'text', text: prompt }];
        for (const img of refImages) {
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.data}` },
          });
        }
        const resp = await fetch(chatUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model.modelId,
            messages: [{ role: 'user', content: refImages.length ? contentParts : prompt }],
            modalities: ['image', 'text'],
            ...(aspectRatio ? { image_config: { aspect_ratio: aspectRatio } } : {}),
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        const msg = parsed?.choices?.[0]?.message;
        const imgEntries: any[] = Array.isArray(msg?.images) ? msg.images : [];
        const saveDataUrlOrHttp = async (urlStr: string) => {
          const dataMatch = urlStr.match(/^data:(image\/[^;]+);base64,(.+)$/i);
          if (dataMatch) {
            const mime = dataMatch[1];
            const b64 = dataMatch[2];
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'png')}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
            assets.push({ kind: 'image', filePath, fileName, mimeType: mime, base64: b64 });
            return;
          }
          if (/^https?:\/\//i.test(urlStr)) {
            const dl = await downloadToBuffer(urlStr, {}, controller.signal);
            const mime = dl.mimeType || 'image/png';
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'png')}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, dl.buffer);
            assets.push({
              kind: 'image',
              filePath,
              fileName,
              mimeType: mime,
              base64: dl.buffer.toString('base64'),
            });
          }
        };
        for (const ie of imgEntries) {
          const u = ie?.image_url?.url || ie?.url;
          if (typeof u === 'string') await saveDataUrlOrHttp(u);
        }
        if (assets.length === 0 && typeof msg?.content === 'string') {
          const mdImgs = [...msg.content.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
          for (const u of mdImgs) await saveDataUrlOrHttp(u);
        }
      } else if (protocol === 'bfl-flux-image') {
        const baseV1 = /\/v\d+$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
        const createResp = await fetch(`${baseV1}/${encodeURIComponent(model.modelId)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-key': apiKey,
          },
          body: JSON.stringify({
            prompt,
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
            ...(refImages[0] ? { input_image: refImages[0].data } : {}),
          }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const pollUrl = createJson?.polling_url;
        if (!pollUrl) throw new Error('BFL FLUX 任务创建失败：未返回 polling_url');
        let sampleUrl: string | undefined;
        for (let step = 0; step < 90; step += 1) {
          progress(Math.min(85, 22 + step * 3), 'FLUX 图像生成中…');
          await delayWithSignal(2000, controller.signal);
          const qResp = await fetch(pollUrl, {
            headers: { 'x-key': apiKey },
            signal: controller.signal,
          });
          const qJson: any = noteUsage(await qResp.json().catch(() => null));
          const st = String(qJson?.status || '').toLowerCase();
          if (st === 'ready') {
            sampleUrl = qJson?.result?.sample;
            break;
          }
          if (st === 'error' || st === 'failed' || st === 'content moderated') {
            throw new Error(qJson?.error || `FLUX 生成失败 (${st})`);
          }
        }
        if (!sampleUrl) throw new Error('FLUX 生图超时或未返回图片链接');
        const dl = await downloadToBuffer(sampleUrl, {}, controller.signal);
        const mime = dl.mimeType || 'image/jpeg';
        const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'jpg')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({
          kind: 'image',
          filePath,
          fileName,
          mimeType: mime,
          base64: dl.buffer.toString('base64'),
        });
      } else if (protocol === 'ideogram-image') {
        const origin = extractOrigin(rawBase);
        const genUrl = rawBase.includes('/generate')
          ? rawBase
          : `${origin}/v1/ideogram-v3/generate`;
        const resp = await fetch(genUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Api-Key': apiKey,
          },
          body: JSON.stringify({
            prompt,
            ...(aspectRatio ? { aspect_ratio: aspectRatio.replace(':', 'x') } : {}),
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        for (const item of parsed?.data ?? []) {
          if (item?.url) {
            const dl = await downloadToBuffer(item.url, {}, controller.signal);
            const mime = dl.mimeType || 'image/png';
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'png')}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, dl.buffer);
            assets.push({
              kind: 'image',
              filePath,
              fileName,
              mimeType: mime,
              base64: dl.buffer.toString('base64'),
            });
          }
        }
      } else if (protocol === 'fal-image') {
        const endpoint = rawBase.includes(model.modelId)
          ? rawBase
          : `${rawBase}/${model.modelId.replace(/^\/+/, '')}`;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Key ${apiKey}`,
          },
          body: JSON.stringify({
            prompt,
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
            ...(refImages[0]
              ? { image_url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
              : {}),
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        const falImgs: any[] = Array.isArray(parsed?.images)
          ? parsed.images
          : parsed?.image
            ? [parsed.image]
            : [];
        for (const item of falImgs) {
          const u = typeof item === 'string' ? item : item?.url;
          if (u) {
            const dl = await downloadToBuffer(u, {}, controller.signal);
            const mime = dl.mimeType || 'image/png';
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'png')}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, dl.buffer);
            assets.push({
              kind: 'image',
              filePath,
              fileName,
              mimeType: mime,
              base64: dl.buffer.toString('base64'),
            });
          }
        }
      } else if (protocol === 'minimax-image-v1') {
        const url = rawBase.endsWith('/image_generation')
          ? rawBase
          : `${rawBase.endsWith('/v1') ? rawBase : `${rawBase}/v1`}/image_generation`;
        const body: Record<string, any> = {
          model: model.modelId,
          prompt,
          n: 1,
          response_format: 'url',
        };
        if (aspectRatio) body.aspect_ratio = aspectRatio;
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        checkBaseRespError(resp.status, text, parsed);

        const urls: string[] = parsed?.data?.image_urls ?? [];
        const b64s: string[] = parsed?.data?.image_base64 ?? [];
        progress(75, '图片已生成，正在保存到本地…');
        for (const u of urls) {
          const dl = await downloadToBuffer(u, {}, controller.signal);
          const mime = dl.mimeType || 'image/jpeg';
          const ext = extFromMime(mime, 'jpg');
          const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
          const filePath = path.join(outDir, fileName);
          fs.writeFileSync(filePath, dl.buffer);
          assets.push({
            kind: 'image',
            filePath,
            fileName,
            mimeType: mime,
            base64: dl.buffer.toString('base64'),
          });
        }
        for (const b64 of b64s) {
          const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.png`;
          const filePath = path.join(outDir, fileName);
          fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
          assets.push({ kind: 'image', filePath, fileName, mimeType: 'image/png', base64: b64 });
        }
      } else {
        // `openai-images` / `volcengine-ark-image` / `zhipu-image`
        const baseV1 =
          protocol === 'volcengine-ark-image'
            ? /\/api\/v3$/i.test(rawBase)
              ? rawBase
              : `${rawBase}/api/v3`
            : protocol === 'zhipu-image'
              ? /\/v\d+$/i.test(rawBase)
                ? rawBase
                : `${rawBase}/api/paas/v4`
              : /\/v\d+(beta)?$/i.test(rawBase)
                ? rawBase
                : `${rawBase}/v1`;
        let resp: Response;
        if (refImages.length > 0 && isMiniMax) {
          const editUrl = `${baseV1}/images/edits`;
          const body: Record<string, any> = {
            model: model.modelId,
            prompt,
            images: refImages.map((img) => ({
              image_url: `data:${img.mimeType};base64,${img.data}`,
            })),
            n: 1,
            response_format: 'url',
          };
          if (aspectRatio) body.aspect_ratio = aspectRatio;
          if (resolution) body.area = resolution;
          resp = await fetch(editUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } else if (refImages.length > 0) {
          const editUrl = `${baseV1}/images/edits`;
          const form = new FormData();
          form.append('model', model.modelId);
          form.append('prompt', prompt);
          const first = refImages[0];
          const blob = new Blob([Buffer.from(first.data, 'base64')], { type: first.mimeType });
          form.append('image', blob, `reference.${extFromMime(first.mimeType, 'png')}`);
          const size = aspectRatioToOpenAISize(aspectRatio);
          if (size) form.append('size', size);
          resp = await fetch(editUrl, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form,
            signal: controller.signal,
          });
        } else {
          const genUrl = rawBase.endsWith('/images/generations')
            ? rawBase
            : `${baseV1}/images/generations`;
          const body: Record<string, any> = {
            model: model.modelId,
            prompt,
            n: 1,
          };
          if (isMiniMax) {
            if (aspectRatio) body.aspect_ratio = aspectRatio;
            if (resolution) body.area = resolution;
            body.response_format = 'url';
          } else if (protocol === 'siliconflow-image') {
            const size = aspectRatioToOpenAISize(aspectRatio);
            if (size) body.image_size = size;
          } else {
            const size = aspectRatioToOpenAISize(aspectRatio);
            if (size) body.size = size;
          }
          resp = await fetch(genUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        }

        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        checkBaseRespError(resp.status, text, parsed);

        progress(78, '图片已生成，正在保存到本地…');
        const items: any[] = Array.isArray(parsed?.data)
          ? parsed.data
          : Array.isArray(parsed?.images)
            ? parsed.images
            : [];
        for (const item of items) {
          if (item?.b64_json) {
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.png`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, Buffer.from(item.b64_json, 'base64'));
            assets.push({
              kind: 'image',
              filePath,
              fileName,
              mimeType: 'image/png',
              base64: item.b64_json,
            });
          } else if (item?.url) {
            const dl = await downloadToBuffer(item.url, {}, controller.signal);
            const mime = dl.mimeType || 'image/png';
            const ext = extFromMime(mime, 'png');
            const fileName = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
            const filePath = path.join(outDir, fileName);
            fs.writeFileSync(filePath, dl.buffer);
            assets.push({
              kind: 'image',
              filePath,
              fileName,
              mimeType: mime,
              base64: dl.buffer.toString('base64'),
            });
          }
        }
      }

      if (assets.length === 0) {
        throw new Error('接口调用成功，但未返回任何图片数据');
      }
    } else {
      // ===== VIDEO GENERATION =====
      progress(10, `正在向 ${model.name} 提交视频生成任务…`);
      const origin = extractOrigin(rawBase);
      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };

      if (protocol === 'minimax-video-v2') {
        const createUrl = `${origin}/v2/video_generation`;
        const contentItems: any[] = [{ type: 'text', text: prompt }];
        if (refImages[0]) {
          contentItems.push({
            type: 'image_url',
            image_url: { url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` },
          });
        }
        const body: Record<string, any> = {
          model: model.modelId,
          content: contentItems,
          ...(duration ? { duration } : { duration: 5 }),
          ...(resolution ? { resolution } : {}),
          ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        };
        const createResp = await fetch(createUrl, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        checkBaseRespError(createResp.status, createText, createJson);

        const taskId = createJson?.task_id || createJson?.task?.id || createJson?.id;
        if (!taskId) throw new Error('视频任务创建失败：未返回 task_id');

        let videoUrl: string | undefined;
        let fileId: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          const pct = Math.min(88, 16 + Math.round(step * 1.8));
          progress(pct, `视频正在云端渲染中（任务 ${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);

          const queryResp = await fetch(
            `${origin}/v2/query/video_generation/${encodeURIComponent(String(taskId))}`,
            { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal }
          );
          const qText = await queryResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!queryResp.ok) throw new Error(extractApiError(queryResp.status, qText, qJson));
          const info = qJson?.task ?? qJson;
          const st = String(info?.status || '').toLowerCase();
          if (st === 'succeeded' || st === 'success' || st === 'completed') {
            videoUrl = info?.content?.url || info?.video_url || info?.url;
            fileId = info?.file_id;
            break;
          }
          if (st === 'failed' || st === 'fail' || st === 'cancelled' || st === 'error') {
            throw new Error(info?.error?.message || info?.fail_reason || '视频生成任务失败');
          }
        }

        if (!videoUrl && fileId) {
          const fileResp = await fetch(
            `${origin}/v1/files/retrieve?file_id=${encodeURIComponent(String(fileId))}`,
            { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal }
          );
          const fJson: any = noteUsage(await fileResp.json().catch(() => null));
          videoUrl = fJson?.file?.download_url;
        }
        if (!videoUrl) throw new Error('视频生成超时或未返回下载链接');

        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const ext = extFromMime(mime, 'mp4');
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'minimax-video-v1') {
        const createUrl = `${origin}/v1/video_generation`;
        const body: Record<string, any> = {
          model: model.modelId,
          prompt,
          ...(duration ? { duration } : { duration: 6 }),
          ...(resolution ? { resolution } : {}),
          ...(refImages[0]
            ? { first_frame_image: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
            : {}),
        };
        const createResp = await fetch(createUrl, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        checkBaseRespError(createResp.status, createText, createJson);

        const taskId = createJson?.task_id;
        if (!taskId) throw new Error('视频任务创建失败：未返回 task_id');

        let fileId: string | undefined;
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          const pct = Math.min(88, 16 + Math.round(step * 1.8));
          progress(pct, `视频正在云端渲染中（任务 ${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);

          const queryResp = await fetch(
            `${origin}/v1/query/video_generation?task_id=${encodeURIComponent(String(taskId))}`,
            { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal }
          );
          const qText = await queryResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!queryResp.ok) throw new Error(extractApiError(queryResp.status, qText, qJson));
          const st = String(qJson?.status || '').toLowerCase();
          if (st === 'success' || st === 'succeeded') {
            fileId = qJson?.file_id;
            videoUrl = qJson?.video_url;
            break;
          }
          if (st === 'fail' || st === 'failed') {
            throw new Error(qJson?.base_resp?.status_msg || '视频生成任务失败');
          }
        }

        if (!videoUrl && fileId) {
          const fileResp = await fetch(
            `${origin}/v1/files/retrieve?file_id=${encodeURIComponent(String(fileId))}`,
            { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal }
          );
          const fJson: any = noteUsage(await fileResp.json().catch(() => null));
          videoUrl = fJson?.file?.download_url;
        }
        if (!videoUrl) throw new Error('视频生成超时或未获取到下载链接');

        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const ext = extFromMime(mime, 'mp4');
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'volcengine-ark-video') {
        const baseV3 = /\/api\/v3$/i.test(rawBase) ? rawBase : `${rawBase}/api/v3`;
        const contentItems: any[] = [{ type: 'text', text: prompt }];
        if (refImages[0]) {
          contentItems.push({
            type: 'image_url',
            image_url: { url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` },
          });
        }
        const createResp = await fetch(`${baseV3}/contents/generations/tasks`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ model: model.modelId, content: contentItems }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.id || createJson?.task_id;
        if (!taskId) throw new Error('火山引擎视频任务创建失败：未返回任务 ID');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `火山引擎视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${baseV3}/contents/generations/tasks/${encodeURIComponent(String(taskId))}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: controller.signal,
          });
          const qText = await qResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
          const st = String(qJson?.status || '').toLowerCase();
          if (st === 'succeeded' || st === 'completed') {
            videoUrl = qJson?.content?.video_url || qJson?.video_url;
            break;
          }
          if (st === 'failed' || st === 'cancelled' || st === 'expired') {
            throw new Error(qJson?.error?.message || '火山引擎视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('火山引擎视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'dashscope-video') {
        const createResp = await fetch(
          `${origin}/api/v1/services/aigc/video-generation/video-synthesis`,
          {
            method: 'POST',
            headers: { ...authHeaders, 'X-DashScope-Async': 'enable' },
            body: JSON.stringify({
              model: model.modelId,
              input: {
                prompt,
                ...(refImages[0]
                  ? { img_url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
                  : {}),
              },
              parameters: {
                ...(resolution ? { resolution } : {}),
                ...(duration ? { duration } : {}),
              },
            }),
            signal: controller.signal,
          }
        );
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.output?.task_id;
        if (!taskId) throw new Error('百炼视频任务创建失败：未返回 task_id');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `百炼视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${origin}/api/v1/tasks/${encodeURIComponent(String(taskId))}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: controller.signal,
          });
          const qText = await qResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
          const st = String(qJson?.output?.task_status || '').toUpperCase();
          if (st === 'SUCCEEDED') {
            videoUrl = qJson?.output?.video_url;
            break;
          }
          if (st === 'FAILED' || st === 'CANCELED') {
            throw new Error(qJson?.output?.message || '百炼视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('百炼视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'zhipu-video') {
        const baseV4 = /\/v\d+$/i.test(rawBase) ? rawBase : `${rawBase}/api/paas/v4`;
        const createResp = await fetch(`${baseV4}/videos/generations`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            model: model.modelId,
            prompt,
            ...(refImages[0]
              ? { image_url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
              : {}),
            ...(duration ? { duration } : {}),
          }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.id;
        if (!taskId) throw new Error('智谱视频任务创建失败：未返回任务 ID');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `智谱视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${baseV4}/async-result/${encodeURIComponent(String(taskId))}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: controller.signal,
          });
          const qText = await qResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
          const st = String(qJson?.task_status || '').toUpperCase();
          if (st === 'SUCCESS') {
            videoUrl = qJson?.video_result?.[0]?.url;
            break;
          }
          if (st === 'FAIL') {
            throw new Error(qJson?.error?.message || '智谱视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('智谱视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'kling-video') {
        const baseV1 = /\/v\d+$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
        const ep = refImages[0] ? 'image2video' : 'text2video';
        const createResp = await fetch(`${baseV1}/videos/${ep}`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            model_name: model.modelId,
            prompt,
            ...(refImages[0] ? { image: refImages[0].data } : {}),
            ...(duration ? { duration: String(duration) } : { duration: '5' }),
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
          }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.data?.task_id || createJson?.task_id;
        if (!taskId) throw new Error('可灵视频任务创建失败：未返回 task_id');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `可灵视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${baseV1}/videos/${ep}/${encodeURIComponent(String(taskId))}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: controller.signal,
          });
          const qText = await qResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
          const st = String(qJson?.data?.task_status || '').toLowerCase();
          if (st === 'succeed' || st === 'succeeded' || st === 'completed') {
            videoUrl = qJson?.data?.task_result?.videos?.[0]?.url;
            break;
          }
          if (st === 'failed') {
            throw new Error(qJson?.data?.task_status_msg || '可灵视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('可灵视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'gemini-veo') {
        const baseV = /\/v1(beta)?$/i.test(rawBase) ? rawBase : `${rawBase}/v1beta`;
        const keyQuery = `?key=${encodeURIComponent(apiKey)}`;
        const createResp = await fetch(
          `${baseV}/models/${encodeURIComponent(model.modelId)}:predictLongRunning${keyQuery}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              instances: [{ prompt }],
              parameters: {
                ...(aspectRatio ? { aspectRatio } : {}),
                ...(duration ? { durationSeconds: duration } : {}),
              },
            }),
            signal: controller.signal,
          }
        );
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const opName = createJson?.name;
        if (!opName) throw new Error('Google Veo 任务创建失败：未返回 operation name');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), 'Google Veo 视频渲染中…');
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${baseV}/${opName}${keyQuery}`, {
            headers: { 'x-goog-api-key': apiKey },
            signal: controller.signal,
          });
          const qText = await qResp.text();
          let qJson: any = null;
          try {
            qJson = parseResponse(qText);
          } catch {
            qJson = null;
          }
          if (!qResp.ok) throw new Error(extractApiError(qResp.status, qText, qJson));
          if (qJson?.done) {
            if (qJson?.error) throw new Error(qJson.error.message || 'Veo 视频生成失败');
            videoUrl =
              qJson?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ||
              qJson?.response?.videos?.[0]?.uri;
            break;
          }
        }
        if (!videoUrl) throw new Error('Google Veo 视频生成超时或未返回地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, { 'x-goog-api-key': apiKey }, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'vidu-video') {
        const ep = refImages[0] ? 'img2video' : 'text2video';
        const baseV2 = /\/ent\/v2$/i.test(rawBase) ? rawBase : `${origin}/ent/v2`;
        const createResp = await fetch(`${baseV2}/${ep}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Token ${apiKey}`,
          },
          body: JSON.stringify({
            model: model.modelId,
            prompt,
            ...(refImages[0]
              ? { images: [`data:${refImages[0].mimeType};base64,${refImages[0].data}`] }
              : {}),
            ...(duration ? { duration } : {}),
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
            ...(resolution ? { resolution: resolution.toLowerCase() } : {}),
          }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.task_id || createJson?.id;
        if (!taskId) throw new Error('Vidu 视频任务创建失败：未返回 task_id');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `Vidu 视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(
            `${baseV2}/tasks/${encodeURIComponent(String(taskId))}/creations`,
            { headers: { Authorization: `Token ${apiKey}` }, signal: controller.signal }
          );
          const qJson: any = noteUsage(await qResp.json().catch(() => null));
          const st = String(qJson?.state || '').toLowerCase();
          if (st === 'success') {
            videoUrl = qJson?.creations?.[0]?.url;
            break;
          }
          if (st === 'failed') {
            throw new Error(qJson?.err_code || 'Vidu 视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('Vidu 视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'runway-video') {
        const baseV1 = /\/v\d+$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
        const ep = refImages[0] ? 'image_to_video' : 'text_to_video';
        const runwayHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-Runway-Version': '2024-11-06',
        };
        const createResp = await fetch(`${baseV1}/${ep}`, {
          method: 'POST',
          headers: runwayHeaders,
          body: JSON.stringify({
            model: model.modelId,
            promptText: prompt,
            ...(refImages[0]
              ? { promptImage: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
              : {}),
            ...(duration ? { duration } : { duration: 5 }),
            ...(aspectRatio ? { ratio: aspectRatio === '9:16' ? '720:1280' : '1280:720' } : {}),
          }),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));
        const taskId = createJson?.id;
        if (!taskId) throw new Error('Runway 视频任务创建失败：未返回任务 ID');
        let videoUrl: string | undefined;
        for (let step = 0; step < 150; step += 1) {
          progress(Math.min(88, 16 + Math.round(step * 1.8)), `Runway 视频渲染中（${String(taskId).slice(0, 10)}…）`);
          await delayWithSignal(4000, controller.signal);
          const qResp = await fetch(`${baseV1}/tasks/${encodeURIComponent(String(taskId))}`, {
            headers: runwayHeaders,
            signal: controller.signal,
          });
          const qJson: any = noteUsage(await qResp.json().catch(() => null));
          const st = String(qJson?.status || '').toUpperCase();
          if (st === 'SUCCEEDED') {
            videoUrl = qJson?.output?.[0];
            break;
          }
          if (st === 'FAILED' || st === 'CANCELLED') {
            throw new Error(qJson?.failure || 'Runway 视频生成失败');
          }
        }
        if (!videoUrl) throw new Error('Runway 视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else if (protocol === 'fal-video') {
        const endpoint = rawBase.includes(model.modelId)
          ? rawBase
          : `${rawBase}/${model.modelId.replace(/^\/+/, '')}`;
        progress(30, `正在通过 fal.ai 调用 ${model.name} 生成视频…`);
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Key ${apiKey}`,
          },
          body: JSON.stringify({
            prompt,
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
            ...(duration ? { duration: String(duration) } : {}),
            ...(refImages[0]
              ? { image_url: `data:${refImages[0].mimeType};base64,${refImages[0].data}` }
              : {}),
          }),
          signal: controller.signal,
        });
        const text = await resp.text();
        let parsed: any = null;
        try {
          parsed = parseResponse(text);
        } catch {
          parsed = null;
        }
        if (!resp.ok) throw new Error(extractApiError(resp.status, text, parsed));
        const videoUrl = parsed?.video?.url || parsed?.video_url || parsed?.url;
        if (!videoUrl) throw new Error('fal.ai 视频生成未返回视频地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const dl = await downloadToBuffer(videoUrl, {}, controller.signal);
        const mime = dl.mimeType || 'video/mp4';
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${extFromMime(mime, 'mp4')}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      } else {
        // `openai-videos` (OpenAI Sora / compatible /v1/videos)
        const baseV1 = /\/v\d+(beta)?$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
        const createUrl = rawBase.endsWith('/videos') ? rawBase : `${baseV1}/videos`;
        const body: Record<string, any> = {
          model: model.modelId,
          prompt,
          ...(duration ? { seconds: String(duration) } : {}),
          ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
          ...(resolution ? { resolution } : {}),
        };
        const createResp = await fetch(createUrl, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const createText = await createResp.text();
        let createJson: any = null;
        try {
          createJson = parseResponse(createText);
        } catch {
          createJson = null;
        }
        if (!createResp.ok) throw new Error(extractApiError(createResp.status, createText, createJson));

        const jobId = createJson?.id || createJson?.task_id;
        let videoUrl: string | undefined =
          createJson?.url || createJson?.video_url || createJson?.data?.[0]?.url;

        if (!videoUrl && jobId) {
          for (let step = 0; step < 150; step += 1) {
            const pct = Math.min(88, 16 + Math.round(step * 1.8));
            progress(pct, `视频正在云端渲染中（任务 ${String(jobId).slice(0, 10)}…）`);
            await delayWithSignal(4000, controller.signal);

            const pollResp = await fetch(
              `${baseV1}/videos/${encodeURIComponent(String(jobId))}`,
              { headers: { Authorization: `Bearer ${apiKey}` }, signal: controller.signal }
            );
            const pText = await pollResp.text();
            let pJson: any = null;
            try {
              pJson = parseResponse(pText);
            } catch {
              pJson = null;
            }
            if (!pollResp.ok) throw new Error(extractApiError(pollResp.status, pText, pJson));
            const st = String(pJson?.status || '').toLowerCase();
            if (typeof pJson?.progress === 'number' && pJson.progress > 0) {
              progress(Math.min(90, Math.round(pJson.progress)), `视频渲染进度 ${Math.round(pJson.progress)}%…`);
            }
            if (st === 'completed' || st === 'succeeded' || st === 'success') {
              videoUrl = pJson?.url || pJson?.video_url || `${baseV1}/videos/${encodeURIComponent(String(jobId))}/content`;
              break;
            }
            if (st === 'failed' || st === 'error' || st === 'cancelled') {
              throw new Error(pJson?.error?.message || '视频生成任务失败');
            }
          }
        }

        if (!videoUrl) throw new Error('视频生成超时或未返回下载地址');
        progress(92, '视频渲染完成，正在下载到本地…');
        const needAuth = videoUrl.startsWith(origin);
        const dl = await downloadToBuffer(
          videoUrl,
          needAuth ? { Authorization: `Bearer ${apiKey}` } : {},
          controller.signal
        );
        const mime = dl.mimeType || 'video/mp4';
        const ext = extFromMime(mime, 'mp4');
        const fileName = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
        const filePath = path.join(outDir, fileName);
        fs.writeFileSync(filePath, dl.buffer);
        assets.push({ kind: 'video', filePath, fileName, mimeType: mime });
      }
    }

    const latencyMs = Date.now() - startedAt;
    const savedPaths = assets.map((a) => `\`${a.filePath}\``).join('\n');
    const summaryText =
      req.kind === 'image'
        ? `已使用 **${model.name}** 生成 ${assets.length} 张图片（耗时 ${(latencyMs / 1000).toFixed(1)}s）：\n${savedPaths}`
        : `已使用 **${model.name}** 生成视频（耗时 ${(latencyMs / 1000).toFixed(1)}s）：\n${savedPaths}`;

    controller.signal.throwIfAborted();
    const provider = model.reuseBaseUrlProviderId || model.providerName || apiHost;
    const imageUsage = req.kind === 'image'
      ? collectImageBilling(model.modelId, apiHost, assets, refImages.length, imageMetrics)
      : undefined;
    if (!options?.inAgentTurn) {
      appendMediaTurnToSession(
        store, req.threadId, req.rawUserText || `@${req.kind} ${prompt}`, refImages, summaryText,
        assets, provider, model.modelId, tokenUsage, imageUsage,
      );
    }

    emitProgress({
      threadId: req.threadId,
      kind: req.kind,
      modelName: model.name,
      status: 'completed',
      percent: 100,
      message: req.kind === 'image' ? '图片生成完成' : '视频生成完成',
    });

    return {
      ok: true,
      kind: req.kind,
      modelId: model.modelId,
      modelName: model.name,
      assets,
      text: summaryText,
      latencyMs,
      ...(options?.inAgentTurn && req.kind === 'image'
        ? { imageModelUsage: { provider, modelId: model.modelId, tokens: tokenUsage, imageUsage } }
        : {}),
    };
  } catch (err: any) {
    const isCancelled = controller.signal.aborted;
    const msg = isCancelled ? '已取消生成' : err?.message || String(err);
    emitProgress({
      threadId: req.threadId,
      kind: req.kind,
      modelName: model.name,
      status: isCancelled ? 'cancelled' : 'error',
      percent: 0,
      message: msg,
    });
    return {
      ok: false,
      kind: req.kind,
      modelId: model.modelId,
      modelName: model.name,
      assets: [],
      text: '',
      latencyMs: Date.now() - startedAt,
      error: msg,
    };
  } finally {
    options?.signal?.removeEventListener('abort', abort);
    if (activeMediaAbortControllers.get(req.threadId) === controller) {
      activeMediaAbortControllers.delete(req.threadId);
    }
  }
}
