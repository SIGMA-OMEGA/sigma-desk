import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  ArrowUp,
  Square,
  X,
  Paperclip,
  Image as ImageIcon,
  Video as VideoIcon,
  Check,
  Sparkles,
  CornerDownRight,
  ChevronRight,
  ChevronUp,
  Search,
  Laptop,
  Folder,
  FolderPlus,
  Info,
  Settings2,
  Mic,
  Volume2,
  VolumeX,
  Loader2,
  BookMarked,
  Scale,
  MessageCircle,
} from 'lucide-react';
import { ExtensionUIDialog } from './ExtensionUIDialog';
import { useVoiceModelInstall } from './useVoiceModelInstall';
import { BrowserTargetPicker } from './BrowserTargetPicker';
import type { BrowserTabInfo } from '../../electron/browser-protocol';
import { ApprovalModePicker } from './ApprovalModePicker';
import { ImageLightbox } from './ImageLightbox';
import { useImageContextMenu } from './ImageContextMenu';
import { dragImage } from '../image-actions';
import { CliProviderIcon } from './CliProviderIcons';
import { PluginBrandIcon } from './PluginBrandIcons';
import { STANDALONE_CONVERSATIONS_PROJECT_ID } from '../types/pi';
import { inferAspectRatioFromPrompt } from '../../electron/media-provider';
import type {
  AgentEngine,
  AttachmentItem,
  CliProviderConfig,
  ExtensionUIDialogRequest,
  InstalledPlugin,
  ManagedRule,
  MediaModelConfig,
  MediaModelKind,
  MediaSendOverride,
  PermissionMode,
  PiModel,
  PiSessionStats,
  PiSlashCommand,
  ProjectItem,
  QueuedMessageMode,
  SendMessageShortcut,
  ThreadTelemetry,
  VoiceSettings,
  VoiceSttEngine,
} from '../types/pi';

interface ComposerProps {
  threadId?: string;
  draftBrowserTarget?: BrowserTabInfo | null;
  onDraftBrowserTarget?: (tab: BrowserTabInfo | null) => void;
  disabled: boolean;
  isStreaming: boolean;
  isNewChat?: boolean;
  engine?: AgentEngine;
  cliProviders?: CliProviderConfig[];
  onChangeEngine?: (engine: AgentEngine) => void;
  onOpenAgentProviders?: () => void;
  projects?: ProjectItem[];
  selectedProjectId?: string | null;
  onSelectProject?: (projectId: string) => void;
  onCreateProject?: () => void;
  projectPickerOpenSignal?: number;
  permissionMode: PermissionMode;
  permissionModeLocked?: boolean;
  currentModel: PiModel | null;
  availableModels: PiModel[];
  modelsSyncing?: boolean;
  voiceSettings?: VoiceSettings;
  onSaveVoiceSettings?: (patch: Partial<VoiceSettings>) => Promise<void>;
  onNotify?: (msg: string) => void;
  latestAssistantReply?: { id: string; text: string } | null;
  providerDisplayNames?: Record<string, string>;
  thinkingLevel: string;
  availableThinkingLevels: string[];
  agentTeamEnabled?: boolean;
  onToggleAgentTeam?: (enabled: boolean) => void;
  queuedMessageMode?: QueuedMessageMode;
  sendMessageShortcut?: SendMessageShortcut;
  stats: PiSessionStats | null;
  telemetry?: ThreadTelemetry;
  turnCount?: number;
  commands: PiSlashCommand[];
  codeReviewEnabled: boolean;
  onOpenCodeReview: (instructions: string) => void;
  rules?: ManagedRule[];
  plugins?: InstalledPlugin[];
  mediaModels?: MediaModelConfig[];
  defaultImageModelId?: string;
  defaultVideoModelId?: string;
  activeProjectId?: string | null;
  onOpenRules?: () => void;
  onOpenMediaModels?: (kind: MediaModelKind) => void;
  queuedSteering: string[];
  queuedFollowUp: string[];
  pendingDialog: ExtensionUIDialogRequest | null;
  draftText: string;
  focusSignal?: number;
  attachments: AttachmentItem[];
  setAttachments: React.Dispatch<React.SetStateAction<AttachmentItem[]>>;
  onDraftChange: (text: string) => void;
  onSend: (
    text: string,
    attachments: AttachmentItem[],
    streamingBehavior?: 'steer' | 'followUp',
    mediaOverride?: MediaSendOverride
  ) => boolean | void | Promise<boolean | void>;
  onAbort: () => void;
  onClearQueue: () => void;
  onChangePermissionMode: (mode: PermissionMode) => void;
  onSelectModel: (provider: string, modelId: string) => void;
  onSelectThinking: (level: string) => void;
  onCompact: () => void;
  onRespondExtensionUI: (response: Record<string, any>) => Promise<boolean>;
}

const THINKING_LABELS: Record<string, string> = {
  off: '关闭',
  minimal: '极简',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
};

function formatSeconds1(ms?: number): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  return ms < 100 ? '<0.1s' : `${(ms / 1000).toFixed(1)}s`;
}

