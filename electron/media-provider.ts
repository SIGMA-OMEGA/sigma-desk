import type { MediaModelKind, MediaModelProtocol } from './types';

// Models supported by the built-in MiniMax media adapters. The chat catalog omits them.
export const MINIMAX_MEDIA_MODELS: Record<MediaModelKind, { id: string; name?: string }[]> = {
  image: [
    { id: 'MiniMax-H3-Image' },
    { id: 'MiniMax-H3-Image-Highspeed' },
    { id: 'image-01' },
  ],
  video: [
    { id: 'MiniMax-H3' },
    { id: 'MiniMax-Hailuo-02' },
  ],
};

export interface MediaProtocolOption {
  value: MediaModelProtocol;
  label: string;
  endpointHint: string;
}

export const MEDIA_PROTOCOL_OPTIONS: Record<MediaModelKind, MediaProtocolOption[]> = {
  image: [
    {
      value: 'openai-images',
      label: 'OpenAI 兼容生图（GPT Image / MiniMax H3 / Grok / 通用中转）',
      endpointHint: '/v1/images/generations',
    },
    {
      value: 'openai-chat-image',
      label: 'OpenRouter / 对话接口出图（chat/completions 多模态）',
      endpointHint: '/v1/chat/completions (modalities: image)',
    },
    {
      value: 'dashscope-multimodal-image',
      label: '阿里云百炼 Qwen-Image 同步多模态生图（Qwen-Image / Wan2.6+）',
      endpointHint: '/api/v1/services/aigc/multimodal-generation/generation',
    },
    {
      value: 'dashscope-image',
      label: '阿里云百炼 通义万相异步生图（Wanx / Wan2.1~2.5）',
      endpointHint: '/api/v1/services/aigc/text2image/image-synthesis',
    },
    {
      value: 'volcengine-ark-image',
      label: '火山引擎 / 豆包即梦生图（Seedream）',
      endpointHint: '/api/v3/images/generations',
    },
    {
      value: 'minimax-image-v1',
      label: 'MiniMax 旧版生图（image-01）',
      endpointHint: '/v1/image_generation',
    },
    {
      value: 'zhipu-image',
      label: '智谱清言生图（CogView）',
      endpointHint: '/api/paas/v4/images/generations',
    },
    {
      value: 'siliconflow-image',
      label: '硅基流动生图（FLUX / Kolors / Qwen-Image）',
      endpointHint: '/v1/images/generations (image_size)',
    },
    {
      value: 'gemini-image',
      label: 'Google Gemini 原生生图（Gemini Flash Image / Nano Banana）',
      endpointHint: '/v1beta/models/{model}:generateContent',
    },
    {
      value: 'gemini-imagen',
      label: 'Google Imagen 专用生图（Imagen 3 / 4）',
      endpointHint: '/v1beta/models/{model}:predict',
    },
    {
      value: 'bfl-flux-image',
      label: 'Black Forest Labs 官方 FLUX（FLUX.1.1 / Kontext）',
      endpointHint: '/v1/{model} + polling_url',
    },
    {
      value: 'ideogram-image',
      label: 'Ideogram 官方生图（Ideogram 2 / 3）',
      endpointHint: '/v1/ideogram-v3/generate',
    },
    {
      value: 'fal-image',
      label: 'fal.ai 聚合生图（FLUX / Recraft / Ideogram）',
      endpointHint: 'https://fal.run/{model}',
    },
  ],
  video: [
    {
      value: 'minimax-video-v2',
      label: 'MiniMax V2 视频（MiniMax-H3）',
      endpointHint: '/v2/video_generation',
    },
    {
      value: 'minimax-video-v1',
      label: 'MiniMax V1 视频（海螺 Hailuo / T2V / I2V）',
      endpointHint: '/v1/video_generation',
    },
    {
      value: 'volcengine-ark-video',
      label: '火山引擎 / 豆包即梦视频（Seedance）',
      endpointHint: '/api/v3/contents/generations/tasks',
    },
    {
      value: 'dashscope-video',
      label: '阿里云百炼 / 通义万相视频（Wan2.x）',
      endpointHint: '/api/v1/services/aigc/video-generation/video-synthesis',
    },
    {
      value: 'zhipu-video',
      label: '智谱清言视频（CogVideoX）',
      endpointHint: '/api/paas/v4/videos/generations',
    },
    {
      value: 'kling-video',
      label: '可灵 Kling 视频（text2video / image2video）',
      endpointHint: '/v1/videos/text2video',
    },
    {
      value: 'vidu-video',
      label: '生数 Vidu 视频（Vidu Q1 / 2.0）',
      endpointHint: '/ent/v2/text2video',
    },
    {
      value: 'openai-videos',
      label: 'OpenAI 兼容视频（Sora 2 / 兼容中转）',
      endpointHint: '/v1/videos',
    },
    {
      value: 'runway-video',
      label: 'Runway 视频（Gen-3 / Gen-4）',
      endpointHint: '/v1/image_to_video / /v1/text_to_video',
    },
    {
      value: 'gemini-veo',
      label: 'Google Veo 视频（Veo 2 / 3）',
      endpointHint: '/v1beta/models/{model}:predictLongRunning',
    },
    {
      value: 'fal-video',
      label: 'fal.ai 聚合视频（Kling / Hailuo / Wan / Veo）',
      endpointHint: 'https://fal.run/{model}',
    },
  ],
};

