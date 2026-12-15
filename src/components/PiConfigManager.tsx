import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Radar,
  KeyRound,
  LogIn,
  SlidersHorizontal,
  ShieldCheck,
  Zap,
  FileCode2,
  Plus,
  Trash2,
  Save,
  Eye,
  EyeOff,
  LogOut,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Code2,
  ChevronDown,
  ChevronRight,
  Check,
  Copy,
  GripVertical,
  RefreshCw,
  Search,
  X,
  Terminal,
  Image as ImageIcon,
  Video as VideoIcon,
} from 'lucide-react';
import { AgentProvidersPanel } from './AgentProvidersPanel';
import { MediaModelsManager } from './MediaModelsManager';
import { ModelDiscovery } from './ModelDiscovery';
import { extraPorts, noKeyPlaceholder } from '../../electron/model-discovery';
import type { AppSettings } from '../types/pi';

type PiConfigFileName =
  | 'settings.json'
  | 'models.json'
  | 'mcp.json'
  | 'auth.json'
  | 'project-trust.json';

type ConfigSubTab =
  | 'models'
  | 'auth'
  | 'oauth'
  | 'engines'
  | 'settings'
  | 'trust'
  | 'mcp'
  | 'source';

interface CustomModelEntry {
  id: string;
  name?: string;
  api?: string;
  baseUrl?: string;
  reasoning?: boolean;
  input?: Array<'text' | 'image'>;
  contextWindow?: number;
  maxTokens?: number;
}

interface CustomProviderEntry {
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  api?: string;
  authHeader?: boolean;
  models?: CustomModelEntry[];
}