function formatCompactTok(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatProviderHeading(
  provider: string,
  providerDisplayNames?: Record<string, string>
): string {
  const custom = providerDisplayNames?.[provider]?.trim();
  if (custom) return custom;
  const map: Record<string, string> = {
    deepseek: 'DeepSeek',
    'deepseek-custom': 'DeepSeek',
    openai: 'OpenAI',
    'openai-codex': 'OpenAI Codex',
    antigravity: 'Antigravity',
    anthropic: 'Anthropic',
    google: 'Google',
    'google-vertex': 'Google Vertex',
    'github-copilot': 'GitHub Copilot',
    openrouter: 'OpenRouter',
    'kimi-coding': 'Kimi',
    xai: 'xAI',
    groq: 'Groq',
    mistral: 'Mistral',
    ollama: 'Ollama',
    meta: 'Meta',
    radius: 'Radius',
  };
  return map[provider.toLowerCase()] ?? provider;
}

const FALLBACK_PROVIDERS: CliProviderConfig[] = [
  { id: 'pi', presetId: 'pi', displayName: 'Pi', enabled: true, protocol: 'pi-rpc', builtIn: true },
  { id: 'codex', presetId: 'codex', displayName: 'Codex', enabled: true, protocol: 'codex-app-server', builtIn: true },
  { id: 'agy', presetId: 'agy', displayName: 'Antigravity', enabled: true, protocol: 'acp', builtIn: true },
];

function getProtocolShortLabel(protocol: CliProviderConfig['protocol']): string {
  if (protocol === 'codex-app-server') return 'App Server';
  if (protocol === 'acp') return 'ACP';
  return 'Pi RPC';
}

export const Composer: React.FC<ComposerProps> = ({
  threadId,
  draftBrowserTarget,
  onDraftBrowserTarget,
  disabled,
  isStreaming,
  isNewChat = false,
  engine = 'pi',
  cliProviders,
  onChangeEngine,
  onOpenAgentProviders,
  projects = [],
  selectedProjectId = null,
  onSelectProject,
  onCreateProject,
  projectPickerOpenSignal = 0,
  permissionMode,
  permissionModeLocked,
  currentModel,
  availableModels,
  modelsSyncing = false,
  voiceSettings,
  onSaveVoiceSettings,
  onNotify,
  latestAssistantReply = null,
  providerDisplayNames,
  thinkingLevel,
  availableThinkingLevels,
  agentTeamEnabled = false,
  onToggleAgentTeam,
  queuedMessageMode = 'steer',
  sendMessageShortcut = 'enter',
  stats,
  telemetry,
  turnCount = 0,
  commands,
  codeReviewEnabled,
  onOpenCodeReview,
  rules = [],
  plugins = [],
  mediaModels = [],
  defaultImageModelId,
  defaultVideoModelId,
  activeProjectId = null,
  onOpenRules,
  onOpenMediaModels,
  queuedSteering,
  queuedFollowUp,
  pendingDialog,
  draftText,
  focusSignal = 0,
  attachments,
  setAttachments,
  onDraftChange,
  onSend,
  onAbort,
  onClearQueue,
  onChangePermissionMode,
  onSelectModel,
  onSelectThinking,
  onCompact,
  onRespondExtensionUI,
}) => {
  const openImageMenu = useImageContextMenu();
  const [previewImgIndex, setPreviewImgIndex] = useState<number | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [openMenu, setOpenMenu] = useState<'model' | 'context' | 'project' | 'voice' | null>(null);
  const [modelMenuView, setModelMenuView] = useState<'root' | 'providers' | 'models' | 'reasoning'>('root');

  // Voice live-streaming (Local Paraformer), chunked API STT & TTS voice conversation state
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [questionVoiceId, setQuestionVoiceId] = useState<string | null>(null);
  const [voiceConversationActive, setVoiceConversationActive] = useState(false);
  const [voiceBars, setVoiceBars] = useState<[number, number, number]>([0.35, 0.7, 0.45]);
  const [isSpeakingTts, setIsSpeakingTts] = useState(false);
  const [hasLocalParaformer, setHasLocalParaformer] = useState<boolean | null>(null);
  const voiceModel = useVoiceModelInstall();
  const voiceModelReady = hasLocalParaformer || voiceModel.installed;
  const [localParaformerLabel, setLocalParaformerLabel] = useState('本地离线 Paraformer-zh（实时流式 · 自动标点）');

  // Voice settings quick-form drafts
  const [sttEngineDraft, setSttEngineDraft] = useState<VoiceSttEngine>(
    voiceSettings?.sttEngine === 'api' ? 'api' : 'local-paraformer'
  );
  const [sttBaseUrlDraft, setSttBaseUrlDraft] = useState(voiceSettings?.sttBaseUrl ?? '');
  const [sttApiKeyDraft, setSttApiKeyDraft] = useState(voiceSettings?.sttApiKey ?? '');
  const [sttModelDraft, setSttModelDraft] = useState(voiceSettings?.sttModel ?? '');
  const [autoSpeakDraft, setAutoSpeakDraft] = useState(voiceSettings?.autoSpeakInVoiceMode !== false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const scriptProcRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const pcmAccRef = useRef<number[]>([]);
  const pcmPendingQueueRef = useRef<string[]>([]);
  const localStreamReadyRef = useRef(false);
  const meterRafRef = useRef<number | null>(null);
  const voiceBackendRef = useRef<'local-stream' | 'chunked-api' | null>(null);
  const voiceBaseDraftRef = useRef('');
  const questionVoiceRef = useRef<{ id: string; draft: string; onText: (text: string) => void; focus: () => void } | null>(null);
  const voiceCommittedRef = useRef('');
  const voiceHypothesisRef = useRef('');
  const voiceCancelledRef = useRef(false);
  const voiceSendOnStopRef = useRef(false);
  const voiceIntentRef = useRef<'dictation' | 'conversation'>('dictation');
  const voiceChunkMimeRef = useRef('audio/webm');
  const voiceHadSpeechRef = useRef(false);
  const voiceLastSpeechAtRef = useRef(0);
  const voiceSegmentStartAtRef = useRef(0);
  const voiceRecordingActiveRef = useRef(false);
  const voiceCaptureAttemptRef = useRef(0);
  const voicePendingChunksRef = useRef(0);
  const voiceTranscribeChainRef = useRef<Promise<void>>(Promise.resolve());
  const draftTextRef = useRef(draftText);
  const attachmentsRef = useRef(attachments);
  const onDraftChangeRef = useRef(onDraftChange);
  const onSendRef = useRef(onSend);
  const onNotifyRef = useRef(onNotify);
  const streamSendMode: 'steer' | 'followUp' =
    queuedMessageMode === 'queue' ? 'followUp' : 'steer';
  const sendKeyLabel = sendMessageShortcut === 'ctrl+enter' ? 'Ctrl+Enter' : 'Enter';
  const isStreamingRef = useRef(isStreaming);
  const streamSendModeRef = useRef<'steer' | 'followUp'>(streamSendMode);
  streamSendModeRef.current = streamSendMode;
  const prevStreamingRef = useRef(isStreaming);
  const lastSpokenReplyIdRef = useRef<string | null>(null);

  useEffect(() => {
    draftTextRef.current = draftText;
  }, [draftText]);
  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);
  useEffect(() => {
    onSendRef.current = onSend;
  }, [onSend]);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);
  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    setSttEngineDraft(voiceSettings?.sttEngine === 'api' ? 'api' : 'local-paraformer');
    setSttBaseUrlDraft(voiceSettings?.sttBaseUrl ?? '');
    setSttApiKeyDraft(voiceSettings?.sttApiKey ?? '');
    setSttModelDraft(voiceSettings?.sttModel ?? '');
    setAutoSpeakDraft(voiceSettings?.autoSpeakInVoiceMode !== false);
  }, [
    voiceSettings?.sttEngine,
    voiceSettings?.sttBaseUrl,
    voiceSettings?.sttApiKey,
    voiceSettings?.sttModel,
    voiceSettings?.autoSpeakInVoiceMode,
  ]);

  useEffect(() => {
    if (openMenu !== 'voice') return;
    window.piDesktop
      ?.getVoiceCapabilities?.()
      .then((caps) => {
        if (caps) {
          setHasLocalParaformer(Boolean(caps.hasLocalParaformer));
          if (caps.localParaformerLabel) {
            setLocalParaformerLabel(caps.localParaformerLabel);
          }
        }
      })
      .catch(() => {});
  }, [openMenu]);

  const joinVoiceSegments = (a: string, b: string): string => {
    const left = a.trim();
    const right = b.trim();
    if (!left) return right;
    if (!right) return left;
    const needsSpace = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right);
    return needsSpace ? `${left} ${right}` : `${left}${right}`;
  };

  const syncLiveVoiceDraft = () => {
    const committedMerged = joinVoiceSegments(voiceBaseDraftRef.current, voiceCommittedRef.current);
    const full = joinVoiceSegments(committedMerged, voiceHypothesisRef.current);
    writeVoiceDraft(full);
  };

  const writeVoiceDraft = (text: string) => {
    (questionVoiceRef.current?.onText ?? onDraftChangeRef.current)(text);
  };

  const stopTtsPlayback = () => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    setIsSpeakingTts(false);
  };

  const speakAssistantReply = (rawText: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const cleaned = rawText
      .replace(/```[\s\S]*?```/g, '，代码片段已省略，')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[#>*_~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 900);
    if (!cleaned) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cleaned);
      const voices = window.speechSynthesis.getVoices();
      const zhVoice =
        voices.find((v) => /zh[-_]?cn/i.test(v.lang) && /xiaoxiao|yunxi|natural|huihui/i.test(v.name)) ||
        voices.find((v) => /zh[-_]?cn/i.test(v.lang)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('zh'));
      if (zhVoice) utter.voice = zhVoice;
      utter.lang = zhVoice?.lang || 'zh-CN';
      utter.rate = voiceSettings?.ttsRate ?? 1.05;
      utter.onstart = () => setIsSpeakingTts(true);
      utter.onend = () => setIsSpeakingTts(false);
      utter.onerror = () => setIsSpeakingTts(false);
      window.speechSynthesis.speak(utter);
    } catch {
      setIsSpeakingTts(false);
    }
  };

  // Auto-speak AI replies when Voice Conversation Mode is active
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = isStreaming;
    if (
      wasStreaming &&
      !isStreaming &&
      voiceConversationActive &&
      autoSpeakDraft &&
      latestAssistantReply?.id &&
      latestAssistantReply.id !== lastSpokenReplyIdRef.current
    ) {
      lastSpokenReplyIdRef.current = latestAssistantReply.id;
      speakAssistantReply(latestAssistantReply.text);
    }
  }, [isStreaming, voiceConversationActive, autoSpeakDraft, latestAssistantReply]);

  const encodeInt16SamplesBase64 = (int16Arr: Int16Array): string => {
    const bytes = new Uint8Array(int16Arr.buffer, int16Arr.byteOffset, int16Arr.byteLength);
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  };

  const flushLocalPcmAccumulator = () => {
    const acc = pcmAccRef.current;
    if (acc.length === 0) return;
    const int16 = new Int16Array(acc.length);
    for (let i = 0; i < acc.length; i++) int16[i] = acc[i];
    pcmAccRef.current = [];
    const b64 = encodeInt16SamplesBase64(int16);
    if (localStreamReadyRef.current) {
      window.piDesktop?.sendLocalVoicePcm?.(b64);
    } else if (pcmPendingQueueRef.current.length < 40) {
      pcmPendingQueueRef.current.push(b64);
    }
  };

  const cleanupMicHandles = () => {
    if (meterRafRef.current != null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (scriptProcRef.current) {
      try {
        scriptProcRef.current.onaudioprocess = null;
        scriptProcRef.current.disconnect();
      } catch {
        // ignore
      }
      scriptProcRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // ignore
      }
      silentGainRef.current = null;
    }
    try {
      audioCtxRef.current?.close?.();
    } catch {
      // ignore
    }
    audioCtxRef.current = null;
    if (mediaStreamRef.current) {
      for (const t of mediaStreamRef.current.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    pcmAccRef.current = [];
    pcmPendingQueueRef.current = [];
    setVoiceBars([0.35, 0.7, 0.45]);
  };

  const sendCurrentDraftNow = (textOverride?: string) => {
    const textToSend = (textOverride ?? draftTextRef.current).trim();
    const curAtts = attachmentsRef.current;
    if (!textToSend && curAtts.length === 0) return;
    const res = onSendRef.current(
      textToSend,
      curAtts,
      isStreamingRef.current ? streamSendModeRef.current : undefined
    );
    if (res !== false) {
      onDraftChangeRef.current('');
      setAttachments([]);
    }
  };

  // Subscribe ONCE to real-time local Paraformer streaming events (word-by-word live hypotheses + punctuated finals!)
  useEffect(() => {
    const off = window.piDesktop?.onVoiceStreamEvent?.((ev) => {
      if (voiceBackendRef.current !== 'local-stream') return;

      if (ev.type === 'ready') {
        return;
      }

      if (ev.type === 'hypothesis') {
        if (!voiceCancelledRef.current) {
          voiceHypothesisRef.current = ev.text || '';
          syncLiveVoiceDraft();
        }
        return;
      }

      if (ev.type === 'final' && ev.text) {
        if (!voiceCancelledRef.current) {
          voiceCommittedRef.current = joinVoiceSegments(voiceCommittedRef.current, ev.text);
          voiceHypothesisRef.current = '';
          syncLiveVoiceDraft();
        }
        return;
      }

      if (ev.type === 'error') {
        voiceRecordingActiveRef.current = false;
        localStreamReadyRef.current = false;
        voiceBackendRef.current = null;
        cleanupMicHandles();
        setVoiceStatus('idle');
        onNotifyRef.current?.(ev.message || '本地实时语音识别出错');
        return;
      }

      if (ev.type === 'ended') {
        const shouldSend =
          !voiceCancelledRef.current &&
          (voiceSendOnStopRef.current || voiceIntentRef.current === 'conversation');
        const finalMerged = joinVoiceSegments(
          joinVoiceSegments(voiceBaseDraftRef.current, voiceCommittedRef.current),
          voiceHypothesisRef.current
        );
        voiceRecordingActiveRef.current = false;
        localStreamReadyRef.current = false;
        voiceBackendRef.current = null;
        voiceHypothesisRef.current = '';
        cleanupMicHandles();
        setVoiceStatus('idle');
        if (voiceCancelledRef.current) {
          writeVoiceDraft(voiceBaseDraftRef.current);
        } else if (finalMerged) {
          writeVoiceDraft(finalMerged);
          if (shouldSend) {
            sendCurrentDraftNow(finalMerged);
          }
        }
      }
    });

    return () => {
      off?.();
    };
  }, []);

  useEffect(() => {
    return () => {
      voiceRecordingActiveRef.current = false;
      voiceCaptureAttemptRef.current += 1;
      localStreamReadyRef.current = false;
      void window.piDesktop?.stopLocalVoiceStream?.().catch(() => {});
      cleanupMicHandles();
      stopTtsPlayback();
    };
  }, []);

  // Encode any recorded WebM/Opus Blob into standard 16kHz Mono PCM WAV (universally accepted by Gemini / Qwen-Omni / GPT-4o-Audio / Whisper!)
  const encodeBlobToWav16kBase64 = async (blob: Blob): Promise<{ base64: string; mimeType: string }> => {
    try {
      const arrayBuf = await blob.arrayBuffer();
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const decodeCtx = new AudioCtx();
      let decoded: AudioBuffer;
      try {
        decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
      } finally {
        void decodeCtx.close().catch(() => {});
      }

      const targetRate = 16000;
      const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
      const offline = new OfflineAudioContext(1, length, targetRate);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      const samples = rendered.getChannelData(0);

      const wavBuf = new ArrayBuffer(44 + samples.length * 2);
      const view = new DataView(wavBuf);
      const writeStr = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + samples.length * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // mono
      view.setUint32(24, targetRate, true);
      view.setUint32(28, targetRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, samples.length * 2, true);

      let offset = 44;
      for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }

      const bytes = new Uint8Array(wavBuf);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return { base64: btoa(binary), mimeType: 'audio/wav' };
    } catch {
      // Fallback: send original recorded blob
      const rawBase64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const s = String(reader.result || '');
          resolve(s.includes(',') ? s.split(',')[1] : s);
        };
        reader.onerror = () => reject(new Error('读取录音数据失败'));
        reader.readAsDataURL(blob);
      });
      return { base64: rawBase64, mimeType: blob.type || 'audio/webm' };
    }
  };

  const transcribeChunkAndAppend = (
    chunks: Blob[],
    mime: string,
    isFinalFlush: boolean
  ) => {
    const runTask = async () => {
      if (chunks.length === 0) {
        if (isFinalFlush && voicePendingChunksRef.current === 0) {
          setVoiceStatus('idle');
          if (
            !voiceCancelledRef.current &&
            (voiceSendOnStopRef.current || voiceIntentRef.current === 'conversation')
          ) {
            const finalText = joinVoiceSegments(voiceBaseDraftRef.current, voiceCommittedRef.current);
            if (finalText) sendCurrentDraftNow(finalText);
          }
        }
        return;
      }

      try {
        const blob = new Blob(chunks, { type: mime });
        const encoded = await encodeBlobToWav16kBase64(blob);
        const res = await window.piDesktop?.transcribeAudio({
          audioBase64: encoded.base64,
          mimeType: encoded.mimeType,
        });
        if (res?.ok && res.text && !voiceCancelledRef.current) {
          voiceCommittedRef.current = joinVoiceSegments(voiceCommittedRef.current, res.text);
          syncLiveVoiceDraft();
        } else if (res && !res.ok && isFinalFlush) {
          if (res.needsSetup) setOpenMenu('voice');
          onNotifyRef.current?.(res.error || '语音转写失败，请检查语音设置');
        }
      } catch (err: any) {
        if (isFinalFlush) {
          onNotifyRef.current?.(`语音转写出错：${err?.message || String(err)}`);
        }
      } finally {
        voicePendingChunksRef.current = Math.max(0, voicePendingChunksRef.current - 1);
        if (!voiceRecordingActiveRef.current && voicePendingChunksRef.current === 0) {
          setVoiceStatus('idle');
          if (
            !voiceCancelledRef.current &&
            (voiceSendOnStopRef.current || voiceIntentRef.current === 'conversation')
          ) {
            const finalText = joinVoiceSegments(voiceBaseDraftRef.current, voiceCommittedRef.current);
            if (finalText) sendCurrentDraftNow(finalText);
          }
        }
      }
    };

    if (chunks.length > 0) {
      voicePendingChunksRef.current += 1;
    }
    voiceTranscribeChainRef.current = voiceTranscribeChainRef.current
      .then(runTask)
      .catch(() => {});
    return voiceTranscribeChainRef.current;
  };

  const spawnChunkRecorderSegment = (stream: MediaStream) => {
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
    voiceChunkMimeRef.current = mimeType || 'audio/webm';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const localChunks: Blob[] = [];
    audioChunksRef.current = localChunks;
    voiceHadSpeechRef.current = false;
    voiceSegmentStartAtRef.current = Date.now();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) localChunks.push(ev.data);
    };

    recorder.onstop = () => {
      const stillRecording = voiceRecordingActiveRef.current && !voiceCancelledRef.current;
      const recordedMime = recorder.mimeType || voiceChunkMimeRef.current;

      if (voiceCancelledRef.current) {
        cleanupMicHandles();
        setVoiceStatus('idle');
        return;
      }

      if (stillRecording && mediaStreamRef.current) {
        spawnChunkRecorderSegment(mediaStreamRef.current);
        if (localChunks.length > 0) {
          void transcribeChunkAndAppend(localChunks, recordedMime, false);
        }
      } else {
        cleanupMicHandles();
        setVoiceStatus('transcribing');
        void transcribeChunkAndAppend(localChunks, recordedMime, true);
      }
    };

    mediaRecorderRef.current = recorder;
    recorder.start(200);
  };

  const startVoiceCapture = async (
    intent: 'dictation' | 'conversation',
    questionTarget: typeof questionVoiceRef.current = null,
  ) => {
    if (disabled || voiceStatus !== 'idle' || voiceRecordingActiveRef.current || voicePendingChunksRef.current > 0) return;
    const attempt = ++voiceCaptureAttemptRef.current;
    stopTtsPlayback();
    setOpenMenu(null);
    voiceCancelledRef.current = false;
    voiceSendOnStopRef.current = false;
    voiceIntentRef.current = intent;
    if (intent === 'conversation') {
      setVoiceConversationActive(true);
    }

    questionVoiceRef.current = questionTarget;
    setQuestionVoiceId(questionTarget?.id ?? null);
    voiceBaseDraftRef.current = questionTarget?.draft ?? draftTextRef.current;
    voiceCommittedRef.current = '';
    voiceHypothesisRef.current = '';
    voiceRecordingActiveRef.current = true;

    const caps = await window.piDesktop?.getVoiceCapabilities?.().catch(() => null);
    if (attempt !== voiceCaptureAttemptRef.current) return;
    const useLocalStream =
      caps?.activeEngine === 'local-paraformer' && Boolean(caps?.hasLocalParaformer);

    if (!useLocalStream && !caps?.hasSttApi) {
      voiceRecordingActiveRef.current = false;
      setVoiceConversationActive(false);
      setOpenMenu('voice');
      if (caps?.activeEngine === 'local-paraformer' && !caps.hasLocalParaformer) {
        if (await voiceModel.install()) onNotifyRef.current?.('离线模型已就绪，再点一次麦克风即可使用。');
      } else {
        onNotifyRef.current?.('请先配置语音转写 API，或安装本地离线模型。');
      }
      return;
    }

    // Path 1: Local Offline Paraformer-zh + Silero VAD true real-time PCM streaming!
    if (useLocalStream) {
      try {
        localStreamReadyRef.current = false;
        pcmAccRef.current = [];
        pcmPendingQueueRef.current = [];
        voiceBackendRef.current = 'local-stream';

        // Start local Paraformer worker in parallel with opening microphone so cold-load overlaps smoothly
        const streamStartPromise = window.piDesktop?.startLocalVoiceStream?.();

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        if (attempt !== voiceCaptureAttemptRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        mediaStreamRef.current = stream;

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);

        // Live spectrum visualizer for the red waveform button
        try {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!voiceRecordingActiveRef.current) return;
            analyser.getByteFrequencyData(data);
            const b1 = Math.max(0.24, Math.min(1, (data[2] ?? 0) / 145));
            const b2 = Math.max(0.32, Math.min(1, (data[5] ?? 0) / 135));
            const b3 = Math.max(0.24, Math.min(1, (data[9] ?? 0) / 145));
            setVoiceBars([b1, b2, b3]);
            meterRafRef.current = requestAnimationFrame(tick);
          };
          meterRafRef.current = requestAnimationFrame(tick);
        } catch {
          // ignore visualizer errors
        }

        // Capture live audio frames, downsample to 16kHz Int16 PCM, and stream to Paraformer every ~200ms
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        const inputRate = ctx.sampleRate || 48000;
        const targetRate = 16000;
        const ratio = inputRate / targetRate;
        let sampleCursor = 0;

        processor.onaudioprocess = (ev) => {
          if (!voiceRecordingActiveRef.current || voiceBackendRef.current !== 'local-stream') return;
          const input = ev.inputBuffer.getChannelData(0);
          if (!input || input.length === 0) return;

          const acc = pcmAccRef.current;
          while (sampleCursor < input.length) {
            const idx = Math.floor(sampleCursor);
            const frac = sampleCursor - idx;
            const s0 = input[idx] ?? 0;
            const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
            const val = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
            acc.push(val < 0 ? Math.round(val * 0x8000) : Math.round(val * 0x7fff));
            sampleCursor += ratio;
          }
          sampleCursor -= input.length;

          // Push ~200ms (3200 samples @ 16kHz) chunks continuously for ultra-low-latency streaming
          if (acc.length >= 3200) {
            flushLocalPcmAccumulator();
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
        scriptProcRef.current = processor;
        silentGainRef.current = silentGain;

        setVoiceStatus('recording');
        if (questionTarget) questionTarget.focus();
        else textareaRef.current?.focus();

        const started = await streamStartPromise;
        if (attempt !== voiceCaptureAttemptRef.current) return;
        if (!started?.ok) {
          voiceRecordingActiveRef.current = false;
          localStreamReadyRef.current = false;
          voiceBackendRef.current = null;
          cleanupMicHandles();
          setVoiceStatus('idle');
          onNotifyRef.current?.(started?.error || '启动本地离线语音识别失败');
          return;
        }

        if (!voiceRecordingActiveRef.current) {
          void window.piDesktop?.stopLocalVoiceStream?.().catch(() => {});
          return;
        }

        localStreamReadyRef.current = true;
        // Flush any PCM audio spoken during cold model warmup so zero syllables are dropped
        const queued = pcmPendingQueueRef.current.splice(0);
        for (const b64 of queued) {
          window.piDesktop?.sendLocalVoicePcm?.(b64);
        }
        flushLocalPcmAccumulator();
      } catch (err: any) {
        if (attempt !== voiceCaptureAttemptRef.current) return;
        voiceRecordingActiveRef.current = false;
        localStreamReadyRef.current = false;
        voiceBackendRef.current = null;
        cleanupMicHandles();
        setVoiceStatus('idle');
        void window.piDesktop?.stopLocalVoiceStream?.().catch(() => {});
        onNotifyRef.current?.(`无法访问麦克风：${err?.message || '请检查系统麦克风权限'}`);
      }
      return;
    }

    // Path 2: Custom Whisper / SenseVoice API with real-time VAD chunking
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== voiceCaptureAttemptRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      mediaStreamRef.current = stream;

      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!voiceRecordingActiveRef.current) return;
            analyser.getByteFrequencyData(data);
            const b1 = Math.max(0.24, Math.min(1, (data[2] ?? 0) / 145));
            const b2 = Math.max(0.32, Math.min(1, (data[5] ?? 0) / 135));
            const b3 = Math.max(0.24, Math.min(1, (data[9] ?? 0) / 145));
            setVoiceBars([b1, b2, b3]);

            const avg = (b1 + b2 + b3) / 3;
            const now = Date.now();
            if (avg > 0.34) {
              voiceHadSpeechRef.current = true;
              voiceLastSpeechAtRef.current = now;
            }
            const elapsed = now - voiceSegmentStartAtRef.current;
            const silenceMs = now - voiceLastSpeechAtRef.current;
            const rec = mediaRecorderRef.current;
            if (
              rec &&
              rec.state === 'recording' &&
              voiceHadSpeechRef.current &&
              ((silenceMs > 750 && elapsed > 1200) || elapsed > 5500)
            ) {
              try {
                rec.stop();
              } catch {
                // ignore
              }
            }
            meterRafRef.current = requestAnimationFrame(tick);
          };
          meterRafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // ignore visualizer errors
      }

      voiceBackendRef.current = 'chunked-api';
      spawnChunkRecorderSegment(stream);
      setVoiceStatus('recording');
      if (questionTarget) questionTarget.focus();
      else textareaRef.current?.focus();
    } catch (err: any) {
      if (attempt !== voiceCaptureAttemptRef.current) return;
      voiceRecordingActiveRef.current = false;
      voiceBackendRef.current = null;
      cleanupMicHandles();
      setVoiceStatus('idle');
      onNotifyRef.current?.(`无法访问麦克风：${err?.message || '请检查系统麦克风权限'}`);
    }
  };

  const stopVoiceCapture = (cancel = false, sendAfter = false) => {
    if (cancel) voiceCaptureAttemptRef.current += 1;
    voiceCancelledRef.current = cancel;
    voiceSendOnStopRef.current = sendAfter;
    voiceRecordingActiveRef.current = false;

    if (voiceBackendRef.current === 'local-stream') {
      if (!cancel && localStreamReadyRef.current) {
        flushLocalPcmAccumulator();
      }
      cleanupMicHandles();
      localStreamReadyRef.current = false;
      if (cancel) {
        voiceBackendRef.current = null;
        writeVoiceDraft(voiceBaseDraftRef.current);
        setVoiceStatus('idle');
        void window.piDesktop?.stopLocalVoiceStream?.().catch(() => {});
      } else {
        setVoiceStatus('transcribing');
        void window.piDesktop?.stopLocalVoiceStream?.().catch(() => {
          voiceBackendRef.current = null;
          setVoiceStatus('idle');
        });
      }
      return;
    }

    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupMicHandles();
        setVoiceStatus('idle');
      }
    } else {
      cleanupMicHandles();
      setVoiceStatus('idle');
    }
  };

  useEffect(() => {
    if (voiceStatus === 'idle' && !voiceRecordingActiveRef.current && questionVoiceRef.current) {
      questionVoiceRef.current = null;
      setQuestionVoiceId(null);
    }
  }, [voiceStatus]);

  useEffect(() => {
    if (questionVoiceRef.current && questionVoiceRef.current.id !== pendingDialog?.id) stopVoiceCapture(true);
  }, [pendingDialog?.id]);
  const enabledProviders = useMemo(() => {
    const source = cliProviders && cliProviders.length > 0 ? cliProviders : FALLBACK_PROVIDERS;
    const enabled = source.filter((p) => p.enabled);
    return enabled.length > 0 ? enabled : source;
  }, [cliProviders]);
  const activeProvider = useMemo(() => {
    const source = cliProviders && cliProviders.length > 0 ? cliProviders : FALLBACK_PROVIDERS;
    return source.find((p) => p.id === engine) ?? enabledProviders[0] ?? FALLBACK_PROVIDERS[0];
  }, [cliProviders, engine, enabledProviders]);
  const [modelSearch, setModelSearch] = useState('');
  const [liveNow, setLiveNow] = useState(() => Date.now());
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (!isStreaming) return;
    setLiveNow(Date.now());
    const id = window.setInterval(() => setLiveNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [isStreaming]);

  useEffect(() => {
    if (projectPickerOpenSignal > 0 && isNewChat) {
      setOpenMenu('project');
    }
  }, [projectPickerOpenSignal, isNewChat]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = '44px';
    el.style.height = `${Math.min(200, Math.max(44, el.scrollHeight))}px`;
  }, [draftText]);

  useEffect(() => {
    if (!focusSignal) return;
    const el = textareaRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }, [focusSignal]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        !target.closest(
          '.clean-model-menu-popover, .clean-sub-popover, .composer-model-trigger, .popover-card, [data-composer-menu-anchor]'
        )
      ) {
        setOpenMenu(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

  // Slash command completion
  const slashSuggestions = useMemo(() => {
    if (!draftText.startsWith('/') || draftText.includes('\n')) return [];
    const query = draftText.slice(1).toLowerCase();
    if (query.includes(' ')) return [];
    const builtIn: PiSlashCommand[] = [
      { name: 'compact', description: '压缩当前对话上下文，释放 Token 空间', source: 'prompt' },
    ];
    if (codeReviewEnabled) builtIn.unshift({ name: 'review', description: '选择 Git 变更范围并发起 AI 代码审查', source: 'prompt' });
    const all = [...builtIn, ...commands.filter((command) => command.name !== 'review')];
    return all.filter((c) => c.name.toLowerCase().includes(query)).slice(0, 8);
  }, [draftText, commands, codeReviewEnabled]);

  // Antigravity-style `@` Mention Popup (Media @image/@video, Rules & Installed Plugins)
  const [atDismissedFor, setAtDismissedFor] = useState<string | null>(null);
  const [atActiveIndex, setAtActiveIndex] = useState(0);

  const imageModels = useMemo(
    () => mediaModels.filter((m) => m.kind === 'image'),
    [mediaModels]
  );
  const videoModels = useMemo(
    () => mediaModels.filter((m) => m.kind === 'video'),
    [mediaModels]
  );

  // Detect active `@image` / `@video` directive in draft text so user can freely switch models inline
  const activeMediaDirective = useMemo(() => {
    const match = draftText.match(/(?:^|\s)@(image|video)(?::([^\s]+))?(?=\s|$)/i);
    if (!match) return null;
    const kind = match[1].toLowerCase() as MediaModelKind;
    const tokenModel = (match[2] ?? '').trim();
    return { kind, tokenModel };
  }, [draftText]);

  const [selectedImageModelId, setSelectedImageModelId] = useState<string>('');
  const [selectedVideoModelId, setSelectedVideoModelId] = useState<string>('');
  const [mediaAspectRatio, setMediaAspectRatio] = useState<string>('');
  const [mediaDuration, setMediaDuration] = useState<number>(5);

  const activeMediaKind = activeMediaDirective?.kind ?? null;
  const activeMediaList = activeMediaKind === 'video' ? videoModels : imageModels;

  useEffect(() => {
    if (!activeMediaDirective) return;
    const list = activeMediaDirective.kind === 'video' ? videoModels : imageModels;
    const defaultId =
      activeMediaDirective.kind === 'video' ? defaultVideoModelId : defaultImageModelId;
    const slugMatch = activeMediaDirective.tokenModel
      ? list.find((m) => {
          const t = activeMediaDirective.tokenModel.toLowerCase();
          return (
            m.id.toLowerCase() === t ||
            m.modelId.toLowerCase() === t ||
            m.name.toLowerCase().replace(/\s+/g, '-') === t ||
            m.name.toLowerCase() === t
          );
        })
      : undefined;

    if (activeMediaDirective.kind === 'video') {
      const nextId =
        slugMatch?.id ||
        (list.some((m) => m.id === selectedVideoModelId) ? selectedVideoModelId : '') ||
        (defaultId && list.some((m) => m.id === defaultId) ? defaultId : '') ||
        list[0]?.id ||
        '';
      if (nextId !== selectedVideoModelId) setSelectedVideoModelId(nextId);
      const chosen = list.find((m) => m.id === nextId);
      if (chosen?.defaultDuration) setMediaDuration(chosen.defaultDuration);
    } else {
      const nextId =
        slugMatch?.id ||
        (list.some((m) => m.id === selectedImageModelId) ? selectedImageModelId : '') ||
        (defaultId && list.some((m) => m.id === defaultId) ? defaultId : '') ||
        list[0]?.id ||
        '';
      if (nextId !== selectedImageModelId) setSelectedImageModelId(nextId);
    }
  }, [
    activeMediaDirective?.kind,
    activeMediaDirective?.tokenModel,
    imageModels,
    videoModels,
    defaultImageModelId,
    defaultVideoModelId,
  ]);

  const activeSelectedMediaId =
    activeMediaKind === 'video' ? selectedVideoModelId : selectedImageModelId;

  const atMatch = useMemo(() => {
    if (slashSuggestions.length > 0) return null;
    const match = draftText.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) return null;
    const query = (match[1] ?? '').toLowerCase();
    const tokenStart = draftText.length - query.length - 1;
    return { query, tokenStart, rawText: draftText };
  }, [draftText, slashSuggestions.length]);

  type AtMentionItem =
    | {
        kind: 'media';
        mediaKind: MediaModelKind;
        modelConfigId?: string;
        id: string;
        title: string;
        subtitle: string;
        badge?: string;
        insert: string;
      }
    | { kind: 'browse-rules'; id: string; title: string; subtitle: string }
    | { kind: 'rule'; id: string; title: string; subtitle: string; badge: string; insert: string }
    | {
        kind: 'plugin';
        id: string;
        pluginId: string;
        title: string;
        subtitle: string;
        insert: string;
      };

  const atMentionItems = useMemo<AtMentionItem[]>(() => {
    if (!atMatch || atDismissedFor === atMatch.rawText) return [];
    const q = atMatch.query;
    const list: AtMentionItem[] = [];

    const defaultImgModel =
      imageModels.find((m) => m.id === defaultImageModelId) ?? imageModels[0];
    const defaultVidModel =
      videoModels.find((m) => m.id === defaultVideoModelId) ?? videoModels[0];

    // 1. @image & configured image models
    if (!q || 'image img 图片 生图 画图 图像'.includes(q) || q.startsWith('im') || q.startsWith('image')) {
      list.push({
        kind: 'media',
        mediaKind: 'image',
        modelConfigId: defaultImgModel?.id,
        id: '__media_image_default__',
        title: '@image',
        badge: defaultImgModel ? defaultImgModel.name : '未配置',
        subtitle: defaultImgModel
          ? `使用生图模型生成或编辑图片（可自由切换，当前默认 ${defaultImgModel.modelId}）`
          : '前往设置添加生图模型（支持 MiniMax-H3-Image、GPT Image 等）',
        insert: '@image ',
      });
    }
    for (const m of imageModels) {
      const slug = m.name.replace(/\s+/g, '-');
      const hay = `image:${m.name} image:${m.modelId} ${m.name} ${m.modelId} 生图 图片`.toLowerCase();
      if (q && (hay.includes(q) || q.startsWith('image:'))) {
        if (!q.startsWith('image:') || hay.includes(q.slice('image:'.length))) {
          list.push({
            kind: 'media',
            mediaKind: 'image',
            modelConfigId: m.id,
            id: `media_img:${m.id}`,
            title: `@image:${slug}`,
            badge: '生图',
            subtitle: `${m.modelId} · ${m.baseUrl}`,
            insert: `@image:${slug} `,
          });
        }
      }
    }

    // 2. @video & configured video models
    if (!q || 'video vid 视频 生视频 动画'.includes(q) || q.startsWith('vi') || q.startsWith('video')) {
      list.push({
        kind: 'media',
        mediaKind: 'video',
        modelConfigId: defaultVidModel?.id,
        id: '__media_video_default__',
        title: '@video',
        badge: defaultVidModel ? defaultVidModel.name : '未配置',
        subtitle: defaultVidModel
          ? `使用生视频模型生成视频（可自由切换，当前默认 ${defaultVidModel.modelId}）`
          : '前往设置添加生视频模型（支持 MiniMax-H3、Hailuo、Sora 等）',
        insert: '@video ',
      });
    }
    for (const m of videoModels) {
      const slug = m.name.replace(/\s+/g, '-');
      const hay = `video:${m.name} video:${m.modelId} ${m.name} ${m.modelId} 生视频 视频`.toLowerCase();
      if (q && (hay.includes(q) || q.startsWith('video:'))) {
        if (!q.startsWith('video:') || hay.includes(q.slice('video:'.length))) {
          list.push({
            kind: 'media',
            mediaKind: 'video',
            modelConfigId: m.id,
            id: `media_vid:${m.id}`,
            title: `@video:${slug}`,
            badge: '生视频',
            subtitle: `${m.modelId} · ${m.baseUrl}`,
            insert: `@video:${slug} `,
          });
        }
      }
    }

    const visibleRules = rules.filter(
      (r) => r.scope === 'global' || !activeProjectId || r.projectId === activeProjectId
    );

    if (!q || 'rules 规则 browse'.includes(q) || q.startsWith('rule')) {
      list.push({
        kind: 'browse-rules',
        id: '__browse_rules__',
        title: 'Rules（规则）',
        subtitle:
          visibleRules.length > 0
            ? `管理或新建全局与项目规则（当前 ${visibleRules.length} 条）`
            : '新建常驻行为规范、回复风格与项目约束',
      });
    }

    for (const r of visibleRules) {
      const hay = `${r.name} ${r.description} rule 规则`.toLowerCase();
      if (!q || hay.includes(q)) {
        const slug = r.name.replace(/\s+/g, '-');
        list.push({
          kind: 'rule',
          id: `rule:${r.id}`,
          title: r.name,
          subtitle: r.description || r.content.replace(/\s+/g, ' ').slice(0, 64),
          badge: r.scope === 'global' ? '全局' : '项目',
          insert: `@rule:${slug} `,
        });
      }
    }

    const enabledPlugins = plugins.filter((p) => p.enabled);
    for (const p of enabledPlugins) {
      const hay = `${p.name} ${p.id} ${p.description} plugin 插件`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          kind: 'plugin',
          id: `plugin:${p.id}`,
          pluginId: p.id,
          title: p.name,
          subtitle: p.description,
          insert: `@plugin:${p.id} `,
        });
      }
    }

    return list.slice(0, 12);
  }, [
    atMatch,
    atDismissedFor,
    imageModels,
    videoModels,
    defaultImageModelId,
    defaultVideoModelId,
    rules,
    plugins,
    activeProjectId,
  ]);

  useEffect(() => {
    setAtActiveIndex(0);
    if (!atMatch && atDismissedFor !== null) {
      setAtDismissedFor(null);
    }
  }, [atMatch?.query, Boolean(atMatch)]);

  const applyAtMention = (item: AtMentionItem) => {
    if (!atMatch) return;
    const prefix = draftText.slice(0, atMatch.tokenStart);
    if (item.kind === 'browse-rules') {
      onDraftChange(prefix);
      onOpenRules?.();
      return;
    }
    if (item.kind === 'media') {
      if (item.modelConfigId) {
        if (item.mediaKind === 'video') setSelectedVideoModelId(item.modelConfigId);
        else setSelectedImageModelId(item.modelConfigId);
      }
    }
    onDraftChange(`${prefix}${item.insert}`);
    textareaRef.current?.focus();
  };

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.name ?? '').toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
    );
  }, [availableModels, modelSearch]);

  const handlePickFiles = async () => {
    const picked = await window.piDesktop?.pickAttachmentFiles();
    if (picked && picked.length > 0) {
      setAttachments((prev) => [...prev, ...picked]);
    }
  };

  const ingestDroppedFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const extMimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    };

    for (const file of files) {
      const lower = (file.name || '').toLowerCase();
      const dotIdx = lower.lastIndexOf('.');
      const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
      const resolvedMime = file.type?.startsWith('image/')
        ? file.type
        : extMimeMap[ext] || '';
      const localPath = window.piDesktop?.getPathForFile(file) || '';

      if (resolvedMime) {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          const base64 = result.includes(',') ? result.split(',')[1] : result;
          if (!base64) return;
          setAttachments((prev) => [
            ...prev,
            {
              name: file.name || `image-${Date.now()}.png`,
              path: localPath,
              kind: 'image',
              mimeType: resolvedMime,
              base64,
            },
          ]);
        };
        reader.readAsDataURL(file);
      } else if (localPath) {
        setAttachments((prev) => [
          ...prev,
          {
            name: file.name || localPath.split(/[\\/]/).pop() || 'file',
            path: localPath,
            kind: 'file',
          },
        ]);
      }
    }
    textareaRef.current?.focus();
  };

  useEffect(() => {
    const hasFiles = (e: DragEvent) => {
      const types = e.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes('Files'));
    };

    const isInsideSidebar = (e: DragEvent) => {
      const el = e.target as HTMLElement | null;
      return Boolean(el?.closest?.('.sidebar'));
    };

    const onDragEnter = (e: DragEvent) => {
      if (disabled || !hasFiles(e) || isInsideSidebar(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e) || isInsideSidebar(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      }
      if (!disabled) setIsDragOver(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (isInsideSidebar(e)) {
        dragDepthRef.current = 0;
        setIsDragOver(false);
        return;
      }
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragOver(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e) || isInsideSidebar(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      if (disabled) return;
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        ingestDroppedFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [disabled]);

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      ingestDroppedFiles(pastedFiles);
    }
  };

  const submit = () => {
    if (voiceStatus === 'recording') {
      stopVoiceCapture(false, !questionVoiceRef.current);
      return;
    }
    const trimmed = draftText.trim();
    if (!trimmed && attachments.length === 0) return;
    if (trimmed === '/compact') {
      onDraftChange('');
      onCompact();
      return;
    }
    const review = /^\/review(?:\s+([\s\S]*))?$/i.exec(trimmed);
    if (review) {
      onDraftChange('');
      onOpenCodeReview(review[1] ?? '');
      return;
    }
    const mediaOverride: MediaSendOverride | undefined = activeMediaDirective
      ? {
          kind: activeMediaDirective.kind,
          modelConfigId: activeSelectedMediaId || undefined,
          aspectRatio: mediaAspectRatio || undefined,
          duration: activeMediaDirective.kind === 'video' ? mediaDuration : undefined,
        }
      : undefined;
    const res = onSend(
      trimmed,
      attachments,
      isStreaming ? streamSendMode : undefined,
      mediaOverride
    );
    if (res === false) return;
    onDraftChange('');
    setAttachments([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (atMentionItems.length > 0 && !e.nativeEvent.isComposing) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAtActiveIndex((idx) => (idx + 1) % atMentionItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAtActiveIndex((idx) => (idx - 1 + atMentionItems.length) % atMentionItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = atMentionItems[atActiveIndex] ?? atMentionItems[0];
        if (chosen) applyAtMention(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (atMatch) setAtDismissedFor(atMatch.rawText);
        return;
      }
    }
    const isSendTrigger =
      sendMessageShortcut === 'ctrl+enter'
        ? e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing
        : e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing;

    if (isSendTrigger) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Tab' && slashSuggestions.length > 0) {
      e.preventDefault();
      onDraftChange(`/${slashSuggestions[0].name} `);
    } else if (e.key === 'Escape' && isStreaming) {
      e.preventDefault();
      onAbort();
    }
  };

  const ctxPct = Math.min(100, Math.max(0, stats?.contextUsage?.percent ?? 0));
  const ringR = 7;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC - (ctxPct / 100) * ringC;

  const modelShortName = currentModel
    ? currentModel.name || currentModel.id
    : activeProvider.protocol === 'pi-rpc'
      ? '默认模型'
      : activeProvider.displayName;
  const thinkingShort = THINKING_LABELS[thinkingLevel] ?? thinkingLevel;
  const hasQueued = queuedSteering.length > 0 || queuedFollowUp.length > 0;

  const thinkingOptions = useMemo(() => {
    return availableThinkingLevels.length > 0
      ? availableThinkingLevels
      : ['off', 'low', 'medium', 'high'];
  }, [availableThinkingLevels]);

  const groupedFilteredModels = useMemo(() => {
    const groups = new Map<string, PiModel[]>();
    for (const m of filteredModels) {
      const key = m.provider || 'other';
      const list = groups.get(key) ?? [];
      list.push(m);
      groups.set(key, list);
    }
    return Array.from(groups.entries());
  }, [filteredModels]);

  return (
    <div className="composer-container">
      <div className="composer-inner" ref={containerRef}>
        {pendingDialog && (
          <ExtensionUIDialog
            key={pendingDialog.id}
            request={pendingDialog}
            onRespond={onRespondExtensionUI}
            questionVoice={pendingDialog.method === 'question' ? {
              status: questionVoiceId === pendingDialog.id
                ? (voiceStatus === 'idle' ? 'starting' : voiceStatus)
                : 'idle',
              disabled: disabled || (questionVoiceId !== pendingDialog.id && (voiceStatus !== 'idle' || questionVoiceId !== null)),
              toggle: (draft, onText, focus) => {
                if (questionVoiceRef.current?.id === pendingDialog.id) {
                  if (voiceStatus === 'recording') stopVoiceCapture();
                  return;
                }
                const target = { id: pendingDialog.id, draft, onText, focus };
                void startVoiceCapture('dictation', target).finally(() => {
                  if (questionVoiceRef.current === target && !voiceRecordingActiveRef.current && !voiceBackendRef.current) {
                    questionVoiceRef.current = null;
                    setQuestionVoiceId(null);
                  }
                });
              },
            } : undefined}
          />
        )}

        {/* Minimal Voice Status Bar (only shown while transcribing final chunk, speaking TTS, or in Voice Mode) */}
        {(voiceStatus === 'transcribing' || isSpeakingTts || (voiceConversationActive && voiceStatus === 'idle')) && (
          <div className="composer-voice-bar">
            <div className="composer-voice-bar-left">
              {voiceStatus === 'transcribing' ? (
                <>
                  <Loader2 size={13.5} className="spin" color="#2563eb" />
                  <span className="composer-voice-label">正在完成语音转写…</span>
                </>
              ) : isSpeakingTts ? (
                <>
                  <Volume2 size={14} color="#2563eb" />
                  <span className="composer-voice-label">正在语音播报回复…</span>
                </>
              ) : (
                <>
                  <Volume2 size={13.5} color="#2563eb" />
                  <span className="composer-voice-label">
                    语音对话模式已开启（点击蓝色声波继续说话）
                  </span>
                </>
              )}
            </div>

            <div className="composer-voice-bar-actions">
              {isSpeakingTts && (
                <button
                  type="button"
                  className="composer-voice-chip"
                  onClick={stopTtsPlayback}
                >
                  <VolumeX size={12} />
                  <span>停止播报</span>
                </button>
              )}
              <button
                type="button"
                className="composer-voice-chip"
                onClick={() => setOpenMenu(openMenu === 'voice' ? null : 'voice')}
                title="语音识别与播报设置"
              >
                <Settings2 size={12} />
                <span>语音设置</span>
              </button>
              {voiceConversationActive && voiceStatus === 'idle' && (
                <button
                  type="button"
                  className="composer-voice-chip"
                  onClick={() => {
                    stopTtsPlayback();
                    setVoiceConversationActive(false);
                  }}
                >
                  退出语音模式
                </button>
              )}
            </div>
          </div>
        )}

        {hasQueued && (
          <div
            style={{
              marginBottom: 8,
              padding: '7px 12px',
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid #e5e7ec',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 12,
              color: '#475569',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
              <CornerDownRight size={13} color="#2563eb" />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                待执行队列：
                {queuedSteering.length > 0 && `引导(${queuedSteering.length}) `}
                {queuedFollowUp.length > 0 && `追问(${queuedFollowUp.length})`}
              </span>
            </div>
            <button
              className="composer-pill-btn"
              style={{ padding: '2px 7px', fontSize: 11.5 }}
              onClick={onClearQueue}
            >
              清空队列
            </button>
          </div>
        )}

        {/* Antigravity-style `@` Mention Popup (Media @image/@video, Rules & Installed Plugins) */}
        {atMentionItems.length > 0 && (
          <div className="popover-card at-mention-popover">
            {(() => {
              const mediaSectionItems = atMentionItems.filter((i) => i.kind === 'media');
              const ruleSectionItems = atMentionItems.filter(
                (i) => i.kind === 'browse-rules' || i.kind === 'rule'
              );
              const pluginSectionItems = atMentionItems.filter((i) => i.kind === 'plugin');
              return (
                <>
                  {mediaSectionItems.length > 0 && (
                    <>
                      <div className="at-mention-section-label">媒体生成 · @image &amp; @video</div>
                      {mediaSectionItems.map((item) => {
                        if (item.kind !== 'media') return null;
                        const globalIdx = atMentionItems.indexOf(item);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`at-mention-row ${globalIdx === atActiveIndex ? 'active' : ''}`}
                            onMouseEnter={() => setAtActiveIndex(globalIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyAtMention(item);
                            }}
                          >
                            <span className="at-mention-icon">
                              {item.mediaKind === 'image' ? (
                                <ImageIcon size={15} strokeWidth={1.8} color="#2563eb" />
                              ) : (
                                <VideoIcon size={15} strokeWidth={1.8} color="#7c3aed" />
                              )}
                            </span>
                            <span className="at-mention-title">{item.title}</span>
                            {item.badge && <span className="at-mention-badge">{item.badge}</span>}
                            <span className="at-mention-desc">{item.subtitle}</span>
                          </button>
                        );
                      })}
                    </>
                  )}
                  {ruleSectionItems.length > 0 && (
                    <>
                      <div className="at-mention-section-label">规则 · Rules</div>
                      {ruleSectionItems.map((item) => {
                        const globalIdx = atMentionItems.indexOf(item);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`at-mention-row ${globalIdx === atActiveIndex ? 'active' : ''}`}
                            onMouseEnter={() => setAtActiveIndex(globalIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyAtMention(item);
                            }}
                          >
                            <span className="at-mention-icon">
                              {item.kind === 'browse-rules' ? (
                                <BookMarked size={15} strokeWidth={1.8} />
                              ) : (
                                <Scale size={15} strokeWidth={1.8} color="#2563eb" />
                              )}
                            </span>
                            <span className="at-mention-title">{item.title}</span>
                            {item.kind === 'rule' && (
                              <span className="at-mention-badge">{item.badge}</span>
                            )}
                            <span className="at-mention-desc">{item.subtitle}</span>
                          </button>
                        );
                      })}
                    </>
                  )}
                  {pluginSectionItems.length > 0 && (
                    <>
                      <div className="at-mention-section-label">已安装插件 · Plugins</div>
                      {pluginSectionItems.map((item) => {
                        if (item.kind !== 'plugin') return null;
                        const globalIdx = atMentionItems.indexOf(item);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`at-mention-row ${globalIdx === atActiveIndex ? 'active' : ''}`}
                            onMouseEnter={() => setAtActiveIndex(globalIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyAtMention(item);
                            }}
                          >
                            <span className="at-mention-icon">
                              <PluginBrandIcon id={item.pluginId} size={16} />
                            </span>
                            <span className="at-mention-title">{item.title}</span>
                            <span className="at-mention-desc">{item.subtitle}</span>
                          </button>
                        );
                      })}
                    </>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Slash command autocomplete */}
        {slashSuggestions.length > 0 && (
          <div className="popover-card" style={{ left: 0, width: 340 }}>
            <div style={{ fontSize: 11, color: '#8b92a1', padding: '4px 8px' }}>
              命令与已启用 Skills（按 Tab 补全）
            </div>
            {slashSuggestions.map((cmd) => (
              <button
                key={`${cmd.source}-${cmd.name}`}
                className="menu-item"
                onClick={() => {
                  if (cmd.name === 'review') {
                    onDraftChange('');
                    onOpenCodeReview('');
                  } else {
                    onDraftChange(`/${cmd.name} `);
                    textareaRef.current?.focus();
                  }
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>/{cmd.name}</div>
                  {cmd.description && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: '#8b92a1',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: 260,
                      }}
                    >
                      {cmd.description}
                    </div>
                  )}
                </div>
                <span className="sidebar-brand-pill">{cmd.source}</span>
              </button>
            ))}
          </div>
        )}

        <div className={isNewChat ? 'composer-shell-with-header' : ''}>
          {isNewChat && (
            <div className="composer-newchat-bar">
              <span className="composer-newchat-pill active">
                <Laptop size={13} strokeWidth={1.8} />
                <span>此计算机</span>
              </span>

              <div style={{ position: 'relative' }} data-composer-menu-anchor="project">
                <button
                  type="button"
                  className={`composer-newchat-project-btn ${selectedProjectId ? 'chosen' : ''}`}
                  onClick={() => setOpenMenu(openMenu === 'project' ? null : 'project')}
                >
                  {selectedProjectId === STANDALONE_CONVERSATIONS_PROJECT_ID ? (
                    <MessageCircle size={13} strokeWidth={1.8} />
                  ) : (
                    <Folder size={13} strokeWidth={1.8} />
                  )}
                  <span>
                    {selectedProjectId === STANDALONE_CONVERSATIONS_PROJECT_ID
                      ? '独立对话'
                      : projects.find((p) => p.id === selectedProjectId)?.name || '选择项目'}
                  </span>
                </button>

                {openMenu === 'project' && (
                  <div className="popover-card" style={{ left: 0, width: 256, padding: 6 }}>
                    <div style={{ fontSize: 11.5, color: '#8b92a1', padding: '4px 8px 6px 8px' }}>
                      选择对话范围
                    </div>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        onSelectProject?.(STANDALONE_CONVERSATIONS_PROJECT_ID);
                        setOpenMenu(null);
                      }}
                      title="无需绑定本地项目文件夹，直接发起独立对话"
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <MessageCircle size={13} color="#64748b" style={{ flexShrink: 0 }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          独立对话（无项目）
                        </span>
                      </span>
                      {selectedProjectId === STANDALONE_CONVERSATIONS_PROJECT_ID && (
                        <Check size={14} color="#2563eb" style={{ flexShrink: 0 }} />
                      )}
                    </button>
                    <div className="menu-divider" />
                    <div style={{ fontSize: 11.5, color: '#8b92a1', padding: '2px 8px 5px 8px' }}>
                      工作区项目
                    </div>
                    {projects.length === 0 ? (
                      <div style={{ fontSize: 12, color: '#8b92a1', padding: '8px 10px' }}>
                        还没有已添加的项目文件夹
                      </div>
                    ) : (
                      projects.map((p) => {
                        const selected = p.id === selectedProjectId;
                        return (
                          <button
                            type="button"
                            key={p.id}
                            className="menu-item"
                            onClick={() => {
                              onSelectProject?.(p.id);
                              setOpenMenu(null);
                            }}
                            title={p.path}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <Folder size={13} color="#64748b" style={{ flexShrink: 0 }} />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {p.name}
                              </span>
                            </span>
                            {selected && <Check size={14} color="#2563eb" style={{ flexShrink: 0 }} />}
                          </button>
                        );
                      })
                    )}
                    <div className="menu-divider" />
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        onCreateProject?.();
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#2563eb', fontWeight: 500 }}>
                        <FolderPlus size={13} />
                        <span>创建新项目…</span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div
            className={`composer-card ${isNewChat ? 'with-newchat-bar' : ''} ${isDragOver ? 'drag-over' : ''}`}
          >
          {isDragOver && (
            <div className="composer-drop-hint">
              <ImageIcon size={15} />
              <span>松开鼠标即可添加图片或文件</span>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="composer-attachments">
              {(() => {
                const imageAttachments = attachments.filter((a) => a.kind === 'image' && a.base64);
                return attachments.map((att, idx) => {
                  if (att.kind === 'image' && att.base64) {
                    const imgIdx = imageAttachments.indexOf(att);
                    const image = {
                      src: `data:${att.mimeType || 'image/png'};base64,${att.base64}`,
                      mimeType: att.mimeType,
                      alt: att.name,
                      filePath: att.path || undefined,
                    };
                    return (
                      <div
                        className="attachment-thumb-card"
                        key={`${att.name}-${idx}`}
                        title={`${att.name}（点击查看大图）`}
                      >
                        <img
                          src={image.src}
                          alt={image.alt}
                          style={{ cursor: 'zoom-in' }}
                          onClick={() => setPreviewImgIndex(imgIdx)}
                          onContextMenu={(event) => openImageMenu?.(event, image)}
                          onDragStart={(event) => dragImage(event, image)}
                          draggable
                        />
                        <button
                          type="button"
                          className="attachment-thumb-remove"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAttachments((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          title="移除图片"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  }
                  return (
                    <span className="attachment-pill" key={`${att.name}-${idx}`}>
                      {att.kind === 'image' ? <ImageIcon size={12} /> : <Paperclip size={12} />}
                      <span>{att.name}</span>
                      <button
                        type="button"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          color: '#8b92a1',
                        }}
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  );
                });
              })()}
            </div>
          )}

          {/* Inline @image / @video active model & parameter switcher */}
          {activeMediaDirective && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 6,
                padding: '6px 10px',
                margin: '0 0 6px 0',
                borderRadius: 10,
                background: activeMediaDirective.kind === 'video' ? '#f5f3ff' : '#eff6ff',
                border: `1px solid ${activeMediaDirective.kind === 'video' ? '#ddd6fe' : '#bfdbfe'}`,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontWeight: 600,
                  color: activeMediaDirective.kind === 'video' ? '#6d28d9' : '#1d4ed8',
                }}
              >
                {activeMediaDirective.kind === 'video' ? (
                  <VideoIcon size={13.5} />
                ) : (
                  <ImageIcon size={13.5} />
                )}
                <span>{activeMediaDirective.kind === 'video' ? '@video 生视频' : '@image 生图'}</span>
              </span>

              {activeMediaList.length > 0 ? (
                <>
                  <select
                    value={activeSelectedMediaId}
                    onChange={(e) => {
                      if (activeMediaDirective.kind === 'video') {
                        setSelectedVideoModelId(e.target.value);
                      } else {
                        setSelectedImageModelId(e.target.value);
                      }
                    }}
                    style={{
                      height: 24,
                      padding: '0 8px',
                      borderRadius: 6,
                      border: '1px solid var(--border-card)',
                      background: 'var(--bg-elevated)',
                      fontSize: 12,
                      color: 'var(--text-primary)',
                      fontWeight: 500,
                      maxWidth: 210,
                    }}
                    title="自由切换要使用的生图/生视频模型"
                  >
                    {activeMediaList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name && m.name !== m.modelId ? `${m.name} (${m.modelId})` : m.modelId}
                      </option>
                    ))}
                  </select>

                  <select
                    value={mediaAspectRatio}
                    onChange={(e) => setMediaAspectRatio(e.target.value)}
                    style={{
                      height: 24,
                      padding: '0 6px',
                      borderRadius: 6,
                      border: '1px solid var(--border-card)',
                      background: 'var(--bg-elevated)',
                      fontSize: 11.8,
                      color: 'var(--text-primary)',
                    }}
                    title="自动画幅会按提示词中的比例或场景（如 16:9、竖版海报、头像）自动匹配"
                  >
                    {(() => {
                      const detected = activeMediaDirective
                        ? inferAspectRatioFromPrompt(draftText, activeMediaDirective.kind)
                        : undefined;
                      return (
                        <option value="">
                          {detected ? `自动画幅 (${detected})` : '自动画幅'}
                        </option>
                      );
                    })()}
                    <option value="16:9">16:9 横屏</option>
                    <option value="9:16">9:16 竖屏</option>
                    <option value="1:1">1:1 方形</option>
                    <option value="4:3">4:3</option>
                    <option value="3:4">3:4 竖版</option>
                    <option value="21:9">21:9 宽屏</option>
                  </select>

                  {activeMediaDirective.kind === 'video' && (
                    <select
                      value={mediaDuration}
                      onChange={(e) => setMediaDuration(Number(e.target.value))}
                      style={{
                        height: 24,
                        padding: '0 6px',
                        borderRadius: 6,
                        border: '1px solid var(--border-card)',
                        background: 'var(--bg-elevated)',
                        fontSize: 11.8,
                        color: 'var(--text-primary)',
                      }}
                      title="视频时长"
                    >
                      <option value={5}>5秒</option>
                      <option value={6}>6秒</option>
                      <option value={10}>10秒</option>
                    </select>
                  )}

                  {attachments.some((a) => a.kind === 'image') && (
                    <span
                      style={{
                        fontSize: 11.2,
                        color: '#0f766e',
                        background: '#ccfbf1',
                        padding: '1px 7px',
                        borderRadius: 999,
                      }}
                    >
                      参考图 ×{attachments.filter((a) => a.kind === 'image').length}
                    </span>
                  )}
                </>
              ) : (
                <span style={{ color: '#b45309' }}>
                  尚未配置{activeMediaDirective.kind === 'video' ? '生视频' : '生图'}模型
                </span>
              )}

              <button
                type="button"
                onClick={() => onOpenMediaModels?.(activeMediaDirective.kind)}
                style={{
                  marginLeft: 'auto',
                  height: 24,
                  padding: '0 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-card)',
                  background: 'var(--bg-elevated)',
                  color: 'var(--text-secondary)',
                  fontSize: 11.5,
                  cursor: 'pointer',
                }}
              >
                {activeMediaList.length > 0 ? '管理模型' : '去添加模型'}
              </button>
            </div>
          )}

          {previewImgIndex !== null && (() => {
            const imgs = attachments
              .filter((a) => a.kind === 'image' && a.base64)
              .map((a) => ({
                src: `data:${a.mimeType || 'image/png'};base64,${a.base64}`,
                mimeType: a.mimeType,
                alt: a.name,
                filePath: a.path || undefined,
              }));
            return imgs.length > 0 ? (
              <ImageLightbox
                images={imgs}
                initialIndex={previewImgIndex}
                onClose={() => setPreviewImgIndex(null)}
              />
            ) : null;
          })()}

          <textarea
            ref={textareaRef}
            className="composer-textarea"
            disabled={disabled}
            value={draftText}
            onMouseDown={() => {
              if (openMenu) setOpenMenu(null);
            }}
            onFocus={() => {
              if (openMenu) setOpenMenu(null);
            }}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              isNewChat
                ? `使用 ${activeProvider.displayName} 开始对话，随心输入…`
                : disabled
                  ? '请先在左侧选择或添加一个项目…'
                  : isStreaming
                    ? streamSendMode === 'steer'
                      ? `${activeProvider.displayName} 正在执行中：输入内容可随时插入引导，或按 Esc 中止…`
                      : `${activeProvider.displayName} 正在执行中：输入内容将排队在当前任务完成后追问…`
                    : `向 ${activeProvider.displayName} 下达任务，输入 / 调用命令，支持拖拽或粘贴图片…`
            }
          />

          <div className="composer-toolbar">
            <div className="composer-toolbar-left" style={{ position: 'relative' }}>
              {(threadId || onDraftBrowserTarget) && <BrowserTargetPicker key={threadId || 'draft'} threadId={threadId} draftTarget={draftBrowserTarget} onDraftTarget={onDraftBrowserTarget} />}
              <button
                className="icon-btn-sm"
                onClick={handlePickFiles}
                disabled={disabled}
                title="附加图片或文件"
              >
                <Plus size={16} strokeWidth={2} />
              </button>

              <ApprovalModePicker
                variant="composer"
                disabled={disabled || permissionModeLocked}
                value={permissionMode}
                onChange={onChangePermissionMode}
              />
            </div>

            <div className="composer-toolbar-right" style={{ position: 'relative' }}>
              {/* Context usage ring */}
              <button
                className="icon-btn-sm"
                data-composer-menu-anchor="context"
                disabled={disabled}
                onClick={() => setOpenMenu(openMenu === 'context' ? null : 'context')}
                title={
                  stats?.contextUsage?.percent != null
                    ? `上下文已用 ${Math.round(ctxPct)}%（点击管理/压缩）`
                    : '上下文窗口状态'
                }
              >
                <svg width="20" height="20" viewBox="0 0 20 20">
                  <circle
                    cx="10"
                    cy="10"
                    r={ringR}
                    fill="none"
                    stroke="#dce0e8"
                    strokeWidth="2"
                  />
                  <circle
                    cx="10"
                    cy="10"
                    r={ringR}
                    fill="none"
                    stroke={ctxPct > 80 ? '#dc2626' : '#5c6370'}
                    strokeWidth="2"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    strokeLinecap="round"
                    transform="rotate(-90 10 10)"
                  />
                </svg>
              </button>

              {openMenu === 'context' && (
                <div className="popover-card" style={{ right: 42, width: 245, padding: 10 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>
                    上下文与用量统计
                  </div>
                  <div style={{ fontSize: 12, color: '#5c6370', lineHeight: 1.7 }}>
                    <div>
                      上下文占用：
                      {stats?.contextUsage?.tokens != null
                        ? `${stats.contextUsage.tokens.toLocaleString()} / ${stats.contextUsage.contextWindow.toLocaleString()} (${Math.round(ctxPct)}%)`
                        : '暂无数据'}
                    </div>
                    {stats?.tokens && (
                      <div>累计 Token：{stats.tokens.total.toLocaleString()}</div>
                    )}
                    {stats?.cost != null && (
                      <div>预估费用：${stats.cost.toFixed(4)}</div>
                    )}
                    {ctxPct >= 85 && (turnCount ?? 0) <= 4 && (
                      <div style={{ fontSize: 11, color: '#b45309', marginTop: 4, lineHeight: 1.45 }}>
                        提示：高分辨率图片或工具返回图会占用大量视觉 Token，轮数过少时无法常规压缩，可点下方清理图片缓存或开启新对话。
                      </div>
                    )}
                  </div>
                  <div className="menu-divider" />
                  <button
                    className="menu-item"
                    onClick={() => {
                      setOpenMenu(null);
                      onCompact();
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Sparkles size={13} color="#2563eb" />
                      立即压缩上下文 (/compact)
                    </span>
                  </button>
                </div>
              )}

              {/* Model, CLI Provider & Reasoning Selector (Image 3) */}
              <button
                type="button"
                className={`composer-model-trigger ${openMenu === 'model' ? 'open' : ''}`}
                disabled={disabled}
                onClick={() => {
                  if (openMenu === 'model') {
                    setOpenMenu(null);
                  } else {
                    setModelMenuView('root');
                    setModelSearch('');
                    setOpenMenu('model');
                  }
                }}
                title="切换 CLI 提供方、模型与推理等级"
              >
                <span className="composer-trigger-cli-icon">
                  <CliProviderIcon presetId={activeProvider.presetId} size={13} />
                </span>
                <span className="composer-model-trigger-name">
                  {modelsSyncing && availableModels.length === 0 ? `${activeProvider.displayName} 同步中` : modelShortName}
                </span>
                {modelsSyncing && availableModels.length === 0 && (
                  <Loader2 size={11.5} className="spin" style={{ color: '#6b7280' }} />
                )}
                {thinkingLevel && !(modelsSyncing && availableModels.length === 0) && (
                  <span className="composer-model-trigger-level">{thinkingShort}</span>
                )}
                <ChevronUp
                  size={13}
                  strokeWidth={1.8}
                  className={`composer-model-trigger-chevron ${openMenu === 'model' ? 'open' : ''}`}
                />
              </button>

              {openMenu === 'model' && modelMenuView === 'root' && (
                <div className="clean-model-menu-popover">
                  {onChangeEngine && (
                    <button
                      type="button"
                      className="clean-model-menu-row"
                      onClick={() => setModelMenuView('providers')}
                    >
                      <span className="clean-model-menu-label">CLI 提供方</span>
                      <span className="clean-model-menu-value">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <CliProviderIcon presetId={activeProvider.presetId} size={13} />
                          <span className="clean-model-menu-value-text">
                            {activeProvider.displayName}
                          </span>
                        </span>
                        <ChevronRight size={14} strokeWidth={1.7} />
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="clean-model-menu-row"
                    onClick={() => setModelMenuView('models')}
                  >
                    <span className="clean-model-menu-label">模型</span>
                    <span className="clean-model-menu-value">
                      <span className="clean-model-menu-value-text">{modelShortName}</span>
                      <ChevronRight size={14} strokeWidth={1.7} />
                    </span>
                  </button>

                  <button
                    type="button"
                    className="clean-model-menu-row"
                    onClick={() => setModelMenuView('reasoning')}
                  >
                    <span className="clean-model-menu-label">推理等级</span>
                    <span className="clean-model-menu-value">
                      <span className="clean-model-menu-value-text">{thinkingShort}</span>
                      <ChevronRight size={14} strokeWidth={1.7} />
                    </span>
                  </button>

                  {onToggleAgentTeam && (
                    <div
                      className="clean-model-menu-row toggle-row"
                      onClick={() => onToggleAgentTeam(!agentTeamEnabled)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleAgentTeam(!agentTeamEnabled);
                        }
                      }}
                    >
                      <span className="clean-model-menu-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span>启用智能体团队协作</span>
                        <span
                          className="clean-info-tip-wrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Info size={14} strokeWidth={1.7} color="#9ca3af" />
                          <span className="clean-info-tip">
                            开启后 Pi 可自动拆分复杂任务，调度 Scout / Planner / Worker / Reviewer 多个独立子智能体并行或流水线协作完成。
                          </span>
                        </span>
                      </span>
                      <span className={`switch dark-switch ${agentTeamEnabled ? 'on' : ''}`}>
                        <span className="switch-thumb" />
                      </span>
                    </div>
                  )}
                </div>
              )}

              {openMenu === 'model' && modelMenuView === 'providers' && (
                <div className="clean-sub-popover providers-list">
                  <div className="clean-model-group-title" style={{ paddingTop: 4 }}>
                    已启用的 CLI 提供方
                  </div>
                  {enabledProviders.map((prov) => {
                    const isSelected = prov.id === activeProvider.id;
                    return (
                      <button
                        type="button"
                        key={prov.id}
                        className={`clean-sub-item ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          onChangeEngine?.(prov.id);
                          setOpenMenu(null);
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <CliProviderIcon presetId={prov.presetId} size={15} />
                          <span className="codex-model-item-name">{prov.displayName}</span>
                          <span className="composer-cli-proto-tag">
                            {getProtocolShortLabel(prov.protocol)}
                          </span>
                        </span>
                        {isSelected && (
                          <Check size={15} strokeWidth={1.85} color="#1a1d24" style={{ flexShrink: 0 }} />
                        )}
                      </button>
                    );
                  })}
                  {onOpenAgentProviders && (
                    <>
                      <div className="menu-divider" />
                      <button
                        type="button"
                        className="clean-sub-item"
                        style={{ color: '#2563eb' }}
                        onClick={() => {
                          setOpenMenu(null);
                          onOpenAgentProviders();
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                          <Settings2 size={14} />
                          <span>管理智能体提供方…</span>
                        </span>
                      </button>
                    </>
                  )}
                </div>
              )}

              {openMenu === 'model' && modelMenuView === 'reasoning' && (
                <div className="clean-sub-popover reasoning-list">
                  {thinkingOptions.map((lvl) => {
                    const isSelected = thinkingLevel === lvl;
                    return (
                      <button
                        type="button"
                        key={lvl}
                        className={`clean-sub-item ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          onSelectThinking(lvl);
                          setOpenMenu(null);
                        }}
                      >
                        <span>{THINKING_LABELS[lvl] ?? lvl}</span>
                        {isSelected && <Check size={15} strokeWidth={1.85} color="#1a1d24" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {openMenu === 'model' && modelMenuView === 'models' && (
                <div className="clean-sub-popover models-list">
                  {availableModels.length > 8 && (
                    <div className="codex-model-search-wrap" style={{ margin: '2px 4px 6px 4px' }}>
                      <Search size={12} color="#9ca3af" />
                      <input
                        autoFocus
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="搜索模型…"
                      />
                    </div>
                  )}

                  <div className="codex-model-list-scroll">
                    {groupedFilteredModels.length === 0 ? (
                      <div style={{ padding: '14px 12px', fontSize: 12, color: '#8b92a1', textAlign: 'center', lineHeight: 1.55 }}>
                        {modelsSyncing
                          ? `正在连接 ${activeProvider.displayName} 并同步可用模型…`
                          : activeProvider.protocol === 'pi-rpc'
                            ? '未检测到可用模型，请确认 Pi 已完成登录或配置 API Key'
                            : `${activeProvider.displayName} 的模型列表将在首次连接后自动缓存`}
                      </div>
                    ) : (
                      groupedFilteredModels.map(([provider, models]) => (
                        <div key={provider} className="clean-model-group">
                          <div className="clean-model-group-title">
                            {formatProviderHeading(provider, providerDisplayNames)}
                          </div>
                          {models.map((m) => {
                            const isSelected =
                              currentModel?.id === m.id && currentModel?.provider === m.provider;
                            return (
                              <button
                                type="button"
                                key={`${m.provider}/${m.id}`}
                                className={`clean-sub-item ${isSelected ? 'selected' : ''}`}
                                onClick={() => {
                                  onSelectModel(m.provider, m.id);
                                  setOpenMenu(null);
                                }}
                                title={`${m.provider} / ${m.id}`}
                              >
                                <span className="codex-model-item-name">{m.name || m.id}</span>
                                {isSelected && (
                                  <Check size={15} strokeWidth={1.85} color="#1a1d24" style={{ flexShrink: 0 }} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* Voice Dictation Mic Button -> Turns into Antigravity Red Circular Live Waveform while listening! */}
              {voiceStatus === 'recording' ? (
                <button
                  type="button"
                  className="composer-voice-red-btn"
                  onClick={() => stopVoiceCapture(false, false)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setOpenMenu(openMenu === 'voice' ? null : 'voice');
                  }}
                  title="正在实时听写，点击停止（文字已实时输入到输入框）"
                >
                  <span className="composer-voice-red-bars" aria-hidden="true">
                    <span style={{ height: `${Math.round(5 + voiceBars[0] * 10)}px` }} />
                    <span style={{ height: `${Math.round(6 + voiceBars[1] * 11)}px` }} />
                    <span style={{ height: `${Math.round(5 + voiceBars[2] * 10)}px` }} />
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  className="composer-mic-btn"
                  disabled={disabled || voiceStatus === 'transcribing'}
                  onClick={() => void startVoiceCapture('dictation')}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setOpenMenu(openMenu === 'voice' ? null : 'voice');
                  }}
                  title="实时语音输入（边说边上屏，右键打开语音设置）"
                >
                  {voiceStatus === 'transcribing' ? (
                    <Loader2 size={16} className="spin" />
                  ) : (
                    <Mic size={17} strokeWidth={1.85} />
                  )}
                </button>
              )}

              {/* Voice Settings Quick Popover (2-way: Local Offline Paraformer / Custom STT API) */}
              {openMenu === 'voice' && (
                <div className="popover-card voice-settings-popover" data-composer-menu-anchor="voice">
                  <div className="voice-popover-head">
                    <span style={{ fontWeight: 650, fontSize: 13 }}>语音识别设置</span>
                    <button
                      type="button"
                      className="icon-btn-sm"
                      style={{ width: 22, height: 22 }}
                      onClick={() => setOpenMenu(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>

                  {/* 2-Mode Engine Tabs */}
                  <div className="skills-scope-filter-bar" style={{ marginBottom: 0 }}>
                    {(
                      [
                        { k: 'local-paraformer', label: '本地离线模型' },
                        { k: 'api', label: '语音转写 API' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.k}
                        type="button"
                        className={`skills-scope-filter-btn ${sttEngineDraft === m.k ? 'active' : ''}`}
                        onClick={() => setSttEngineDraft(m.k)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {sttEngineDraft === 'local-paraformer' && (
                    <div className="voice-winrt-box">
                      <div style={{ fontSize: 12, fontWeight: 600 }}>
                        {voiceModelReady ? localParaformerLabel : '本地离线 Paraformer-zh'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45, marginTop: 3 }}>
                        {voiceModelReady ? '离线模型已就绪' : hasLocalParaformer === false ? '安装后可离线转写，无需 API Key。' : '正在检查本地模型…'}
                      </div>
                      {hasLocalParaformer === false && !voiceModelReady && (
                        <button className="btn voice-model-install-button" type="button" disabled={voiceModel.busy} onClick={() => void voiceModel.install()}>
                          {voiceModel.label}
                        </button>
                      )}
                      {voiceModel.error && !voiceModelReady && <p className="voice-model-error" role="alert">{voiceModel.error}</p>}
                    </div>
                  )}

                  {sttEngineDraft === 'api' && (
                    <>
                      <div className="voice-preset-row">
                        {[
                          {
                            label: '硅基流动 (免费中文)',
                            url: 'https://api.siliconflow.cn/v1',
                            model: 'FunAudioLLM/SenseVoiceSmall',
                          },
                          {
                            label: 'OpenAI Whisper',
                            url: 'https://api.openai.com/v1',
                            model: 'gpt-4o-mini-transcribe',
                          },
                          {
                            label: 'Groq Whisper',
                            url: 'https://api.groq.com/openai/v1',
                            model: 'whisper-large-v3-turbo',
                          },
                          {
                            label: '本地 Whisper',
                            url: 'http://127.0.0.1:8000/v1',
                            model: 'whisper-1',
                          },
                        ].map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            className="voice-preset-pill"
                            onClick={() => {
                              setSttBaseUrlDraft(p.url);
                              setSttModelDraft(p.model);
                            }}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="voice-form-stack">
                        <input
                          className="input-field"
                          style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                          placeholder="接口地址（如 https://api.siliconflow.cn/v1）"
                          value={sttBaseUrlDraft}
                          onChange={(e) => setSttBaseUrlDraft(e.target.value)}
                        />
                        <input
                          className="input-field"
                          style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                          placeholder="语音模型（如 FunAudioLLM/SenseVoiceSmall）"
                          value={sttModelDraft}
                          onChange={(e) => setSttModelDraft(e.target.value)}
                        />
                        <input
                          type="password"
                          className="input-field"
                          style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                          placeholder="API Key（本地 Whisper 可留空）"
                          value={sttApiKeyDraft}
                          onChange={(e) => setSttApiKeyDraft(e.target.value)}
                        />
                      </div>
                    </>
                  )}

                  <label className="voice-toggle-row">
                    <input
                      type="checkbox"
                      checked={autoSpeakDraft}
                      onChange={(e) => {
                        const v = e.target.checked;
                        setAutoSpeakDraft(v);
                        void onSaveVoiceSettings?.({ autoSpeakInVoiceMode: v });
                      }}
                    />
                    <span>语音对话模式自动朗读 AI 回复（Windows 中文语音）</span>
                  </label>

                  <div className="voice-popover-actions" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-blue"
                      style={{ fontSize: 11.8, padding: '5px 14px' }}
                      onClick={async () => {
                        await onSaveVoiceSettings?.({
                          sttEngine: sttEngineDraft,
                          sttBaseUrl: sttBaseUrlDraft.trim(),
                          sttApiKey: sttApiKeyDraft.trim(),
                          sttModel: sttModelDraft.trim(),
                          autoSpeakInVoiceMode: autoSpeakDraft,
                        });
                        setOpenMenu(null);
                        onNotifyRef.current?.('语音设置已保存');
                      }}
                    >
                      保存
                    </button>
                  </div>
                </div>
              )}

              {/* Primary Action CTA: Stop (streaming) / Send Arrow (has text or while recording, Image 2) / Blue Voice Wave (empty, Image 1) */}
              {isStreaming && !draftText.trim() && attachments.length === 0 && voiceStatus === 'idle' ? (
                <button
                  className="send-cta-btn stop"
                  onClick={onAbort}
                  title="中止当前运行 (Esc)"
                >
                  <Square size={12} fill="#ffffff" />
                </button>
              ) : draftText.trim() || attachments.length > 0 || voiceStatus === 'recording' ? (
                <button
                  className="send-cta-btn blue"
                  disabled={disabled}
                  onClick={submit}
                  title={
                    voiceStatus === 'recording'
                      ? `结束语音并立即发送 (${sendKeyLabel})`
                      : isStreaming
                        ? streamSendMode === 'steer'
                          ? `立即发送引导 (${sendKeyLabel})`
                          : `加入排队追问 (${sendKeyLabel})`
                        : `发送 (${sendKeyLabel})`
                  }
                >
                  <ArrowUp size={16} strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-cta-btn voice-wave"
                  disabled={disabled || voiceStatus === 'transcribing'}
                  onClick={() => void startVoiceCapture('conversation')}
                  title="语音对话模式（边说边上屏，说完自动发送并可朗读回复）"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"
                      stroke="currentColor"
                      strokeWidth="2.3"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>
          </div>
        </div>

        {!isNewChat && (() => {
          const turns = Math.max(stats?.userMessages ?? 0, turnCount);
          const liveReplyMs =
            isStreaming && telemetry?.requestStartedAt != null
              ? Math.max(0, liveNow - telemetry.requestStartedAt)
              : telemetry?.replyDurationMs;
          const ttftLabel = formatSeconds1(telemetry?.ttftMs);
          const replyLabel = formatSeconds1(liveReplyMs);
          const streamTps =
            telemetry?.streamTokPerSec != null && telemetry.streamTokPerSec > 0
              ? `≈${telemetry.streamTokPerSec} tok/s`
              : '—';
          const avgTps =
            telemetry?.avgTokPerSec != null && telemetry.avgTokPerSec > 0
              ? `≈${telemetry.avgTokPerSec} tok/s`
              : '—';

          const inputRaw = stats?.tokens?.input ?? 0;
          const cacheReadRaw = stats?.tokens?.cacheRead ?? 0;
          const totalInput = inputRaw + cacheReadRaw;
          const outputRaw = stats?.tokens?.output ?? 0;
          const cacheHitPct =
            totalInput > 0 ? Math.round((cacheReadRaw / totalInput) * 100) : 0;

          return (
            <div className="composer-telemetry-bar">
              <div className="composer-telemetry-items">
                <span>{turns} 轮</span>
                <span className="composer-telemetry-sep">|</span>
                <span title="首 token 以桌面端收到首段输出为准。均速按当前会话已采到的有效流式区间加权，不计工具等待；暂无有效样本时显示 —。">
                  首 token {ttftLabel} · 回复 {replyLabel} · 流式 {streamTps} · 均速 {avgTps}
                </span>
                <span className="composer-telemetry-sep">|</span>
                <span>缓存命中 {cacheHitPct}%</span>
                <span className="composer-telemetry-sep">|</span>
                <span>
                  输入 {formatCompactTok(totalInput)} tok · 输出 {formatCompactTok(outputRaw)} tok
                </span>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