export function mediaBaseUrl(value: string): URL | undefined {
  try {
    const url = new URL(value.trim());
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url;
    }
  } catch {
    // A URL draft may be empty or incomplete.
  }
}

export type MediaProviderFamily =
  | 'minimax'
  | 'gemini'
  | 'openai'
  | 'openrouter'
  | 'volcengine'
  | 'dashscope'
  | 'zhipu'
  | 'siliconflow'
  | 'bfl'
  | 'ideogram'
  | 'fal'
  | 'kling'
  | 'vidu'
  | 'runway';

export function mediaProviderFamily(value: string): MediaProviderFamily | undefined {
  const host = mediaBaseUrl(value)?.hostname?.toLowerCase();
  if (!host) return undefined;
  if (host === 'generativelanguage.googleapis.com' || host.endsWith('.googleapis.com')) return 'gemini';
  if (host === 'api.openai.com' || host === 'api.x.ai') return 'openai';
  if (host.includes('openrouter.ai')) return 'openrouter';
  if (/^api\.(minimax\.(cn|io|chat)|minimaxi\.com)$/i.test(host)) return 'minimax';
  if (host.includes('volces.com') || host.includes('volcengine')) return 'volcengine';
  if (
    host.includes('dashscope.aliyuncs.com') ||
    host.includes('dashscope-intl.aliyuncs.com') ||
    host.endsWith('.maas.aliyuncs.com')
  ) {
    return 'dashscope';
  }
  if (host.includes('bigmodel.cn')) return 'zhipu';
  if (host.includes('siliconflow.cn') || host.includes('siliconflow.com')) return 'siliconflow';
  if (host.includes('bfl.ml') || host.includes('bfl.ai')) return 'bfl';
  if (host.includes('ideogram.ai')) return 'ideogram';
  if (host === 'fal.run' || host.endsWith('.fal.run') || host.endsWith('.fal.ai')) return 'fal';
  if (host.includes('klingai.com')) return 'kling';
  if (host.includes('vidu.cn') || host.includes('vidu.studio')) return 'vidu';
  if (host.includes('runwayml.com')) return 'runway';
  return undefined;
}

/**
 * Automatically infers aspect ratio from user prompt when the user selected "自动画幅".
 * Priority: explicit ratio (e.g. "16:9", "3比4") > scene/orientation keywords > undefined (let model decide).
 */
export function inferAspectRatioFromPrompt(
  prompt: string,
  kind: MediaModelKind
): string | undefined {
  const text = String(prompt || '').trim();
  if (!text) return undefined;

  const explicit = text.match(
    /(?:^|[^\d])(21|16|9|4|3|2|1)\s*[:：比x×\/]\s*(21|16|9|4|3|2|1)(?:[^\d]|$)/i
  );
  if (explicit) {
    const pair = `${explicit[1]}:${explicit[2]}`;
    if (['16:9', '9:16', '4:3', '3:4', '1:1', '21:9', '3:2', '2:3'].includes(pair)) {
      return pair;
    }
  }

  if (/(竖屏|竖版|竖图|手机壁纸|手机屏保|抖音|快手|短视频|9比16)/i.test(text)) {
    return '9:16';
  }
  if (
    /(横屏|横版|横图|宽屏|电脑壁纸|桌面壁纸|横幅|banner|ppt|幻灯片|电影画幅|b站封面|youtube)/i.test(
      text
    )
  ) {
    return '16:9';
  }
  if (/(正方形|方形|方图|头像|logo|图标|表情包|1比1)/i.test(text)) {
    return '1:1';
  }
  if (kind === 'image' && /(海报|贺报|小红书|传单|宣传单|易拉宝|竖构图|杂志封面)/i.test(text)) {
    return '3:4';
  }

  return undefined;
}