interface PiConfigManagerProps {
  settings: AppSettings;
  onSaveAppSettings: (patch: Partial<AppSettings>, msg?: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

function localizeOAuthText(raw?: string): string {
  if (!raw) return '';
  const text = raw.trim();
  if (!text || /[\u4e00-\u9fa5]/.test(text)) return text;
  if (/^A browser window should open/i.test(text)) {
    return '已自动打开浏览器授权页面，请在浏览器中完成登录。';
  }
  if (/^Continue in your browser/i.test(text)) {
    return '请在打开的浏览器页面中继续完成授权。';
  }
  if (/copy the code Anthropic shows/i.test(text)) {
    return '请在浏览器中完成登录，然后复制页面显示的授权码并粘贴到下方。';
  }
  if (/Complete (?:login|sign-in) in your browser\. If/i.test(text)) {
    return '请在浏览器中完成登录；如果未能自动跳转回本机，可将最终回调链接粘贴到下方。';
  }
  if (/Complete (?:login|sign-in) in your browser, or paste/i.test(text)) {
    return '浏览器授权完成后将自动同步；若未自动跳转，可在此粘贴授权码或回调链接：';
  }
  if (/Paste the code Anthropic shows/i.test(text)) {
    return '请粘贴登录后页面显示的授权码：';
  }
  if (/GitHub Enterprise URL\/domain/i.test(text)) {
    return 'GitHub Enterprise 域名（使用 github.com 请留空直接点提交）：';
  }
  if (/^Select .+ login method/i.test(text) || /^Sign in to /i.test(text)) {
    return '请选择登录方式：';
  }
  if (/Exchanging authorization code for an API key/i.test(text)) {
    return '正在获取 API 密钥…';
  }
  if (/Exchanging authorization code for tokens/i.test(text)) {
    return '正在交换授权令牌…';
  }
  if (/Enabling Meta Model API access/i.test(text)) {
    return '正在启用 Meta 模型访问权限…';
  }
  if (/Enabling models/i.test(text)) {
    return '正在启用可用模型…';
  }
  if (/Listening for .*OAuth callback/i.test(text)) {
    return '正在本地等待浏览器授权回调…';
  }
  if (/authorization expired|device code expired/i.test(text)) {
    return '授权已过期，请重新点击登录。';
  }
  if (/was denied/i.test(text)) {
    return '授权已被取消或拒绝，请重试。';
  }
  if (/Missing authorization code/i.test(text)) {
    return '未识别到有效的授权码，请检查输入内容后重试。';
  }
  return text;
}

function localizeOAuthPlaceholder(raw?: string): string {
  if (!raw) return '若浏览器未自动跳转，可在此粘贴授权码或回调链接';
  const text = raw.trim();
  if (/[\u4e00-\u9fa5]/.test(text)) return text;
  if (/^https?:\/\/localhost/i.test(text)) {
    return '若浏览器未自动跳转，可在此粘贴授权码或回调链接';
  }
  if (text === 'code#state') {
    return '粘贴授权码（格式如 code#state）';
  }
  if (/ghe\.com/i.test(text)) {
    return '留空默认使用 github.com，企业版请填写域名';
  }
  return text;
}

const OAUTH_PROVIDERS = [
  {
    id: 'openai-codex',
    name: 'OpenAI Codex (ChatGPT Plus / Pro)',
    badge: '订阅登录',
    desc: '使用 ChatGPT Plus / Pro / Team 订阅登录，直接调用 Codex 与 GPT 系列模型',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude Pro / Max)',
    badge: '订阅登录',
    desc: '使用 Claude Pro / Max 账号 OAuth 授权登录，调用 Claude 模型',
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    badge: '订阅登录',
    desc: '使用 GitHub Copilot 个人或企业订阅进行设备码 / 浏览器授权登录',
  },
  {
    id: 'openai',
    name: 'OpenAI (Sign in with ChatGPT)',
    badge: 'OAuth',
    desc: '使用 OpenAI / ChatGPT 账号登录 OpenAI 提供商',
  },
  {
    id: 'kimi-coding',
    name: 'Kimi For Coding',
    badge: '订阅登录',
    desc: '使用 Kimi 编程会员账号登录调用 Kimi 代码模型',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'OAuth',
    desc: '一键通过 OpenRouter 浏览器 OAuth 授权并同步可用模型目录',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    badge: 'OAuth',
    desc: '登录 xAI 账号调用 Grok 系列模型',
  },
  {
    id: 'radius',
    name: 'Radius (Pi Official)',
    badge: '官方网关',
    desc: 'Pi 官方统一网关，支持组织级计费与模型路由',
  },
];

const API_PROTOCOL_PRESETS = [
  { value: 'openai-completions', desc: 'OpenAI Chat Completions（最通用）' },
  { value: 'openai-responses', desc: 'OpenAI Responses API' },
  { value: 'anthropic-messages', desc: 'Anthropic Messages API' },
  { value: 'google-generative-ai', desc: 'Google Gemini API' },
];

const ApiProtocolCombobox: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}> = ({ value, onChange, placeholder = '选择预设或自由输入 API 协议' }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="pi-combobox-wrap" ref={wrapRef}>
      <input
        className="input-field pi-combobox-input"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setOpen(true)}
      />
      <button
        type="button"
        className={`pi-combobox-toggle ${open ? 'open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="选择预设协议"
        tabIndex={-1}
      >
        <ChevronDown size={14} strokeWidth={1.9} />
      </button>
      {open && (
        <div className="pi-combobox-menu">
          {API_PROTOCOL_PRESETS.map((opt) => {
            const active = value.trim() === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`pi-combobox-option ${active ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <div className="pi-combobox-option-main">
                  <span className="pi-combobox-option-val">{opt.value}</span>
                  <span className="pi-combobox-option-desc">{opt.desc}</span>
                </div>
                {active && <Check size={13} color="#2563eb" style={{ flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const COMMON_API_KEY_PROVIDERS = [
  'anthropic',
  'openai',
  'deepseek',
  'google',
  'openrouter',
  'kimi-coding',
  'xai',
  'groq',
  'mistral',
  'minimax',
  'minimax-cn',
  'zai',
];

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function maskSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 10) return '••••••••';
  return `${val.slice(0, 6)}••••••${val.slice(-4)}`;
}

export const PiConfigManager: React.FC<PiConfigManagerProps> = ({
  settings,
  onSaveAppSettings,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<ConfigSubTab>('models');
  const [modelCategory, setModelCategory] = useState<'chat' | 'image' | 'video'>('chat');
  const [agentDir, setAgentDir] = useState('');
  const [files, setFiles] = useState<
    Record<PiConfigFileName, { exists: boolean; content: string; path: string }> | null
  >(null);

  // Parsed views
  const [modelsDoc, setModelsDoc] = useState<{
    $schema?: string;
    providers: Record<string, CustomProviderEntry>;
  }>({ $schema: 'https://pi.dev/schemas/models.schema.json', providers: {} });
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [draftNewProvider, setDraftNewProvider] = useState<CustomProviderEntry | null>(null);
  const [revealedProviderKeys, setRevealedProviderKeys] = useState<Record<string, boolean>>({});
  const [copiedProviderKeyId, setCopiedProviderKeyId] = useState<string | null>(null);

  // New model form inside expanded provider
  const [manualModelFormOpen, setManualModelFormOpen] = useState(false);
  const [modelsDirty, setModelsDirty] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [newModelId, setNewModelId] = useState('');
  const [newModelName, setNewModelName] = useState('');
  const [newModelCtx, setNewModelCtx] = useState('128000');
  const [newModelMaxOut, setNewModelMaxOut] = useState('16384');
  const [newModelReasoning, setNewModelReasoning] = useState(true);
  const [newModelVision, setNewModelVision] = useState(true);

  // Remote fetched models state for expanded provider
  const [fetchingRemoteModels, setFetchingRemoteModels] = useState(false);
  const [remoteModelsOpen, setRemoteModelsOpen] = useState(false);
  const [remoteModels, setRemoteModels] = useState<CustomModelEntry[]>([]);
  const [remoteModelsError, setRemoteModelsError] = useState<string | null>(null);
  const [remoteModelsSearch, setRemoteModelsSearch] = useState('');
  const [testingModelKey, setTestingModelKey] = useState<string | null>(null);
  const [modelTestResults, setModelTestResults] = useState<
    Record<string, { ok: boolean; latencyMs?: number; error?: string; hint?: string }>
  >({});

  // Auth.json state
  const [authDoc, setAuthDoc] = useState<Record<string, any>>({});
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [authProviderInput, setAuthProviderInput] = useState('anthropic');
  const [authKeyInput, setAuthKeyInput] = useState('');
  const [customOAuthProvider, setCustomOAuthProvider] = useState('');

  // Settings.json state
  const [piSettingsDoc, setPiSettingsDoc] = useState<Record<string, any>>({});
  const [piBinaryDraft, setPiBinaryDraft] = useState(settings.piBinaryPath);

  // Trust & MCP state
  const [trustDoc, setTrustDoc] = useState<Record<string, any>>({});
  const [mcpDoc, setMcpDoc] = useState<{ mcpServers: Record<string, any> }>({ mcpServers: {} });
  const [addingMcp, setAddingMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpKind, setMcpKind] = useState<'stdio' | 'http'>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y @modelcontextprotocol/server-filesystem .');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpDesc, setMcpDesc] = useState('');

  // Source editor state
  const [sourceFile, setSourceFile] = useState<PiConfigFileName>('models.json');
  const [sourceText, setSourceText] = useState('{\n}\n');
  const [sourceErr, setSourceErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Active Pi OAuth browser login flow state
  const [oauthFlow, setOauthFlow] = useState<{
    provider: string;
    status: 'starting' | 'waiting' | 'error';
    authUrl?: string;
    instructions?: string;
    verificationUri?: string;
    userCode?: string;
    info?: string;
    error?: string;
    prompt?: {
      promptId: string;
      promptType: string;
      message: string;
      placeholder?: string;
      options?: Array<{ id: string; label: string; description?: string }>;
    };
  } | null>(null);
  const [oauthPromptDraft, setOauthPromptDraft] = useState('');

  const modelsDirtyRef = useRef(false);
  const sourceDirtyRef = useRef(false);
  const sourceFileRef = useRef<PiConfigFileName>(sourceFile);
  const lastDiskContentsRef = useRef<Partial<Record<PiConfigFileName, string>>>({});

  useEffect(() => {
    sourceFileRef.current = sourceFile;
  }, [sourceFile]);

  useEffect(() => {
    setPiBinaryDraft(settings.piBinaryPath);
  }, [settings.piBinaryPath]);

  useEffect(() => {
    const onOpenProviders = () => setSubTab('engines');
    const onOpenMedia = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: 'image' | 'video' }>).detail;
      setSubTab('models');
      setModelCategory(detail?.kind === 'video' ? 'video' : 'image');
    };
    window.addEventListener('open-agent-providers', onOpenProviders);
    window.addEventListener('open-media-models', onOpenMedia);
    return () => {
      window.removeEventListener('open-agent-providers', onOpenProviders);
      window.removeEventListener('open-media-models', onOpenMedia);
    };
  }, []);

  const enabledCliProviderCount = useMemo(() => {
    const list = settings.cliProviders;
    if (!Array.isArray(list) || list.length === 0) return 3;
    return list.filter((p) => p.enabled).length;
  }, [settings.cliProviders]);

  const reloadAll = async (silent = false, fromFocus = false) => {
    try {
      const res = await window.piDesktop?.readPiConfigFiles();
      if (!res) return;
      setAgentDir(res.dir);

      const prevDisk = lastDiskContentsRef.current;
      const changed = (name: PiConfigFileName) =>
        !fromFocus || prevDisk[name] !== res.files[name]?.content;

      const anyDiskChanged = (
        ['models.json', 'auth.json', 'settings.json', 'project-trust.json', 'mcp.json'] as PiConfigFileName[]
      ).some((f) => prevDisk[f] !== res.files[f]?.content);

      if (anyDiskChanged || !fromFocus) {
        setFiles(res.files);
      }

      if (changed('models.json') && (!fromFocus || !modelsDirtyRef.current)) {
        const mParsed = safeParseJson<any>(res.files['models.json']?.content, { providers: {} });
        const normalizedModels = {
          $schema: mParsed.$schema || 'https://pi.dev/schemas/models.schema.json',
          providers: mParsed.providers && typeof mParsed.providers === 'object' ? mParsed.providers : {},
        };
        setModelsDoc(normalizedModels);
        modelsDirtyRef.current = false;
        setModelsDirty(false);
        setExpandedProviderId((prev) =>
          prev === '__new__' || (prev && prev in normalizedModels.providers) ? prev : null
        );
      }

      if (changed('auth.json')) {
        setAuthDoc(safeParseJson<Record<string, any>>(res.files['auth.json']?.content, {}));
      }
      if (changed('settings.json')) {
        setPiSettingsDoc(safeParseJson<Record<string, any>>(res.files['settings.json']?.content, {}));
      }
      if (changed('project-trust.json')) {
        setTrustDoc(safeParseJson<Record<string, any>>(res.files['project-trust.json']?.content, {}));
      }
      if (changed('mcp.json')) {
        const mcpParsed = safeParseJson<any>(res.files['mcp.json']?.content, { mcpServers: {} });
        setMcpDoc({
          mcpServers:
            mcpParsed.mcpServers && typeof mcpParsed.mcpServers === 'object'
              ? mcpParsed.mcpServers
              : {},
        });
      }

      const activeSource = sourceFileRef.current;
      if (changed(activeSource) && (!fromFocus || !sourceDirtyRef.current)) {
        setSourceText(res.files[activeSource]?.content || '{}\n');
        sourceDirtyRef.current = false;
        setSourceErr(null);
      }

      lastDiskContentsRef.current = {
        'models.json': res.files['models.json']?.content,
        'auth.json': res.files['auth.json']?.content,
        'settings.json': res.files['settings.json']?.content,
        'project-trust.json': res.files['project-trust.json']?.content,
        'mcp.json': res.files['mcp.json']?.content,
      };

      if (!silent) onNotify('已刷新本机 Pi 配置');
    } catch (err: any) {
      onNotify(`读取配置失败：${err?.message || String(err)}`);
    }
  };

  const scanLocal = async (ports: number[]) => {
    if (modelsDirtyRef.current || draftNewProvider || sourceDirtyRef.current) {
      throw new Error('请先保存或取消当前模型编辑，再检测本机服务。');
    }
    if (ports.join() !== extraPorts(settings.localModelPorts).join()) {
      await onSaveAppSettings({ localModelPorts: ports }, '已保存本机端口');
    }
    const result = await window.piDesktop?.discoverLocalModels(true).catch(() => undefined);
    if (!result) throw new Error('检测失败，请检查 Pi CLI 和本机模型服务。');
    if (result.error) throw new Error(result.error);
    if (!result.found) return '未发现对话模型，请确认服务已启动，端口正确且已加载模型。';
    await reloadAll(true, true);
    window.dispatchEvent(new CustomEvent('pi-config-updated', { detail: { fileName: 'models.json', localScan: true } }));
    return '检测到 ' + result.found + ' 个对话模型，新增 ' + result.added + ' 个。已有配置已保留。';
  };

  useEffect(() => {
    reloadAll(true, false);
    const onFocus = () => {
      reloadAll(true, true);
    };
    const offStoreChanged = window.piDesktop?.onStoreChanged?.((payload) => {
      if (payload?.reason === 'pi-auth:updated') {
        void reloadAll(true, true);
      }
    });
    const offOAuth = window.piDesktop?.onPiOAuthEvent?.((evt) => {
      if (evt.type === 'starting') {
        setOauthPromptDraft('');
        setOauthFlow({ provider: evt.provider, status: 'starting' });
      } else if (evt.type === 'auth_url') {
        setOauthFlow((prev) => ({
          ...(prev && prev.provider === evt.provider ? prev : { provider: evt.provider }),
          status: 'waiting',
          authUrl: evt.url || prev?.authUrl,
          instructions: evt.instructions || prev?.instructions,
          error: undefined,
        }));
      } else if (evt.type === 'device_code') {
        setOauthFlow((prev) => ({
          ...(prev && prev.provider === evt.provider ? prev : { provider: evt.provider }),
          status: 'waiting',
          verificationUri: evt.verificationUri,
          authUrl: evt.verificationUri || prev?.authUrl,
          userCode: evt.userCode,
          error: undefined,
        }));
      } else if (evt.type === 'info') {
        setOauthFlow((prev) =>
          prev && prev.provider === evt.provider
            ? { ...prev, status: 'waiting', info: evt.message || prev.info }
            : prev
        );
      } else if (evt.type === 'prompt' && evt.promptId) {
        setOauthPromptDraft('');
        setOauthFlow((prev) => ({
          ...(prev && prev.provider === evt.provider ? prev : { provider: evt.provider }),
          status: 'waiting',
          prompt: {
            promptId: evt.promptId!,
            promptType: evt.promptType || 'text',
            message: evt.message || '请输入授权码或回调链接',
            placeholder: evt.placeholder,
            options: evt.options,
          },
        }));
      } else if (evt.type === 'prompt_cancelled') {
        setOauthFlow((prev) =>
          prev && prev.prompt?.promptId === evt.promptId ? { ...prev, prompt: undefined } : prev
        );
      } else if (evt.type === 'success') {
        setOauthFlow(null);
        setOauthPromptDraft('');
        void reloadAll(true, false);
        onNotify(`已完成 ${evt.providerName || evt.provider} 订阅授权登录`);
      } else if (evt.type === 'cancelled') {
        setOauthFlow(null);
        setOauthPromptDraft('');
      } else if (evt.type === 'error') {
        setOauthFlow((prev) => ({
          ...(prev && prev.provider === evt.provider ? prev : { provider: evt.provider }),
          status: 'error',
          prompt: undefined,
          error: evt.message || 'OAuth 登录失败',
        }));
      }
    });
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      offStoreChanged?.();
      offOAuth?.();
    };
  }, []);

  useEffect(() => {
    if (files && files[sourceFile] && !sourceDirtyRef.current) {
      setSourceText(files[sourceFile].content);
      setSourceErr(null);
    }
  }, [sourceFile, files]);

  const saveJsonFile = async (fileName: PiConfigFileName, obj: any, toastMsg: string) => {
    setSaving(true);
    try {
      const res = await window.piDesktop?.writePiConfigFile(fileName, JSON.stringify(obj, null, 2));
      if (res) {
        lastDiskContentsRef.current[fileName] = res.content;
        if (fileName === 'models.json') {
          modelsDirtyRef.current = false;
          setModelsDirty(false);
        }
        setFiles((prev) =>
          prev ? { ...prev, [fileName]: { exists: true, content: res.content, path: res.path } } : prev
        );
        if (sourceFileRef.current === fileName) {
          setSourceText(res.content);
          sourceDirtyRef.current = false;
        }
        window.dispatchEvent(new CustomEvent('pi-config-updated', { detail: { fileName } }));
        onNotify(toastMsg);
      }
    } catch (err: any) {
      onNotify(`保存失败：${err?.message || String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  // --- Models.json helpers ---
  const resetTransientModelPanels = () => {
    setRemoteModelsOpen(false);
    setRemoteModels([]);
    setRemoteModelsError(null);
    setRemoteModelsSearch('');
    setManualModelFormOpen(false);
    setNewModelId('');
    setNewModelName('');
    setNewModelReasoning(true);
  };

  const buildSyncedModelsDoc = (
    doc: typeof modelsDoc,
    currentPid: string | null
  ): { doc: typeof modelsDoc; nextPid: string | null } => {
    if (!currentPid || !(currentPid in doc.providers)) {
      return { doc, nextPid: currentPid };
    }
    const entry = doc.providers[currentPid];
    const desiredName = entry?.name?.trim();
    if (!desiredName) return { doc, nextPid: currentPid };

    const targetKey = desiredName.replace(/\s+/g, '-');
    if (!targetKey || targetKey === currentPid || targetKey in doc.providers) {
      return { doc, nextPid: currentPid };
    }

    const nextProviders: Record<string, CustomProviderEntry> = {};
    for (const [k, v] of Object.entries(doc.providers)) {
      if (k === currentPid) {
        nextProviders[targetKey] = v;
      } else {
        nextProviders[k] = v;
      }
    }
    return {
      doc: { ...doc, providers: nextProviders },
      nextPid: targetKey,
    };
  };

  const handleToggleExpandProvider = (pid: string) => {
    if (expandedProviderId === pid) {
      setExpandedProviderId(null);
      resetTransientModelPanels();
      return;
    }
    setExpandedProviderId(pid);
    resetTransientModelPanels();
  };

  const importServer = (baseUrl: string, key: string, models: CustomModelEntry[]) => {
    if (draftNewProvider || modelsDirtyRef.current || sourceDirtyRef.current) {
      throw new Error('请先保存或取消当前模型编辑，再导入发现的服务。');
    }
    if (Object.values(modelsDoc.providers).some(p => p.baseUrl?.trim().replace(/\/+$/, '') === baseUrl)) {
      throw new Error('此地址已配置，请在对应提供商中获取模型列表。');
    }
    const host = new URL(baseUrl).host.replace(/:/g, '-');
    let name = host;
    for (let suffix = 2; name in modelsDoc.providers; suffix++) name = host + '-' + suffix;
    setRevealedProviderKeys(prev => ({ ...prev, __new__: false }));
    resetTransientModelPanels();
    setDraftNewProvider({
      name, baseUrl, api: 'openai-completions', apiKey: key || noKeyPlaceholder, models: [],
    });
    setExpandedProviderId('__new__');
    setRemoteModels(models);
    setRemoteModelsOpen(true);
    setDiscoveryOpen(false);
  };

  const handleStartNewProvider = () => {
    setDiscoveryOpen(false);
    resetTransientModelPanels();
    setDraftNewProvider({
      name: '',
      api: 'openai-completions',
      baseUrl: '',
      apiKey: '',
      models: [],
    });
    setExpandedProviderId('__new__');
  };

  const handleDuplicateProvider = (pid: string) => {
    setDiscoveryOpen(false);
    const source = modelsDoc.providers[pid];
    if (!source) return;
    resetTransientModelPanels();
    const copy: CustomProviderEntry = JSON.parse(JSON.stringify(source));
    copy.name = `${source.name || pid}-副本`;
    setDraftNewProvider(copy);
    setExpandedProviderId('__new__');
  };

  const handleUpdateDraftNewProvider = (patch: Partial<CustomProviderEntry>) => {
    setDraftNewProvider((prev) => {
      if (!prev) return prev;
      const updated: CustomProviderEntry = { ...prev, ...patch };
      if (!updated.authHeader) delete updated.authHeader;
      return updated;
    });
  };

  const handleSaveDraftNewProvider = async () => {
    if (!draftNewProvider) return;
    const rawName = (draftNewProvider.name || '').trim();
    const pid = rawName.replace(/\s+/g, '-');
    if (!pid) {
      onNotify('请先填写提供商名称（如 DeepSeek、阿里云百炼）');
      return;
    }
    if (pid in modelsDoc.providers) {
      onNotify(`提供商「${rawName}」已存在，请换一个名称`);
      return;
    }
    const entry: CustomProviderEntry = {
      name: rawName,
      ...(draftNewProvider.baseUrl?.trim() ? { baseUrl: draftNewProvider.baseUrl.trim() } : {}),
      ...(draftNewProvider.api?.trim() ? { api: draftNewProvider.api.trim() } : {}),
      ...(draftNewProvider.apiKey?.trim() ? { apiKey: draftNewProvider.apiKey.trim() } : {}),
      ...(draftNewProvider.authHeader ? { authHeader: true } : {}),
      models: draftNewProvider.models ?? [],
    };
    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [pid]: entry,
      },
    };
    setModelsDoc(next);
    setDraftNewProvider(null);
    setExpandedProviderId(pid);
    resetTransientModelPanels();
    await saveJsonFile('models.json', next, `已保存提供商「${rawName}」并自动加载模型`);
  };

  const handleSaveExistingProvider = async (
    pid: string,
    toastMsg = '配置已保存，模型已自动刷新生效'
  ) => {
    const { doc: syncedDoc, nextPid } = buildSyncedModelsDoc(modelsDoc, pid);
    if (syncedDoc !== modelsDoc) {
      setModelsDoc(syncedDoc);
      if (nextPid && expandedProviderId === pid) setExpandedProviderId(nextPid);
    }
    await saveJsonFile('models.json', syncedDoc, toastMsg);
    return { doc: syncedDoc, pid: nextPid || pid };
  };

  const handleFetchRemoteModels = async (targetId: string) => {
    const isNew = targetId === '__new__';
    let cur: CustomProviderEntry | undefined;
    if (isNew) {
      cur = draftNewProvider ?? undefined;
    } else {
      let activeDoc = modelsDoc;
      let activePid = targetId;
      if (modelsDirtyRef.current) {
        const saved = await handleSaveExistingProvider(targetId, '已保存连接配置并拉取模型列表');
        activeDoc = saved.doc;
        activePid = saved.pid;
      }
      cur = activeDoc.providers[activePid];
    }
    if (!cur?.baseUrl?.trim()) {
      onNotify('请先填写 Base URL（接口地址）');
      return;
    }
    setExpandedProviderId(targetId);
    setFetchingRemoteModels(true);
    setRemoteModelsOpen(true);
    setRemoteModelsError(null);
    setRemoteModelsSearch('');
    try {
      const res = await window.piDesktop?.fetchProviderModels({
        baseUrl: cur.baseUrl,
        apiKey: cur.apiKey === noKeyPlaceholder ? undefined : cur.apiKey,
        api: cur.api,
      });
      if (res?.ok) {
        setRemoteModels(res.models ?? []);
        onNotify(`已获取到 ${(res.models ?? []).length} 个可用模型`);
      } else {
        setRemoteModels([]);
        setRemoteModelsError(res?.error || '获取模型列表失败');
      }
    } catch (err: any) {
      setRemoteModels([]);
      setRemoteModelsError(err?.message || String(err));
    } finally {
      setFetchingRemoteModels(false);
    }
  };

  const handleTestModel = async (targetId: string, modelId: string) => {
    const cur =
      targetId === '__new__' ? draftNewProvider ?? undefined : modelsDoc.providers[targetId];
    if (!cur?.baseUrl?.trim()) {
      onNotify('请先填写 Base URL（接口地址）');
      return;
    }
    const resultKey = `${targetId}:${modelId}`;
    setTestingModelKey(resultKey);
    try {
      const res = await window.piDesktop?.testProviderModel({
        baseUrl: cur.baseUrl,
        apiKey: cur.apiKey,
        api: cur.api,
        modelId,
        authHeader: cur.authHeader,
      });
      if (res) {
        setModelTestResults((prev) => ({
          ...prev,
          [resultKey]: {
            ok: res.ok,
            latencyMs: res.latencyMs,
            error: res.error,
            hint: res.hint,
          },
        }));
      }
    } catch (err: any) {
      setModelTestResults((prev) => ({
        ...prev,
        [resultKey]: { ok: false, error: err?.message || String(err) },
      }));
    } finally {
      setTestingModelKey(null);
    }
  };

  const handleAddFetchedModel = async (targetId: string, item: CustomModelEntry) => {
    const entry: CustomModelEntry = {
      id: item.id,
      ...(item.name ? { name: item.name } : {}),
      reasoning: true,
      input: ['text', 'image'],
      contextWindow: item.contextWindow ?? 128000,
      maxTokens: item.maxTokens ?? 16384,
    };
    if (targetId === '__new__') {
      setDraftNewProvider((prev) => {
        if (!prev) return prev;
        const list = prev.models ?? [];
        if (list.some((m) => m.id === item.id)) return prev;
        return { ...prev, models: [...list, entry] };
      });
      return;
    }
    const cur = modelsDoc.providers[targetId] ?? {};
    const list = [...(cur.models ?? [])];
    if (list.some((m) => m.id === item.id)) return;
    list.push(entry);
    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [targetId]: { ...cur, models: list },
      },
    };
    setModelsDoc(next);
    await saveJsonFile('models.json', next, `已添加模型 ${item.id} 并自动生效`);
  };

  const handleAddManyFetchedModels = async (targetId: string, items: CustomModelEntry[]) => {
    if (items.length === 0) return;
    const toEntries = (existing: CustomModelEntry[]) => {
      const existingIds = new Set(existing.map((m) => m.id));
      const added: CustomModelEntry[] = [];
      for (const item of items) {
        if (existingIds.has(item.id)) continue;
        existingIds.add(item.id);
        added.push({
          id: item.id,
          ...(item.name ? { name: item.name } : {}),
          reasoning: true,
          input: ['text', 'image'],
          contextWindow: item.contextWindow ?? 128000,
          maxTokens: item.maxTokens ?? 16384,
        });
      }
      return added;
    };

    if (targetId === '__new__') {
      setDraftNewProvider((prev) => {
        if (!prev) return prev;
        const added = toEntries(prev.models ?? []);
        if (added.length === 0) return prev;
        return { ...prev, models: [...(prev.models ?? []), ...added] };
      });
      return;
    }

    const cur = modelsDoc.providers[targetId] ?? {};
    const added = toEntries(cur.models ?? []);
    if (added.length === 0) {
      onNotify('当前列表中的模型已全部添加');
      return;
    }
    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [targetId]: {
          ...cur,
          models: [...(cur.models ?? []), ...added],
        },
      },
    };
    setModelsDoc(next);
    await saveJsonFile('models.json', next, `已批量添加 ${added.length} 个模型并自动生效`);
  };

  const handleUpdateProvider = (pid: string, patch: Partial<CustomProviderEntry>) => {
    modelsDirtyRef.current = true;
    setModelsDirty(true);
    const cur = modelsDoc.providers[pid] ?? {};
    const updated: CustomProviderEntry = { ...cur, ...patch };
    if (patch.name !== undefined && !updated.name) delete updated.name;
    if (patch.baseUrl !== undefined && !updated.baseUrl) delete updated.baseUrl;
    if (patch.apiKey !== undefined && !updated.apiKey) delete updated.apiKey;
    if (patch.api !== undefined && !updated.api?.trim()) delete updated.api;
    if (!updated.authHeader) delete updated.authHeader;
    setModelsDoc({
      ...modelsDoc,
      providers: { ...modelsDoc.providers, [pid]: updated },
    });
  };

  const handleDeleteProvider = async (pid: string) => {
    const label = modelsDoc.providers[pid]?.name || pid;
    const nextProviders = { ...modelsDoc.providers };
    delete nextProviders[pid];
    const next = { ...modelsDoc, providers: nextProviders };
    setModelsDoc(next);
    if (expandedProviderId === pid) {
      setExpandedProviderId(null);
      resetTransientModelPanels();
    }
    await saveJsonFile('models.json', next, `已删除提供商「${label}」`);
  };

  const handleAddManualModel = async (targetId: string) => {
    const mid = newModelId.trim();
    if (!mid) {
      onNotify('请填写模型 ID（例如 deepseek-reasoner、gpt-4.1）');
      return;
    }
    const entry: CustomModelEntry = {
      id: mid,
      ...(newModelName.trim() ? { name: newModelName.trim() } : {}),
      reasoning: newModelReasoning,
      input: newModelVision ? ['text', 'image'] : ['text'],
      contextWindow: Number(newModelCtx) > 0 ? Number(newModelCtx) : 128000,
      maxTokens: Number(newModelMaxOut) > 0 ? Number(newModelMaxOut) : 16384,
    };

    if (targetId === '__new__') {
      setDraftNewProvider((prev) => {
        if (!prev) return prev;
        const list = [...(prev.models ?? [])];
        const idx = list.findIndex((m) => m.id === mid);
        if (idx >= 0) list[idx] = entry;
        else list.push(entry);
        return { ...prev, models: list };
      });
      setNewModelId('');
      setNewModelName('');
      setNewModelReasoning(true);
      setManualModelFormOpen(false);
      return;
    }

    const cur = modelsDoc.providers[targetId] ?? {};
    const list = [...(cur.models ?? [])];
    const existIdx = list.findIndex((m) => m.id === mid);
    if (existIdx >= 0) list[existIdx] = entry;
    else list.push(entry);

    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [targetId]: { ...cur, models: list },
      },
    };
    setModelsDoc(next);
    setNewModelId('');
    setNewModelName('');
    setNewModelReasoning(true);
    setManualModelFormOpen(false);
    await saveJsonFile('models.json', next, `已添加模型 ${mid} 并自动生效`);
  };

  const handleToggleModelCapability = async (
    targetId: string,
    mid: string,
    field: 'reasoning' | 'vision'
  ) => {
    const toggleList = (list: CustomModelEntry[]) =>
      list.map((m) => {
        if (m.id !== mid) return m;
        if (field === 'reasoning') {
          return { ...m, reasoning: !m.reasoning };
        }
        const hasImage = (m.input ?? ['text']).includes('image');
        return { ...m, input: (hasImage ? ['text'] : ['text', 'image']) as Array<'text' | 'image'> };
      });

    if (targetId === '__new__') {
      setDraftNewProvider((prev) =>
        prev ? { ...prev, models: toggleList(prev.models ?? []) } : prev
      );
      return;
    }

    const cur = modelsDoc.providers[targetId];
    if (!cur) return;
    const nextModels = toggleList(cur.models ?? []);
    const updated = nextModels.find((m) => m.id === mid);
    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [targetId]: {
          ...cur,
          models: nextModels,
        },
      },
    };
    setModelsDoc(next);
    const msg =
      field === 'reasoning'
        ? `${mid} 已${updated?.reasoning ? '开启' : '关闭'}推理思考（推理等级已同步更新）`
        : `${mid} 已${(updated?.input ?? []).includes('image') ? '开启' : '关闭'}图片输入`;
    await saveJsonFile('models.json', next, msg);
  };

  const handleRemoveModelFromProvider = async (targetId: string, mid: string) => {
    if (targetId === '__new__') {
      setDraftNewProvider((prev) =>
        prev ? { ...prev, models: (prev.models ?? []).filter((m) => m.id !== mid) } : prev
      );
      return;
    }
    const cur = modelsDoc.providers[targetId];
    if (!cur) return;
    const next = {
      ...modelsDoc,
      providers: {
        ...modelsDoc.providers,
        [targetId]: {
          ...cur,
          models: (cur.models ?? []).filter((m) => m.id !== mid),
        },
      },
    };
    setModelsDoc(next);
    await saveJsonFile('models.json', next, `已移除模型：${mid}`);
  };

  const handleCopyProviderApiKey = async (targetId: string, apiKey?: string) => {
    if (!apiKey) return;
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopiedProviderKeyId(targetId);
      setTimeout(() => setCopiedProviderKeyId((cur) => (cur === targetId ? null : cur)), 1500);
    } catch {
      onNotify('复制失败');
    }
  };

  // --- Auth.json & OAuth helpers ---
  const handleSaveApiKey = async () => {
    const pid = authProviderInput.trim();
    const key = authKeyInput.trim();
    if (!pid || !key) {
      onNotify('请填写提供商名称和 API Key');
      return;
    }
    const next = {
      ...authDoc,
      [pid]: { type: 'api_key', key },
    };
    setAuthDoc(next);
    setAuthKeyInput('');
    await saveJsonFile('auth.json', next, `已保存 ${pid} 的 API Key`);
  };

  const handleDeleteCredential = async (pid: string) => {
    await window.piDesktop?.logoutProvider(pid);
    await reloadAll(true);
    onNotify(`已移除 ${pid} 的登录凭据`);
  };

  const handleOAuthLogin = async (providerId: string) => {
    try {
      setOauthPromptDraft('');
      setOauthFlow({ provider: providerId, status: 'starting' });
      const res = await window.piDesktop?.startOAuthLogin(providerId);
      if (res?.authUrl) {
        onNotify(`已在浏览器中打开 ${providerId} 授权页面，完成登录后将自动同步`);
      } else {
        onNotify(`正在连接 ${providerId} 授权服务…`);
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      setOauthFlow({ provider: providerId, status: 'error', error: msg });
      onNotify(`启动登录失败：${msg}`);
    }
  };

  const handleSubmitOAuthPrompt = async (value?: string) => {
    const prompt = oauthFlow?.prompt;
    if (!prompt) return;
    const allowEmpty = /blank for github\.com|留空/i.test(prompt.message);
    const answer = (value ?? oauthPromptDraft).trim();
    if (!answer && !allowEmpty) return;
    await window.piDesktop?.respondPiOAuthPrompt(prompt.promptId, answer);
    setOauthPromptDraft('');
    setOauthFlow((prev) => (prev ? { ...prev, prompt: undefined } : prev));
  };

  const handleCancelOAuthLogin = async () => {
    await window.piDesktop?.cancelPiOAuthLogin();
    setOauthFlow(null);
    setOauthPromptDraft('');
  };

  // --- MCP helpers ---
  const handleAddMcpServer = async () => {
    const name = mcpName.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!name) {
      onNotify('请填写 MCP 服务器名称（字母/数字/-/_）');
      return;
    }
    const entry: Record<string, any> =
      mcpKind === 'stdio'
        ? {
            command: mcpCommand.trim(),
            args: mcpArgs
              .trim()
              .split(/\s+/)
              .filter(Boolean),
          }
        : {
            url: mcpUrl.trim(),
          };
    if (mcpDesc.trim()) entry.description = mcpDesc.trim();
    const next = {
      mcpServers: {
        ...mcpDoc.mcpServers,
        [name]: entry,
      },
    };
    setMcpDoc(next);
    setAddingMcp(false);
    setMcpName('');
    setMcpUrl('');
    setMcpDesc('');
    await saveJsonFile('mcp.json', next, `已添加 MCP 服务器：${name}`);
  };

  const handleToggleMcp = async (name: string) => {
    const cur = mcpDoc.mcpServers[name];
    if (!cur) return;
    const currentlyEnabled = cur.enabled !== false;
    const nextServer = { ...cur, enabled: !currentlyEnabled };
    if (nextServer.enabled) delete nextServer.enabled;
    const next = {
      mcpServers: { ...mcpDoc.mcpServers, [name]: nextServer },
    };
    setMcpDoc(next);
    await saveJsonFile('mcp.json', next, `MCP「${name}」已${!currentlyEnabled ? '启用' : '停用'}`);
  };

  const handleDeleteMcp = async (name: string) => {
    const copy = { ...mcpDoc.mcpServers };
    delete copy[name];
    const next = { mcpServers: copy };
    setMcpDoc(next);
    await saveJsonFile('mcp.json', next, `已删除 MCP 服务器：${name}`);
  };

  // --- Trust helpers ---
  const trustEntries = useMemo(() => {
    const raw = trustDoc.projects && typeof trustDoc.projects === 'object' ? trustDoc.projects : trustDoc;
    return Object.entries(raw).filter(([k]) => !k.startsWith('$') && k !== 'version');
  }, [trustDoc]);

  const handleRemoveTrust = async (key: string) => {
    const next = JSON.parse(JSON.stringify(trustDoc));
    if (next.projects && key in next.projects) {
      delete next.projects[key];
    } else if (key in next) {
      delete next[key];
    }
    setTrustDoc(next);
    await saveJsonFile('project-trust.json', next, '已移除项目信任记录');
  };

  // --- Settings.json quick update ---
  const updatePiSettingField = async (patch: Record<string, any>, msg = '已更新 settings.json') => {
    const next = { ...piSettingsDoc };
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v === undefined) delete next[k];
      else next[k] = v;
    }
    setPiSettingsDoc(next);
    await saveJsonFile('settings.json', next, msg);
  };

  // --- Source editor helpers ---
  const handleSaveSource = async () => {
    try {
      const parsed = JSON.parse(sourceText);
      setSourceErr(null);
      await saveJsonFile(sourceFile, parsed, `已保存 ${sourceFile}`);
      await reloadAll(true);
    } catch (err: any) {
      setSourceErr(`JSON 语法错误：${err?.message || String(err)}`);
    }
  };

  const providerIds = Object.keys(modelsDoc.providers);
  const savedModels = files?.['models.json']?.content ?? '';
  const savedChatProviders = useMemo(() =>
    safeParseJson<{ providers?: Record<string, CustomProviderEntry> }>(savedModels, {}).providers ?? {},
  [savedModels]);
  const sourceLineCount = Math.max(12, sourceText.split('\n').length);

  const renderProviderAccordionBody = (
    targetId: string,
    provider: CustomProviderEntry,
    isNew: boolean
  ) => {
    const modelsList = provider.models ?? [];
    const keyRevealed = Boolean(revealedProviderKeys[targetId]);
    const step1Ready = Boolean(provider.name?.trim() && provider.baseUrl?.trim());
    const step2Ready = modelsList.length > 0;
    const step3Ready = !isNew && !modelsDirty;
    const onChangeField = (patch: Partial<CustomProviderEntry>) => {
      if (isNew) handleUpdateDraftNewProvider(patch);
      else handleUpdateProvider(targetId, patch);
    };

    return (
      <div className="pi-acc-body">
        <div className="pi-acc-inner-card">
          {/* Subtle 3-step guide strip for new or incomplete providers */}
          {(isNew || !step2Ready) && (
            <div className="pi-guide-strip">
              <span className={`pi-guide-chip ${step1Ready ? 'done' : 'active'}`}>
                {step1Ready ? <Check size={11} /> : <span>1</span>}
                <span>填名称、地址与 Key</span>
              </span>
              <span className="pi-guide-arrow">→</span>
              <span className={`pi-guide-chip ${step2Ready ? 'done' : step1Ready ? 'active' : ''}`}>
                {step2Ready ? <Check size={11} /> : <span>2</span>}
                <span>获取或添加模型</span>
              </span>
              <span className="pi-guide-arrow">→</span>
              <span className={`pi-guide-chip ${step3Ready ? 'done' : step1Ready && step2Ready ? 'active' : ''}`}>
                {step3Ready ? <Check size={11} /> : <span>3</span>}
                <span>保存即生效</span>
              </span>
            </div>
          )}

          {/* Horizontal label-input form (clean & aligned) */}
          <div className="pi-hform">
            <div className="pi-hform-row">
              <label className="pi-hform-label">提供商名称</label>
              <div className="pi-hform-field">
                <input
                  className="input-field"
                  placeholder="如 DeepSeek、阿里云百炼、OpenAI 中转"
                  value={provider.name ?? ''}
                  onChange={(e) => onChangeField({ name: e.target.value })}
                />
              </div>
            </div>

            <div className="pi-hform-row">
              <label className="pi-hform-label">Base URL</label>
              <div className="pi-hform-field">
                <input
                  className="input-field"
                  placeholder="https://api.deepseek.com/v1"
                  value={provider.baseUrl ?? ''}
                  onChange={(e) => onChangeField({ baseUrl: e.target.value })}
                />
                <div className="pi-hform-hint">
                  拉取模型时会自动兼容尝试 / 与 /v1；会话会按此处地址请求，建议填写到 /v1（或 /v1beta）。
                </div>
              </div>
            </div>

            <div className="pi-hform-row">
              <label className="pi-hform-label">API 协议</label>
              <div className="pi-hform-field">
                <ApiProtocolCombobox
                  value={provider.api ?? ''}
                  onChange={(val) => onChangeField({ api: val })}
                />
              </div>
            </div>

            <div className="pi-hform-row">
              <label className="pi-hform-label">API Key</label>
              <div className="pi-hform-field">
                <div className="pi-key-input-row">
                  <input
                    className="input-field"
                    type={keyRevealed ? 'text' : 'password'}
                    placeholder={provider.apiKey === noKeyPlaceholder ? '无需密钥' : 'sk-... 或环境变量如 $DEEPSEEK_API_KEY'}
                    value={provider.apiKey === noKeyPlaceholder ? '' : provider.apiKey ?? ''}
                    onChange={(e) => onChangeField({ apiKey: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon-btn-sm"
                    style={{ width: 32, height: 32, flexShrink: 0 }}
                    onClick={() =>
                      setRevealedProviderKeys((prev) => ({ ...prev, [targetId]: !prev[targetId] }))
                    }
                    title={keyRevealed ? '隐藏 API Key' : '显示 API Key'}
                  >
                    {keyRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn-sm"
                    style={{ width: 32, height: 32, flexShrink: 0 }}
                    disabled={!provider.apiKey || provider.apiKey === noKeyPlaceholder}
                    onClick={() => handleCopyProviderApiKey(targetId, provider.apiKey)}
                    title="复制 API Key"
                  >
                    {copiedProviderKeyId === targetId ? (
                      <Check size={14} color="#16a34a" />
                    ) : (
                      <Copy size={14} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Models Section */}
          <div className="pi-acc-models-section">
            <div className="pi-models-section-head">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, color: '#1a1d24' }}>
                  模型列表（{modelsList.length}）
                </div>
                <div style={{ fontSize: 11.6, color: '#8b92a1', marginTop: 1 }}>
                  支持一键拉取提供商全部可用模型，或按需手动添加
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '5px 11px', fontSize: 12.2 }}
                  disabled={fetchingRemoteModels}
                  onClick={() => handleFetchRemoteModels(targetId)}
                >
                  <RefreshCw size={12.5} className={fetchingRemoteModels ? 'spin' : ''} />
                  <span>{fetchingRemoteModels ? '获取中…' : '获取模型列表'}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '5px 11px', fontSize: 12.2 }}
                  onClick={() => setManualModelFormOpen((v) => !v)}
                >
                  <Plus size={12.5} />
                  <span>{manualModelFormOpen ? '收起手动添加' : '手动添加'}</span>
                </button>
              </div>
            </div>

            {remoteModelsOpen && (() => {
              const q = remoteModelsSearch.trim().toLowerCase();
              const filteredRemote = q
                ? remoteModels.filter(
                    (m) =>
                      m.id.toLowerCase().includes(q) ||
                      (m.name && m.name.toLowerCase().includes(q))
                  )
                : remoteModels;
              const addedIds = new Set(modelsList.map((m) => m.id));
              const unaddedFiltered = filteredRemote.filter((m) => !addedIds.has(m.id));
              return (
                <div className="pi-remote-models-box">
                  <div className="pi-remote-models-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ fontWeight: 600, fontSize: 12.5, color: '#1a1d24' }}>
                        远程模型列表
                      </span>
                      {!fetchingRemoteModels && !remoteModelsError && (
                        <span style={{ fontSize: 11.8, color: '#8b92a1' }}>
                          共 {remoteModels.length} 个
                          {q ? `（匹配 ${filteredRemote.length} 个）` : ''}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {unaddedFiltered.length > 0 && !fetchingRemoteModels && (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 9px', fontSize: 11.8 }}
                          onClick={() => handleAddManyFetchedModels(targetId, unaddedFiltered)}
                        >
                          <Plus size={12} />
                          <span>
                            {q
                              ? `添加筛选结果 (${unaddedFiltered.length})`
                              : `全部添加 (${unaddedFiltered.length})`}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn-sm"
                        onClick={() => setRemoteModelsOpen(false)}
                        title="收起列表"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>

                  {fetchingRemoteModels ? (
                    <div className="pi-remote-models-status">
                      正在向 {provider.baseUrl} 请求模型列表…
                    </div>
                  ) : remoteModelsError ? (
                    <div className="pi-remote-models-error">{remoteModelsError}</div>
                  ) : (
                    <>
                      {remoteModels.length > 6 && (
                        <div className="pi-remote-models-search">
                          <Search size={13} color="#9ca3af" />
                          <input
                            value={remoteModelsSearch}
                            onChange={(e) => setRemoteModelsSearch(e.target.value)}
                            placeholder="搜索模型 ID 或名称…"
                          />
                          {remoteModelsSearch && (
                            <button
                              type="button"
                              className="icon-btn-sm"
                              style={{ width: 18, height: 18 }}
                              onClick={() => setRemoteModelsSearch('')}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      )}

                      <div className="pi-remote-models-list">
                        {filteredRemote.length === 0 ? (
                          <div className="pi-remote-models-status">没有匹配的模型</div>
                        ) : (
                          filteredRemote.map((rm) => {
                            const isAdded = addedIds.has(rm.id);
                            return (
                              <div className="pi-remote-model-row" key={rm.id}>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div className="pi-remote-model-id">
                                    <span>{rm.id}</span>
                                    {rm.name && rm.name !== rm.id && (
                                      <span className="pi-remote-model-name">{rm.name}</span>
                                    )}
                                  </div>
                                  {rm.contextWindow && (
                                    <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 1 }}>
                                      上下文 {rm.contextWindow.toLocaleString()}
                                      {rm.maxTokens
                                        ? ` · 最大输出 ${rm.maxTokens.toLocaleString()}`
                                        : ''}
                                    </div>
                                  )}
                                </div>
                                {isAdded ? (
                                  <span className="pi-remote-model-added">
                                    <Check size={12} color="#16a34a" />
                                    已添加
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn"
                                    style={{ padding: '3px 9px', fontSize: 11.8 }}
                                    onClick={() => handleAddFetchedModel(targetId, rm)}
                                  >
                                    <Plus size={12} />
                                    <span>添加</span>
                                  </button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            {manualModelFormOpen && (
              <div className="pi-manual-model-drawer">
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 10, color: '#1a1d24' }}>
                  手动添加模型
                </div>
                <div className="pi-form-grid">
                  <div>
                    <label className="pi-field-label">模型 ID *</label>
                    <input
                      className="input-field"
                      placeholder="如 deepseek-reasoner、gpt-4.1"
                      value={newModelId}
                      onChange={(e) => setNewModelId(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="pi-field-label">显示名称（可选）</label>
                    <input
                      className="input-field"
                      placeholder="留空默认使用模型 ID"
                      value={newModelName}
                      onChange={(e) => setNewModelName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="pi-field-label">上下文窗口（Context）</label>
                    <input
                      className="input-field"
                      placeholder="默认 128000"
                      value={newModelCtx}
                      onChange={(e) => setNewModelCtx(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="pi-field-label">最大输出（Max Tokens）</label>
                    <input
                      className="input-field"
                      placeholder="默认 16384"
                      value={newModelMaxOut}
                      onChange={(e) => setNewModelMaxOut(e.target.value)}
                    />
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: 10,
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', gap: 16, fontSize: 12.5, color: '#4b5563' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <input
                        type="checkbox"
                        checked={newModelReasoning}
                        onChange={(e) => setNewModelReasoning(e.target.checked)}
                      />
                      <span>支持推理思考</span>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <input
                        type="checkbox"
                        checked={newModelVision}
                        onChange={(e) => setNewModelVision(e.target.checked)}
                      />
                      <span>支持图片输入</span>
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: 7 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setManualModelFormOpen(false)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn btn-blue"
                      disabled={!newModelId.trim() || saving}
                      onClick={() => handleAddManualModel(targetId)}
                    >
                      <Plus size={13} />
                      <span>确认添加</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {modelsList.length === 0 ? (
              !remoteModelsOpen && !manualModelFormOpen && (
                <div className="pi-empty-card" style={{ padding: '14px 16px' }}>
                  尚未添加模型。填写上方 Base URL 与 API Key 后，点击 <b>「获取模型列表」</b> 即可一键挑选导入，或点 <b>「手动添加」</b>。
                </div>
              )
            ) : (
              <div className="pi-added-models-list">
                {modelsList.map((m) => {
                  const hasVision = (m.input ?? ['text']).includes('image');
                  const resultKey = `${targetId}:${m.id}`;
                  const testRes = modelTestResults[resultKey];
                  const isTestingThis = testingModelKey === resultKey;
                  return (
                    <div key={m.id} className="pi-added-model-row">
                      <div className="pi-added-model-main">
                        <div className="pi-added-model-info">
                          <div className="pi-added-model-title">
                            <span className="pi-added-model-name">{m.name || m.id}</span>
                            {m.name && m.name !== m.id && (
                              <code className="pi-added-model-id">{m.id}</code>
                            )}
                          </div>
                          <div className="pi-model-meta-limits">
                            上下文 {(m.contextWindow ?? 128000).toLocaleString()} · 最大输出{' '}
                            {(m.maxTokens ?? 16384).toLocaleString()}
                          </div>
                        </div>

                        <div className="pi-added-model-controls">
                          <div className="pi-model-cap-group">
                            <button
                              type="button"
                              className={`pi-cap-toggle ${m.reasoning ? 'on' : ''}`}
                              onClick={() => handleToggleModelCapability(targetId, m.id, 'reasoning')}
                              title={
                                m.reasoning
                                  ? '已开启推理思考（支持切换推理等级），点击关闭'
                                  : '当前未开启推理思考，点击开启以启用推理等级切换'
                              }
                            >
                              {m.reasoning ? <Check size={11} strokeWidth={2.3} /> : null}
                              <span>推理</span>
                            </button>
                            <button
                              type="button"
                              className={`pi-cap-toggle ${hasVision ? 'on' : ''}`}
                              onClick={() => handleToggleModelCapability(targetId, m.id, 'vision')}
                              title={hasVision ? '已支持图片输入，点击关闭' : '点击开启图片输入'}
                            >
                              {hasVision ? <Check size={11} strokeWidth={2.3} /> : null}
                              <span>图片</span>
                            </button>
                          </div>

                          <span className="pi-model-ctrl-divider" aria-hidden="true" />

                          <div className="pi-added-model-actions">
                            <button
                              type="button"
                              className={`pi-model-test-btn${
                                isTestingThis
                                  ? ' is-testing'
                                  : testRes?.ok
                                    ? ' is-ok'
                                    : testRes && !testRes.ok
                                      ? ' is-err'
                                      : ''
                              }`}
                              disabled={Boolean(testingModelKey)}
                              onClick={() => void handleTestModel(targetId, m.id)}
                              title={
                                testRes?.ok
                                  ? `接口可用${testRes.latencyMs ? `（${testRes.latencyMs}ms）` : ''}，点击重新测试`
                                  : '发送最小测试请求，验证该模型 ID 能否正常对话调用'
                              }
                            >
                              {isTestingThis ? (
                                <RefreshCw size={12} className="spin" />
                              ) : testRes?.ok ? (
                                <Check size={12} strokeWidth={2.2} />
                              ) : testRes && !testRes.ok ? (
                                <AlertCircle size={12} />
                              ) : (
                                <Zap size={12} />
                              )}
                              <span>
                                {isTestingThis
                                  ? '测试中'
                                  : testRes?.ok
                                    ? testRes.latencyMs
                                      ? `${testRes.latencyMs}ms`
                                      : '可用'
                                    : testRes && !testRes.ok
                                      ? '重试'
                                      : '测试'}
                              </span>
                            </button>

                            <button
                              type="button"
                              className="pi-model-del-btn"
                              onClick={() => handleRemoveModelFromProvider(targetId, m.id)}
                              title="删除模型"
                              aria-label={`删除模型 ${m.name || m.id}`}
                            >
                              <Trash2 size={13.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {testRes && (!testRes.ok || testRes.hint) && (
                        <div className={`pi-model-test-note${testRes.ok ? ' is-hint' : ' is-err'}`}>
                          {!testRes.ok && (
                            <div className="pi-model-test-note-main">
                              <AlertCircle size={12.5} />
                              <span>测试失败：{testRes.error || '无法连通'}</span>
                            </div>
                          )}
                          {testRes.hint && (
                            <div className="pi-model-test-note-hint">{testRes.hint}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Unified Single Footer */}
          <div className="pi-step-footer">
            <span className="pi-step-status-hint">
              {isNew
                ? '点击「保存并启用」后将自动加载模型，无需重启应用'
                : modelsDirty
                  ? '有未保存修改，点击保存后立即自动生效'
                  : '配置已同步生效，无需重启'}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isNew ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setDraftNewProvider(null);
                      setExpandedProviderId(null);
                      resetTransientModelPanels();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-blue"
                    disabled={saving || !provider.name?.trim()}
                    onClick={handleSaveDraftNewProvider}
                  >
                    <Save size={13} />
                    <span>{saving ? '保存中…' : '保存并启用'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-blue"
                  disabled={saving}
                  onClick={() => handleSaveExistingProvider(targetId)}
                >
                  <Save size={13} />
                  <span>{saving ? '保存并加载中…' : '保存配置'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const codemodeEnabled = Array.isArray(piSettingsDoc.defaultTools)
    ? piSettingsDoc.defaultTools.includes('+codemode') ||
      piSettingsDoc.defaultTools.includes('codemode')
    : false;

  return (
    <div className="pi-config-root">
      {/* Top Header Bar (matches PiDeck + Codex clean white style) */}
      <div className="pi-config-header">
        <div className="pi-config-header-title-wrap">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="codex-settings-h1" style={{ fontSize: 22 }}>
              Pi 配置管理
            </h1>
            <span className="sidebar-brand-pill">本机环境</span>
          </div>
          <div style={{ fontSize: 12.2, color: '#8b92a1', marginTop: 4, lineHeight: 1.5 }}>
            模型、凭据、OAuth 订阅登录、信任、MCP 与 JSON 源文件均可直接管理 ·{' '}
            <button
              type="button"
              className="pi-config-path-link"
              onClick={() => window.piDesktop?.openPiAgentDir()}
              title="点击在资源管理器中打开配置目录"
            >
              {agentDir || '~/.pi/agent'}
            </button>
          </div>
        </div>
      </div>

      {/* Body: Left Sub-Nav (模型 / 认证 / OAuth登录 / 设置 / 信任 / MCP / 源文件) + Right Workspace */}
      <div className="pi-config-body">
        <div className="pi-config-subnav">
          <div className="settings-nav-group-label" style={{ paddingLeft: 8 }}>
            配置文件
          </div>
          {(
            [
              { id: 'models', label: '模型', icon: Cpu, badge: providerIds.length || undefined },
              {
                id: 'auth',
                label: '认证',
                icon: KeyRound,
                badge: Object.keys(authDoc).length || undefined,
              },
              { id: 'oauth', label: 'OAuth 登录', icon: LogIn },
              {
                id: 'engines',
                label: '智能体提供方',
                icon: Terminal,
                badge: enabledCliProviderCount || undefined,
              },
              { id: 'settings', label: '设置', icon: SlidersHorizontal },
              { id: 'trust', label: '信任', icon: ShieldCheck },
              {
                id: 'mcp',
                label: 'MCP',
                icon: Zap,
                badge: Object.keys(mcpDoc.mcpServers).length || undefined,
              },
              { id: 'source', label: '源文件', icon: FileCode2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`pi-config-subnav-item ${subTab === item.id ? 'active' : ''}`}
                onClick={() => setSubTab(item.id)}
              >
                <Icon size={15} strokeWidth={1.75} />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {'badge' in item && item.badge ? (
                  <span className="pi-config-count">{item.badge}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="pi-config-content">
          {/* ============ 1. 模型（对话模型 / 生图模型 / 生视频模型） ============ */}
          {subTab === 'models' && (
            <>
              <div className="pi-model-category-tabs-wrap">
                <div className="pi-model-category-tabs">
                  {(
                    [
                      { id: 'chat', label: '对话模型', icon: Cpu, count: providerIds.length },
                      {
                        id: 'image',
                        label: '生图模型 (@image)',
                        icon: ImageIcon,
                        count: (settings.mediaModels ?? []).filter((m) => m.kind === 'image').length,
                      },
                      {
                        id: 'video',
                        label: '生视频模型 (@video)',
                        icon: VideoIcon,
                        count: (settings.mediaModels ?? []).filter((m) => m.kind === 'video').length,
                      },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = modelCategory === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`pi-model-category-tab${active ? ' active' : ''}`}
                        onClick={() => setModelCategory(tab.id)}
                      >
                        <Icon size={13.5} />
                        <span>{tab.label}</span>
                        {tab.count > 0 && (
                          <span className="pi-model-category-count">
                            {tab.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {modelCategory === 'image' ? (
                <MediaModelsManager
                  key="image"
                  kind="image"
                  settings={settings}
                  chatProviders={savedChatProviders}
                  onSaveAppSettings={onSaveAppSettings}
                  onNotify={onNotify}
                />
              ) : modelCategory === 'video' ? (
                <MediaModelsManager
                  key="video"
                  kind="video"
                  settings={settings}
                  chatProviders={savedChatProviders}
                  onSaveAppSettings={onSaveAppSettings}
                  onNotify={onNotify}
                />
              ) : (
            <div className="pi-config-panel">
              <div className="pi-config-panel-head provider-toolbar">
                <div className="pi-config-panel-title">模型提供商</div>
                <div className="provider-actions">
                  <button type="button" className="btn" aria-expanded={discoveryOpen}
                    aria-controls={discoveryOpen ? 'model-discovery' : undefined}
                    onClick={() => setDiscoveryOpen(open => !open)}>
                    <Radar size={15} /> 发现模型
                    <ChevronDown size={13} />
                  </button>
                  <button type="button" className="btn btn-primary" onClick={handleStartNewProvider}>
                    <Plus size={14} /> 新增提供商
                  </button>
                </div>
              </div>
              {discoveryOpen && (
                <ModelDiscovery
                  settings={settings}
                  existingBaseUrls={Object.values(modelsDoc.providers).map((p) => p.baseUrl || '')}
                  onSave={onSaveAppSettings}
                  onScan={scanLocal}
                  onConnect={importServer}
                />
              )}

              <div className="pi-acc-list">
                {/* Inline New Provider Accordion Card */}
                {draftNewProvider && (
                  <div className="pi-acc-item expanded is-new">
                    <div
                      className="pi-acc-header"
                      onClick={() =>
                        setExpandedProviderId((prev) => (prev === '__new__' ? null : '__new__'))
                      }
                    >
                      <div className="pi-acc-header-left">
                        <GripVertical size={14} className="pi-acc-grip" />
                        <span className="pi-acc-name">
                          {draftNewProvider.name?.trim() || '新建提供商'}
                        </span>
                        <span className="pi-acc-badge new">新建中</span>
                        <span className="pi-acc-badge">
                          {(draftNewProvider.models ?? []).length} 模型
                        </span>
                      </div>
                      <div className="pi-acc-header-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="pi-acc-action-btn danger"
                          onClick={() => {
                            setDraftNewProvider(null);
                            setExpandedProviderId(null);
                            resetTransientModelPanels();
                          }}
                          title="取消新建"
                        >
                          <Trash2 size={14} />
                        </button>
                        <button
                          type="button"
                          className="pi-acc-action-btn"
                          onClick={() =>
                            setExpandedProviderId((prev) => (prev === '__new__' ? null : '__new__'))
                          }
                          title={expandedProviderId === '__new__' ? '收起' : '展开'}
                        >
                          {expandedProviderId === '__new__' ? (
                            <ChevronDown size={15} />
                          ) : (
                            <ChevronRight size={15} />
                          )}
                        </button>
                      </div>
                    </div>

                    {expandedProviderId === '__new__' &&
                      renderProviderAccordionBody('__new__', draftNewProvider, true)}
                  </div>
                )}

                {/* Existing Providers Accordion Rows */}
                {providerIds.length === 0 && !draftNewProvider ? (
                  <div className="pi-empty-card">
                    当前还没有自定义提供商。点击右上角 <b>「+ 新增提供商」</b>，即可在同一张卡片中填写地址、Key 并一键获取模型列表。
                  </div>
                ) : (
                  providerIds.map((pid) => {
                    const p = modelsDoc.providers[pid];
                    const isExpanded = expandedProviderId === pid;
                    const modelCount = (p.models ?? []).length;
                    return (
                      <div
                        key={pid}
                        className={`pi-acc-item ${isExpanded ? 'expanded' : ''}`}
                      >
                        <div
                          className="pi-acc-header"
                          onClick={() => handleToggleExpandProvider(pid)}
                        >
                          <div className="pi-acc-header-left">
                            <GripVertical size={14} className="pi-acc-grip" />
                            <span className="pi-acc-name">{p.name || pid}</span>
                            <span className={`pi-acc-badge ${modelCount === 0 ? 'warn' : ''}`}>
                              {modelCount > 0 ? `${modelCount} 模型` : '未添加模型'}
                            </span>
                            {isExpanded && modelsDirty && (
                              <span className="pi-dirty-pill">未保存</span>
                            )}
                          </div>

                          <div
                            className="pi-acc-header-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="pi-acc-action-btn"
                              onClick={() => handleFetchRemoteModels(pid)}
                              title="展开并获取模型列表"
                            >
                              <RefreshCw
                                size={14}
                                className={
                                  fetchingRemoteModels && expandedProviderId === pid ? 'spin' : ''
                                }
                              />
                            </button>
                            <button
                              type="button"
                              className="pi-acc-action-btn"
                              onClick={() => handleDuplicateProvider(pid)}
                              title="复制此提供商配置"
                            >
                              <Copy size={14} />
                            </button>
                            <button
                              type="button"
                              className="pi-acc-action-btn danger"
                              onClick={() => handleDeleteProvider(pid)}
                              title="删除提供商"
                            >
                              <Trash2 size={14} />
                            </button>
                            <button
                              type="button"
                              className="pi-acc-action-btn"
                              onClick={() => handleToggleExpandProvider(pid)}
                              title={isExpanded ? '收起配置' : '展开配置'}
                            >
                              {isExpanded ? (
                                <ChevronDown size={15} />
                              ) : (
                                <ChevronRight size={15} />
                              )}
                            </button>
                          </div>
                        </div>

                        {isExpanded && renderProviderAccordionBody(pid, p, false)}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
              )}
            </>
          )}

          {/* ============ 2. 认证 (API Key 凭据 auth.json) ============ */}
          {subTab === 'auth' && (
            <div className="pi-config-panel">
              <div className="pi-config-panel-head">
                <div>
                  <div className="pi-config-panel-title">API Key 认证与凭据（auth.json）</div>
                  <div className="pi-config-panel-desc">
                    集中管理各个模型服务商的 API Key（也支持填写 <code>!command</code> 从密钥管理器动态读取）。
                  </div>
                </div>
              </div>

              <div className="pi-form-card" style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>
                  添加或更新提供商 API Key
                </div>
                <div className="pi-auth-add-row">
                  <input
                    className="input-field"
                    style={{ flex: '0 1 180px', minWidth: 140 }}
                    list="common-pi-providers"
                    placeholder="提供商 ID"
                    value={authProviderInput}
                    onChange={(e) => setAuthProviderInput(e.target.value)}
                  />
                  <datalist id="common-pi-providers">
                    {COMMON_API_KEY_PROVIDERS.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                  <input
                    className="input-field"
                    style={{ flex: '1 1 220px', minWidth: 180 }}
                    type="password"
                    placeholder="粘贴你的 API Key (sk-...)"
                    value={authKeyInput}
                    onChange={(e) => setAuthKeyInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveApiKey();
                    }}
                  />
                  <button className="btn btn-blue" onClick={handleSaveApiKey}>
                    <Save size={13} />
                    <span>保存 Key</span>
                  </button>
                </div>
              </div>

              <div className="codex-settings-section-title">已存储凭据（{Object.keys(authDoc).length}）</div>
              {Object.keys(authDoc).length === 0 ? (
                <div className="pi-empty-card" style={{ marginTop: 12 }}>
                  当前 <code>auth.json</code> 中尚无已保存凭据。你可以在上方添加 API Key，或前往左侧「OAuth 登录」通过订阅账号授权。
                </div>
              ) : (
                <div>
                  {Object.entries(authDoc).map(([pid, cred]) => {
                    const isOAuth = cred?.type === 'oauth' || Boolean(cred?.access || cred?.refresh);
                    const rawKey = typeof cred?.key === 'string' ? cred.key : '';
                    const shown = Boolean(revealedKeys[pid]);
                    return (
                      <div className="codex-setting-row" key={pid}>
                        <div className="codex-setting-meta">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="codex-setting-title">{pid}</span>
                            <span className="sidebar-brand-pill">
                              {isOAuth ? 'OAuth 订阅' : 'API Key'}
                            </span>
                          </div>
                          <div className="codex-setting-desc" style={{ fontFamily: 'var(--font-mono)' }}>
                            {isOAuth
                              ? cred?.expires
                                ? `已授权 · 令牌有效期至 ${new Date(cred.expires).toLocaleString()}`
                                : '已通过 OAuth 授权登录'
                              : shown
                                ? rawKey
                                : maskSecret(rawKey)}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {!isOAuth && rawKey && (
                            <button
                              className="icon-btn-sm"
                              onClick={() =>
                                setRevealedKeys((prev) => ({ ...prev, [pid]: !prev[pid] }))
                              }
                              title={shown ? '隐藏' : '显示明文'}
                            >
                              {shown ? <EyeOff size={14} /> : <Eye size={14} />}
                            </button>
                          )}
                          <button
                            className="btn btn-danger"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            onClick={() => handleDeleteCredential(pid)}
                          >
                            <Trash2 size={12} />
                            <span>移除</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============ 3. OAuth 订阅登录 ============ */}
          {subTab === 'oauth' && (
            <div className="pi-config-panel">
              <div className="pi-config-panel-head">
                <div>
                  <div className="pi-config-panel-title">OAuth 订阅账号登录</div>
                  <div className="pi-config-panel-desc">
                    直接使用你的 ChatGPT Plus/Pro、Claude Pro/Max、GitHub Copilot、Kimi 等订阅账号在浏览器中完成授权，登录成功后自动写入凭据并同步状态。
                  </div>
                </div>
              </div>

              {oauthFlow && (
                <div
                  className="pi-form-card"
                  style={{
                    marginBottom: 14,
                    borderColor: oauthFlow.status === 'error' ? '#fecaca' : '#bfdbfe',
                    background: oauthFlow.status === 'error' ? '#fef2f2' : '#f8fbff',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                      {oauthFlow.status === 'error' ? (
                        <AlertCircle size={15} color="#dc2626" />
                      ) : (
                        <RefreshCw size={14} color="#2563eb" className="spin" />
                      )}
                      <span>
                        {oauthFlow.status === 'error'
                          ? `${oauthFlow.provider} 登录失败`
                          : oauthFlow.status === 'starting'
                            ? `正在准备 ${oauthFlow.provider} 浏览器授权…`
                            : `正在等待 ${oauthFlow.provider} 浏览器授权完成…`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '3px 9px', fontSize: 12 }}
                      onClick={() => void handleCancelOAuthLogin()}
                    >
                      <X size={12} />
                      <span>{oauthFlow.status === 'error' ? '关闭' : '取消'}</span>
                    </button>
                  </div>

                  {oauthFlow.error && (
                    <div style={{ marginTop: 8, fontSize: 12.2, color: '#b91c1c', wordBreak: 'break-word' }}>
                      {localizeOAuthText(oauthFlow.error)}
                    </div>
                  )}

                  {oauthFlow.userCode && (
                    <div
                      style={{
                        marginTop: 10,
                        padding: '8px 12px',
                        borderRadius: 8,
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-focus)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>请在打开的网页中输入设备验证码：</div>
                        <code style={{ fontSize: 16, fontWeight: 700, letterSpacing: 1.5, color: '#1e3a8a' }}>
                          {oauthFlow.userCode}
                        </code>
                      </div>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => {
                          void navigator.clipboard.writeText(oauthFlow.userCode!).catch(() => {});
                          onNotify('已复制设备验证码');
                        }}
                      >
                        <Copy size={12} />
                        <span>复制验证码</span>
                      </button>
                    </div>
                  )}

                  {oauthFlow.instructions && (
                    <div style={{ marginTop: 8, fontSize: 12.2, color: '#475569', whiteSpace: 'pre-wrap' }}>
                      {localizeOAuthText(oauthFlow.instructions)}
                    </div>
                  )}

                  {oauthFlow.info && (
                    <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>
                      {localizeOAuthText(oauthFlow.info)}
                    </div>
                  )}

                  {oauthFlow.authUrl && oauthFlow.status !== 'error' && (
                    <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-blue"
                        style={{ padding: '4px 11px', fontSize: 12 }}
                        onClick={() => void window.piDesktop?.openExternalUrl(oauthFlow.authUrl!)}
                      >
                        <ExternalLink size={12} />
                        <span>重新打开授权网页</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => {
                          void navigator.clipboard.writeText(oauthFlow.authUrl!).catch(() => {});
                          onNotify('已复制授权链接');
                        }}
                      >
                        <Copy size={12} />
                        <span>复制链接</span>
                      </button>
                    </div>
                  )}

                  {oauthFlow.prompt && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: 12.2, fontWeight: 500, marginBottom: 6, color: '#1e293b' }}>
                        {localizeOAuthText(oauthFlow.prompt.message)}
                      </div>
                      {oauthFlow.prompt.promptType === 'select' && oauthFlow.prompt.options ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {oauthFlow.prompt.options.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className="btn"
                              style={{ padding: '5px 11px', fontSize: 12 }}
                              onClick={() => void handleSubmitOAuthPrompt(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <input
                            type={oauthFlow.prompt.promptType === 'secret' ? 'password' : 'text'}
                            className="input-field"
                            style={{ flex: 1 }}
                            placeholder={localizeOAuthPlaceholder(oauthFlow.prompt.placeholder)}
                            value={oauthPromptDraft}
                            onChange={(e) => setOauthPromptDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSubmitOAuthPrompt();
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!oauthPromptDraft.trim() && !/blank for github\.com|留空/i.test(oauthFlow.prompt.message)}
                            onClick={() => void handleSubmitOAuthPrompt()}
                          >
                            <span>提交</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="pi-oauth-grid">
                {OAUTH_PROVIDERS.map((p) => {
                  const cred = authDoc[p.id];
                  const loggedIn = Boolean(cred);
                  return (
                    <div className="pi-oauth-card" key={p.id}>
                      <div className="pi-oauth-card-head">
                        <div className="pi-oauth-card-title">
                          {p.name}
                        </div>
                        {loggedIn ? (
                          <span className="pi-status-pill ok">
                            <CheckCircle2 size={12} />
                            <span>已登录</span>
                          </span>
                        ) : (
                          <span className="sidebar-brand-pill">{p.badge}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.2, color: '#64748b', lineHeight: 1.5, flex: 1 }}>
                        {p.desc}
                      </div>
                      <div className="pi-oauth-card-foot">
                        <code style={{ fontSize: 11.5, color: '#8b92a1', minWidth: 0 }}>{p.id}</code>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                          {loggedIn && (
                            <button
                              className="btn btn-danger"
                              style={{ padding: '4px 9px', fontSize: 12 }}
                              onClick={() => handleDeleteCredential(p.id)}
                            >
                              <LogOut size={12} />
                              <span>退出</span>
                            </button>
                          )}
                          <button
                            className={`btn ${loggedIn ? '' : 'btn-blue'}`}
                            style={{ padding: '4px 11px', fontSize: 12 }}
                            onClick={() => handleOAuthLogin(p.id)}
                          >
                            <ExternalLink size={12} />
                            <span>{loggedIn ? '重新登录' : '订阅登录'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pi-form-card" style={{ marginTop: 16 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                  其他提供商 OAuth 登录（运行 <code>pi auth login &lt;provider&gt;</code>）
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <input
                    className="input-field"
                    style={{ flex: '1 1 220px', minWidth: 180 }}
                    placeholder="输入自定义提供商 ID，例如 meta 或自定义 Radius 网关 ID"
                    value={customOAuthProvider}
                    onChange={(e) => setCustomOAuthProvider(e.target.value)}
                  />
                  <button
                    className="btn btn-primary"
                    disabled={!customOAuthProvider.trim()}
                    onClick={() => handleOAuthLogin(customOAuthProvider.trim())}
                  >
                    <LogIn size={13} />
                    <span>发起登录</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============ 3.5 智能体提供方 (Pi / Codex / Antigravity / Claude / ACP Registry) ============ */}
          {subTab === 'engines' && (
            <AgentProvidersPanel
              settings={settings}
              onSaveAppSettings={onSaveAppSettings}
              onNotify={onNotify}
              onOpenPiOAuth={() => setSubTab('oauth')}
            />
          )}

          {/* ============ 4. 设置 (settings.json + 桌面 CLI 选项) ============ */}
          {subTab === 'settings' && (
            <div className="pi-config-panel">
              <div className="codex-settings-section">
                <div className="codex-settings-section-title">Pi 核心参数（settings.json）</div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">默认模型提供商（defaultProvider）</div>
                    <div className="codex-setting-desc">如 anthropic、openai-codex、deepseek 或你的自定义提供商 ID</div>
                  </div>
                  <div className="codex-setting-control">
                    <input
                      className="input-field"
                      style={{ width: 210, maxWidth: '100%', padding: '6px 10px' }}
                      placeholder="跟随默认"
                      defaultValue={String(piSettingsDoc.defaultProvider ?? '')}
                      key={`dp-${piSettingsDoc.defaultProvider ?? ''}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== String(piSettingsDoc.defaultProvider ?? '')) {
                          updatePiSettingField({ defaultProvider: v });
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">默认模型（defaultModel）</div>
                    <div className="codex-setting-desc">新会话默认选中的模型 ID</div>
                  </div>
                  <div className="codex-setting-control">
                    <input
                      className="input-field"
                      style={{ width: 210, maxWidth: '100%', padding: '6px 10px' }}
                      placeholder="跟随默认"
                      defaultValue={String(piSettingsDoc.defaultModel ?? '')}
                      key={`dm-${piSettingsDoc.defaultModel ?? ''}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== String(piSettingsDoc.defaultModel ?? '')) {
                          updatePiSettingField({ defaultModel: v });
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">默认思考强度（defaultThinkingLevel）</div>
                    <div className="codex-setting-desc">推理模型默认使用的思考深度</div>
                  </div>
                  <div className="codex-setting-control">
                    <select
                      className="codex-inline-select"
                      value={String(piSettingsDoc.defaultThinkingLevel ?? '')}
                      onChange={(e) => updatePiSettingField({ defaultThinkingLevel: e.target.value })}
                    >
                      <option value="">跟随模型默认</option>
                      <option value="off">关闭 (off)</option>
                      <option value="minimal">极简 (minimal)</option>
                      <option value="low">低 (low)</option>
                      <option value="medium">中 (medium)</option>
                      <option value="high">高 (high)</option>
                      <option value="xhigh">极高 (xhigh)</option>
                      <option value="max">最大 (max)</option>
                    </select>
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">HTTP 代理（httpProxy）</div>
                    <div className="codex-setting-desc">如 http://127.0.0.1:7890，留空则直连或跟随环境变量</div>
                  </div>
                  <div className="codex-setting-control">
                    <input
                      className="input-field"
                      style={{ width: 210, maxWidth: '100%', padding: '6px 10px' }}
                      placeholder="http://127.0.0.1:7890"
                      defaultValue={String(piSettingsDoc.httpProxy ?? '')}
                      key={`hp-${piSettingsDoc.httpProxy ?? ''}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== String(piSettingsDoc.httpProxy ?? '')) {
                          updatePiSettingField({ httpProxy: v });
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">启用 Codemode 脚本编排工具（+codemode）</div>
                    <div className="codex-setting-desc">允许 Pi 在 QuickJS 沙箱中并行编排多个工具调用</div>
                  </div>
                  <div className="codex-setting-control">
                    <button
                      className={`switch ${codemodeEnabled ? 'on' : ''}`}
                      onClick={() => {
                        const cur: string[] = Array.isArray(piSettingsDoc.defaultTools)
                          ? [...piSettingsDoc.defaultTools]
                          : [];
                        const cleaned = cur.filter((x) => x !== '+codemode' && x !== 'codemode');
                        if (!codemodeEnabled) cleaned.push('+codemode');
                        updatePiSettingField({
                          defaultTools: cleaned.length > 0 ? cleaned : undefined,
                        });
                      }}
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="codex-settings-section">
                <div className="codex-settings-section-title">桌面端启动选项</div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">自定义 Pi 路径</div>
                    <div className="codex-setting-desc">留空自动探测本机全局 pi</div>
                  </div>
                  <div className="codex-setting-control" style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input-field"
                      style={{ width: 210, maxWidth: '100%', padding: '6px 10px' }}
                      placeholder="自动检测"
                      value={piBinaryDraft}
                      onChange={(e) => setPiBinaryDraft(e.target.value)}
                      onBlur={() => {
                        if (piBinaryDraft.trim() !== settings.piBinaryPath) {
                          onSaveAppSettings({ piBinaryPath: piBinaryDraft.trim() });
                        }
                      }}
                    />
                  </div>
                </div>

                {[
                  {
                    key: 'disableContextFiles' as const,
                    title: '禁用项目上下文文件发现（--no-context-files）',
                    desc: '忽略目录中的 AGENTS.md 与 CLAUDE.md',
                  },
                  {
                    key: 'disableMcp' as const,
                    title: '禁用内置 MCP 连接（--no-mcp）',
                    desc: '启动会话时不连接任何 MCP 服务器',
                  },
                  {
                    key: 'disableExtensions' as const,
                    title: '禁用外部扩展（--no-extensions）',
                    desc: '以纯净核心模式启动 Pi',
                  },
                ].map((opt) => (
                  <div className="codex-setting-row" key={opt.key}>
                    <div className="codex-setting-meta">
                      <div className="codex-setting-title">{opt.title}</div>
                      <div className="codex-setting-desc">{opt.desc}</div>
                    </div>
                    <div className="codex-setting-control">
                      <button
                        className={`switch ${settings[opt.key] ? 'on' : ''}`}
                        onClick={() => onSaveAppSettings({ [opt.key]: !settings[opt.key] })}
                      >
                        <span className="switch-thumb" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ============ 5. 信任 (project-trust.json) ============ */}
          {subTab === 'trust' && (
            <div className="pi-config-panel">
              <div className="pi-config-panel-head">
                <div>
                  <div className="pi-config-panel-title">项目信任记录（project-trust.json）</div>
                  <div className="pi-config-panel-desc">
                    管理已授予项目级配置（.pi/mcp.json、扩展等）信任的本地目录。
                  </div>
                </div>
              </div>
              {trustEntries.length === 0 ? (
                <div className="pi-empty-card">当前暂无已记录的信任目录。</div>
              ) : (
                <div>
                  {trustEntries.map(([projPath, info]) => (
                    <div className="codex-setting-row" key={projPath}>
                      <div className="codex-setting-meta">
                        <div className="codex-setting-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 12.8 }}>
                          {projPath}
                        </div>
                        <div className="codex-setting-desc">
                          状态：{typeof info === 'object' ? JSON.stringify(info) : String(info)}
                        </div>
                      </div>
                      <button
                        className="btn btn-danger"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => handleRemoveTrust(projPath)}
                      >
                        撤销信任
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ============ 6. MCP (mcp.json) ============ */}
          {subTab === 'mcp' && (
            <div className="pi-config-panel">
              <div className="pi-config-panel-head">
                <div>
                  <div className="pi-config-panel-title">MCP 服务器管理（mcp.json）</div>
                  <div className="pi-config-panel-desc">
                    配置本地 stdio 或远程 Streamable HTTP MCP 服务器，让 Pi 调用外部工具与数据源。
                  </div>
                </div>
                <button className="btn btn-primary" onClick={() => setAddingMcp((v) => !v)}>
                  <Plus size={14} />
                  <span>新增 MCP</span>
                </button>
              </div>

              {addingMcp && (
                <div className="pi-form-card" style={{ marginBottom: 14 }}>
                  <div className="pi-form-grid">
                    <div>
                      <label className="pi-field-label">服务器名称 *</label>
                      <input
                        className="input-field"
                        placeholder="如 filesystem 或 docs"
                        value={mcpName}
                        onChange={(e) => setMcpName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="pi-field-label">连接方式</label>
                      <select
                        className="select-field"
                        value={mcpKind}
                        onChange={(e) => setMcpKind(e.target.value as 'stdio' | 'http')}
                      >
                        <option value="stdio">本地命令 (stdio)</option>
                        <option value="http">远程地址 (Streamable HTTP)</option>
                      </select>
                    </div>
                    {mcpKind === 'stdio' ? (
                      <>
                        <div>
                          <label className="pi-field-label">可执行命令 (command)</label>
                          <input
                            className="input-field"
                            value={mcpCommand}
                            onChange={(e) => setMcpCommand(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="pi-field-label">参数（空格分隔）</label>
                          <input
                            className="input-field"
                            value={mcpArgs}
                            onChange={(e) => setMcpArgs(e.target.value)}
                          />
                        </div>
                      </>
                    ) : (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label className="pi-field-label">服务器 URL</label>
                        <input
                          className="input-field"
                          placeholder="https://example.com/mcp"
                          value={mcpUrl}
                          onChange={(e) => setMcpUrl(e.target.value)}
                        />
                      </div>
                    )}
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label className="pi-field-label">功能描述（可选）</label>
                      <input
                        className="input-field"
                        placeholder="一句话描述该 MCP 提供的能力"
                        value={mcpDesc}
                        onChange={(e) => setMcpDesc(e.target.value)}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                    <button className="btn" onClick={() => setAddingMcp(false)}>
                      取消
                    </button>
                    <button className="btn btn-blue" onClick={handleAddMcpServer}>
                      添加到 mcp.json
                    </button>
                  </div>
                </div>
              )}

              {Object.keys(mcpDoc.mcpServers).length === 0 ? (
                <div className="pi-empty-card">
                  当前 <code>mcp.json</code> 中还没有 MCP 服务器。点击右上角「新增 MCP」或切换到「源文件」直接编辑 JSON。
                </div>
              ) : (
                <div>
                  {Object.entries(mcpDoc.mcpServers).map(([name, cfg]) => {
                    const enabled = cfg?.enabled !== false;
                    const summary = cfg?.url
                      ? `HTTP · ${cfg.url}`
                      : `stdio · ${cfg?.command || ''} ${(cfg?.args ?? []).join(' ')}`;
                    return (
                      <div className="codex-setting-row" key={name}>
                        <div className="codex-setting-meta">
                          <div className="codex-setting-title">{name}</div>
                          <div className="codex-setting-desc" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                            {summary}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <button
                            className={`switch ${enabled ? 'on' : ''}`}
                            onClick={() => handleToggleMcp(name)}
                          >
                            <span className="switch-thumb" />
                          </button>
                          <button
                            className="icon-btn-sm"
                            onClick={() => handleDeleteMcp(name)}
                            title="删除 MCP"
                          >
                            <Trash2 size={14} color="#dc2626" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ============ 7. 源文件（带行号 JSON 编辑器，贴合截图！） ============ */}
          {subTab === 'source' && (
            <div className="pi-config-panel" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                <select
                  className="select-field"
                  style={{ maxWidth: 260, fontFamily: 'var(--font-mono)', fontSize: 13 }}
                  value={sourceFile}
                  onChange={(e) => {
                    sourceDirtyRef.current = false;
                    setSourceFile(e.target.value as PiConfigFileName);
                  }}
                >
                  <option value="models.json">models.json（自定义大模型）</option>
                  <option value="auth.json">auth.json（凭据与 OAuth）</option>
                  <option value="settings.json">settings.json（全局设置）</option>
                  <option value="mcp.json">mcp.json（MCP 服务器）</option>
                  <option value="project-trust.json">project-trust.json（项目信任）</option>
                </select>

                <div style={{ display: 'flex', gap: 7 }}>
                  <button
                    className="btn"
                    onClick={() => {
                      try {
                        setSourceText(`${JSON.stringify(JSON.parse(sourceText), null, 2)}\n`);
                        sourceDirtyRef.current = true;
                        setSourceErr(null);
                      } catch (err: any) {
                        setSourceErr(`JSON 语法错误：${err?.message || String(err)}`);
                      }
                    }}
                  >
                    <Code2 size={13} />
                    <span>格式化</span>
                  </button>
                  <button className="btn btn-blue" disabled={saving} onClick={handleSaveSource}>
                    <Save size={13} />
                    <span>{saving ? '保存中…' : '保存源文件'}</span>
                  </button>
                </div>
              </div>

              <div className="pi-source-editor-frame">
                <div className="pi-source-gutter" aria-hidden="true">
                  {Array.from({ length: sourceLineCount }).map((_, idx) => (
                    <div key={idx}>{idx + 1}</div>
                  ))}
                </div>
                <textarea
                  className="pi-source-textarea"
                  spellCheck={false}
                  value={sourceText}
                  onChange={(e) => {
                    sourceDirtyRef.current = true;
                    setSourceText(e.target.value);
                    setSourceErr(null);
                  }}
                />
              </div>

              {sourceErr && (
                <div
                  style={{
                    marginTop: 8,
                    padding: '8px 12px',
                    borderRadius: 9,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#b91c1c',
                    fontSize: 12.2,
                  }}
                >
                  {sourceErr}
                </div>
              )}

              <div className="pi-source-footer-note">
                <div>直接编辑 {files?.[sourceFile]?.path || `${agentDir}/${sourceFile}`}</div>
                <div>保存后由 Pi 立即读取（改动范围以 Pi 官方配置文件规范为准）。</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