export function normalizeReusedMediaBaseUrl(value: string): string {
  const url = mediaBaseUrl(value);
  if (!url) return '';
  const family = mediaProviderFamily(value);
  if (family === 'minimax' && /^\/anthropic(?:\/v1)?\/?$/i.test(url.pathname)) {
    return url.origin;
  }
  if (family === 'gemini' && /^\/v1(?:beta)?\/openai\/?$/i.test(url.pathname)) {
    return url.origin + url.pathname.replace(/\/openai\/?$/i, '');
  }
  return value.trim().replace(/\/+$/, '');
}

export function inferMediaProtocol(
  kind: MediaModelKind,
  baseUrl: string,
  modelId: string
): MediaModelProtocol {
  const family = mediaProviderFamily(baseUrl);
  const mid = String(modelId || '').trim().toLowerCase();

  if (kind === 'image') {
    if (family === 'openrouter') return 'openai-chat-image';
    if (family === 'fal' || /^fal-ai\//i.test(mid)) return 'fal-image';
    if (family === 'bfl' || /^flux-(?:pro|dev|kontext|2)/i.test(mid)) return 'bfl-flux-image';
    if (family === 'ideogram' || /^ideogram|^v_[23]/i.test(mid)) return 'ideogram-image';
    if (family === 'siliconflow') return 'siliconflow-image';
    if (family === 'gemini' || /^imagen[-_]/i.test(mid) || /^gemini-.*image/i.test(mid)) {
      return /^imagen/i.test(mid) ? 'gemini-imagen' : 'gemini-image';
    }
    if (family === 'volcengine' || /seedream|doubao.*image/i.test(mid)) {
      return 'volcengine-ark-image';
    }
    if (family === 'dashscope' || /^wanx|^wan\d|^qwen-image/i.test(mid)) {
      if (/^qwen-image|^wan2\.[6-9]/i.test(mid) || /multimodal-generation/i.test(baseUrl)) {
        return 'dashscope-multimodal-image';
      }
      return 'dashscope-image';
    }
    if (family === 'zhipu' || /^cogview/i.test(mid)) {
      return 'zhipu-image';
    }
    if (family === 'minimax' || /^image-01(?:-|$)/i.test(mid)) {
      return /^image-01(?:-|$)/i.test(mid) ? 'minimax-image-v1' : 'openai-images';
    }
    return 'openai-images';
  }

  // Video protocols
  if (family === 'fal' || /^fal-ai\//i.test(mid)) return 'fal-video';
  if (family === 'vidu' || /^vidu/i.test(mid)) return 'vidu-video';
  if (family === 'runway' || /^gen[34]/i.test(mid)) return 'runway-video';
  if (family === 'minimax' || /minimax|hailuo|^(?:t2v|i2v|s2v)-01|video-01/i.test(mid)) {
    return /hailuo|video-01|^(?:t2v|i2v|s2v)-01/i.test(mid)
      ? 'minimax-video-v1'
      : 'minimax-video-v2';
  }
  if (family === 'volcengine' || /seedance|doubao.*video/i.test(mid)) {
    return 'volcengine-ark-video';
  }
  if (family === 'dashscope' || /^wanx|^wan2|^wan\d/i.test(mid)) {
    return 'dashscope-video';
  }
  if (family === 'zhipu' || /^cogvideo/i.test(mid)) {
    return 'zhipu-video';
  }
  if (family === 'kling' || /^kling/i.test(mid)) {
    return 'kling-video';
  }
  if (family === 'gemini' || /^veo[-_]/i.test(mid)) {
    return 'gemini-veo';
  }
  return 'openai-videos';
}
