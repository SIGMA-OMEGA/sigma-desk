import React, { useEffect, useMemo, useRef, useState } from 'react';
import { readCliDetection } from '../cli-detection';
import { createPortal } from 'react-dom';
import {
  Plus,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Search,
  ChevronDown,
  ChevronUp,
  X,
  Download,
  PlugZap,
  Trash2,
  Terminal,
  Server,
  Check,
  Copy,
  ChevronRight,
} from 'lucide-react';
import { CodexTooltip } from './CodexTooltip';
import {
  CLI_FRONTEND_CATALOG,
  CliProviderIcon,
  type FrontendCliCatalogItem,
} from './CliProviderIcons';
import type {
  AppSettings,
  CatalogLocalDetection,
  CliEngineInfo,
  CliProviderConfig,
} from '../types/pi';

interface AgentProvidersPanelProps {
  settings: AppSettings;
  onSaveAppSettings: (patch: Partial<AppSettings>, msg?: string) => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenPiOAuth: () => void;
}

function formatCheckedAgo(ts: number | null): string {
  if (!ts) return '未检查';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 45) return '刚刚';
  if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))} 分钟前`;
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const AgentProvidersPanel: React.FC<AgentProvidersPanelProps> = ({
  settings,
  onSaveAppSettings,
  onNotify,
  onOpenPiOAuth,
}) => {
  const [hostname, setHostname] = useState('本机');
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [engines, setEngines] = useState<CliEngineInfo[]>([]);
  const [checking, setChecking] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('agy');
  const [detectionError, setDetectionError] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);

  // In-app CLI browser OAuth / interactive paste-code login state
  const [loginSession, setLoginSession] = useState<{
    engine: string;
    state: 'starting' | 'waiting_input' | 'verifying' | 'success' | 'error' | 'cancelled';
    authUrl?: string;
    needsCodeInput?: boolean;
    output: string;
    error?: string;
  } | null>(null);
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [submittingCode, setSubmittingCode] = useState(false);

  // Universal multi-mode login panel (terminal OAuth + API Key fallback)
  const [authPanelEngineId, setAuthPanelEngineId] = useState<string | null>(null);
  const [authPanelTab, setAuthPanelTab] = useState<'oauth' | 'apikey'>('oauth');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [loggingOutId, setLoggingOutId] = useState<string | null>(null);
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);
  const [refreshDone, setRefreshDone] = useState(false);
  const [wizardReauthOpen, setWizardReauthOpen] = useState(false);
  const [copiedInstallCmd, setCopiedInstallCmd] = useState(false);
  const refreshDoneTimerRef = useRef<number | null>(null);
  const copiedInstallTimerRef = useRef<number | null>(null);

  // Selected detail form drafts
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const [binaryPathDraft, setBinaryPathDraft] = useState('');
  const [argsDraft, setArgsDraft] = useState('');

  // Add Provider Modal (Image 2: 3-step wizard)
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [showMoreProviders, setShowMoreProviders] = useState(true);
  const [registrySearch, setRegistrySearch] = useState('');
  const [draftPreset, setDraftPreset] = useState<FrontendCliCatalogItem | null>(null);
  const [isCustomAcpMode, setIsCustomAcpMode] = useState(false);
  const [wizardName, setWizardName] = useState('');
  const [wizardBinary, setWizardBinary] = useState('');
  const [wizardArgs, setWizardArgs] = useState('');
  const [createdProviderId, setCreatedProviderId] = useState<string | null>(null);
  const [catalogDetections, setCatalogDetections] = useState<
    Record<string, CatalogLocalDetection>
  >({});
  const [scanningCatalog, setScanningCatalog] = useState(false);
  const refreshInFlightRef = useRef(false);
  const lastFocusCheckRef = useRef(0);
  const addModalOpenRef = useRef(false);

  useEffect(() => {
    addModalOpenRef.current = addModalOpen;
    if (!addModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [addModalOpen]);

  const configuredProviders = useMemo<CliProviderConfig[]>(() => {
    if (Array.isArray(settings.cliProviders) && settings.cliProviders.length > 0) {
      return settings.cliProviders;
    }
    return [
      { id: 'codex', presetId: 'codex', displayName: 'Codex', enabled: true, protocol: 'codex-app-server', builtIn: true },
      { id: 'claude', presetId: 'claude', displayName: 'Claude', enabled: false, protocol: 'acp', builtIn: true },
      { id: 'agy', presetId: 'agy', displayName: 'Antigravity', enabled: true, protocol: 'acp', args: ['acp'], builtIn: true },
      { id: 'pi', presetId: 'pi', displayName: 'Pi', enabled: true, protocol: 'pi-rpc', builtIn: true },
    ];
  }, [settings.cliProviders]);

  const refreshEngines = async (silent = true, showInPlace = false) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setChecking(true);
    setDetectionError('');
    try {
      const res = await readCliDetection();
      if (res) {
        if (res.hostname) setHostname(res.hostname);
        if (res.checkedAt) setCheckedAt(res.checkedAt);
        if (Array.isArray(res.engines)) {
          setEngines(res.engines);
          setSelectedId((prev) =>
            res.engines.some((e) => e.engine === prev)
              ? prev
              : res.engines.find((e) => e.enabled)?.engine ?? res.engines[0]?.engine ?? 'pi'
          );
        }
      }
      if (showInPlace) {
        setRefreshDone(true);
        if (refreshDoneTimerRef.current) window.clearTimeout(refreshDoneTimerRef.current);
        refreshDoneTimerRef.current = window.setTimeout(() => {
          setRefreshDone(false);
        }, 1800);
      } else if (!silent) {
        onNotify('已完成本机智能体提供方检查');
      }
    } catch (err: any) {
      setDetectionError(err instanceof Error ? err.message : '检测失败，请重试。');
      if (!silent || showInPlace) onNotify(`检查失败：${err?.message || String(err)}`);
    } finally {
      refreshInFlightRef.current = false;
      setChecking(false);
    }
  };

  useEffect(() => {
    return () => {
      if (refreshDoneTimerRef.current) window.clearTimeout(refreshDoneTimerRef.current);
      if (copiedInstallTimerRef.current) window.clearTimeout(copiedInstallTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void refreshEngines(true);
    const onFocus = () => {
      if (addModalOpenRef.current) return;
      const now = Date.now();
      if (now - lastFocusCheckRef.current < 10_000) return;
      lastFocusCheckRef.current = now;
      void refreshEngines(true);
    };
    window.addEventListener('focus', onFocus);
    const offLogin = window.piDesktop?.onCliLoginEvent((payload) => {
      setLoginSession(payload);
      if (payload.state === 'success') {
        setLoginCodeInput('');
        setSubmittingCode(false);
        void refreshEngines(true);
        const label =
          settings.cliProviders?.find((p) => p.id === payload.engine)?.displayName ||
          payload.engine;
        onNotify(`${label} 账号授权登录成功`);
      } else if (payload.state === 'error' || payload.state === 'cancelled') {
        setSubmittingCode(false);
      }
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      offLogin?.();
    };
  }, []);

  const engineById = useMemo(() => {
    const map = new Map<string, CliEngineInfo>();
    for (const e of engines) map.set(e.engine, e);
    return map;
  }, [engines]);

  const selectedProvider = useMemo(
    () =>
      configuredProviders.find((p) => p.id === selectedId) ?? configuredProviders[0] ?? null,
    [configuredProviders, selectedId]
  );

  const selectedInfo = selectedProvider ? engineById.get(selectedProvider.id) ?? null : null;

  useEffect(() => {
    if (!selectedProvider) return;
    setDisplayNameDraft(selectedProvider.displayName);
    setBinaryPathDraft(selectedProvider.binaryPath ?? '');
    setArgsDraft((selectedProvider.args ?? []).join(' '));
    setShowAdvancedConfig(selectedProvider.presetId === 'custom-acp');
    if (authPanelEngineId && authPanelEngineId !== selectedProvider.id) {
      setAuthPanelEngineId(null);
      setApiKeyDraft('');
    }
  }, [selectedProvider?.id, selectedProvider?.displayName, selectedProvider?.binaryPath]);

  const updateProviderList = async (
    nextList: CliProviderConfig[],
    extraPatch?: Partial<AppSettings>,
    toastMsg?: string
  ) => {
    await onSaveAppSettings({ cliProviders: nextList, ...(extraPatch ?? {}) }, toastMsg);
    void refreshEngines(true);
  };

  const handleToggleProvider = async (id: string) => {
    const target = configuredProviders.find((p) => p.id === id);
    if (!target) return;
    const nextEnabled = !target.enabled;
    // Prevent disabling the last remaining enabled provider
    const enabledCount = configuredProviders.filter((p) => p.enabled).length;
    if (!nextEnabled && enabledCount <= 1) {
      onNotify('请至少保留一个已启用的智能体提供方');
      return;
    }
    const nextList = configuredProviders.map((p) =>
      p.id === id ? { ...p, enabled: nextEnabled } : p
    );
    const nextDefault =
      !nextEnabled && (settings.defaultEngine ?? 'pi') === id
        ? nextList.find((p) => p.enabled)?.id ?? 'pi'
        : undefined;
    await updateProviderList(
      nextList,
      nextDefault ? { defaultEngine: nextDefault } : undefined
    );
  };

  const handleSaveSelectedDetails = async (
    patch: Partial<Pick<CliProviderConfig, 'displayName' | 'binaryPath' | 'args'>>
  ) => {
    if (!selectedProvider) return;
    const nextList = configuredProviders.map((p) =>
      p.id === selectedProvider.id ? { ...p, ...patch } : p
    );
    const extraPatch: Partial<AppSettings> = {};
    if (patch.binaryPath !== undefined) {
      if (selectedProvider.id === 'pi') extraPatch.piBinaryPath = patch.binaryPath;
      else if (selectedProvider.id === 'codex') extraPatch.codexBinaryPath = patch.binaryPath;
      else if (selectedProvider.id === 'agy') extraPatch.agyBinaryPath = patch.binaryPath;
    }
    await updateProviderList(nextList, extraPatch);
  };

  const handleResetSelected = async () => {
    if (!selectedProvider) return;
    const preset = CLI_FRONTEND_CATALOG.find((c) => c.presetId === selectedProvider.presetId);
    if (!preset) return;
    await handleSaveSelectedDetails({
      displayName: preset.name,
      binaryPath: '',
      args: [...preset.defaultArgs],
    });
    onNotify(`已恢复 ${preset.name} 默认配置`);
  };

  const handleDeleteProvider = async (id: string) => {
    const target = configuredProviders.find((p) => p.id === id);
    if (!target || target.id === 'pi' || configuredProviders.length <= 1) return;
    const nextList = configuredProviders.filter((p) => p.id !== id);
    const nextDefault =
      (settings.defaultEngine ?? 'pi') === id
        ? nextList.find((p) => p.enabled)?.id ?? nextList[0]?.id ?? 'pi'
        : undefined;
    setSelectedId(nextList[0]?.id ?? 'pi');
    await updateProviderList(
      nextList,
      nextDefault ? { defaultEngine: nextDefault } : undefined,
      `已移除提供方：${target.displayName}`
    );
  };

  const handleTestEngine = async (engineId: string) => {
    setTestingId(engineId);
    try {
      const res = await window.piDesktop?.testCliEngine(engineId);
      if (res?.ok) {
        const parts = [
          res.agentName || engineId,
          res.version ? `(${res.version})` : '',
          typeof res.modelsCount === 'number' && res.modelsCount > 0
            ? `· 发现 ${res.modelsCount} 个模型`
            : '',
        ].filter(Boolean);
        setTestResults((prev) => ({
          ...prev,
          [engineId]: { ok: true, message: res.detail || `连接正常 · ${parts.join(' ')}` },
        }));
      } else {
        setTestResults((prev) => ({
          ...prev,
          [engineId]: { ok: false, message: res?.error || '连接测试失败' },
        }));
      }
    } catch (err: any) {
      setTestResults((prev) => ({
        ...prev,
        [engineId]: { ok: false, message: err?.message || String(err) },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleLoginEngine = async (engineId: string, forceDirectTerminal = false) => {
    const provider = configuredProviders.find((p) => p.id === engineId);
    const info = engineById.get(engineId);
    if (provider?.protocol === 'pi-rpc') {
      onOpenPiOAuth();
      return;
    }

    const modes = info?.loginModes ?? ['terminal-oauth'];
    const supportsApiKey = modes.includes('api-key');
    const supportsInAppCode = modes.includes('in-app-code');

    // If this CLI supports multiple login methods (e.g. official CLI OAuth + API Key)
    // and caller didn't explicitly request direct launch, show the compatible multi-mode login panel!
    if (!forceDirectTerminal && !supportsInAppCode && supportsApiKey) {
      setAuthPanelEngineId(engineId);
      setAuthPanelTab(modes[0] === 'api-key' ? 'apikey' : 'oauth');
      setApiKeyDraft('');
      return;
    }

    try {
      setLoginCodeInput('');
      const res = await window.piDesktop?.loginCliEngine(engineId);
      if (res?.mode === 'in-app') {
        const needsCode = res.needsCodeInput ?? supportsInAppCode;
        setAuthPanelEngineId(null);
        setLoginSession({
          engine: engineId,
          state: 'starting',
          needsCodeInput: needsCode,
          output: needsCode
            ? '正在打开浏览器授权页面，请复制页面显示的授权代码粘贴到下方输入框…'
            : `正在直接打开浏览器进行 ${provider?.displayName || engineId} 授权登录…`,
        });
        if (!needsCode) {
          onNotify(`正在打开浏览器进行 ${provider?.displayName || engineId} 授权登录，完成后将自动同步`);
        }
      } else {
        onNotify(
          `已启动 ${provider?.displayName || engineId} 官方登录，完成后返回应用将自动刷新`
        );
      }
    } catch (err: any) {
      onNotify(`启动登录失败：${err?.message || String(err)}`);
    }
  };

  const handleSaveProviderApiKey = async (engineId: string) => {
    const key = apiKeyDraft.trim();
    if (!key) {
      onNotify('请输入有效的 API Key');
      return;
    }
    try {
      await window.piDesktop?.saveCliEngineApiKey(engineId, key);
      setApiKeyDraft('');
      setAuthPanelEngineId(null);
      setWizardReauthOpen(false);
      await refreshEngines(true);
      const isCodex = configuredProviders.find((provider) => provider.id === engineId)?.protocol === 'codex-app-server';
      onNotify(isCodex ? 'API Key 已保存，发送模型请求时验证' : 'API Key 已保存并生效');
    } catch (err: any) {
      onNotify(`保存失败：${err?.message || String(err)}`);
    }
  };

  const handleLogoutEngine = async (engineId: string) => {
    const provider = configuredProviders.find((p) => p.id === engineId);
    if (provider?.protocol === 'pi-rpc') {
      onOpenPiOAuth();
      return;
    }
    setLoggingOutId(engineId);
    try {
      const res = await window.piDesktop?.logoutCliEngine(engineId);
      setLoginSession((cur) => (cur?.engine === engineId ? null : cur));
      setAuthPanelEngineId((cur) => (cur === engineId ? null : cur));
      await refreshEngines(true);
      onNotify(res?.message || (res?.ok ? '已退出登录' : '退出登录失败'));
    } catch (err: any) {
      onNotify(`退出失败：${err?.message || String(err)}`);
    } finally {
      setLoggingOutId(null);
    }
  };

  const renderCompatibleAuthPanel = (
    engineId: string,
    options?: { embedded?: boolean; primaryCta?: boolean; loggedIn?: boolean }
  ) => {
    const embedded = options?.embedded === true;
    const primaryCta = options?.primaryCta !== false;
    const isAlreadyLoggedIn = options?.loggedIn === true;
    if (!embedded && authPanelEngineId !== engineId) return null;

    const provider = configuredProviders.find((p) => p.id === engineId);
    const info = engineById.get(engineId);
    const modes = info?.loginModes ?? ['terminal-oauth', 'api-key'];
    const isPi = provider?.protocol === 'pi-rpc' || modes.includes('pi-oauth');
    const supportsInAppCode = modes.includes('in-app-code');
    const hasOAuth = !isPi && (modes.includes('terminal-oauth') || supportsInAppCode);
    const hasApiKey = !isPi && modes.includes('api-key');
    const showSegmented = hasOAuth && hasApiKey;
    const activeTab: 'oauth' | 'apikey' = showSegmented
      ? authPanelTab
      : hasApiKey && !hasOAuth
        ? 'apikey'
        : 'oauth';

    const ctaClass = primaryCta ? 'btn btn-blue' : 'btn';

    return (
      <div className={embedded ? 'ap-auth-embedded' : 'ap-login-box'}>
        {(showSegmented || !embedded) && (
          <div className="ap-login-box-head">
            {showSegmented ? (
              <div className="appearance-segmented ap-auth-segmented" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'oauth'}
                  className={`appearance-segmented-btn ${activeTab === 'oauth' ? 'active' : ''}`}
                  onClick={() => setAuthPanelTab('oauth')}
                >
                  官方登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'apikey'}
                  className={`appearance-segmented-btn ${activeTab === 'apikey' ? 'active' : ''}`}
                  onClick={() => setAuthPanelTab('apikey')}
                >
                  API Key
                </button>
              </div>
            ) : (
              <span className="ap-auth-single-title">
                {isPi ? 'Pi 订阅 OAuth' : activeTab === 'apikey' ? 'API Key 凭据' : '官方登录'}
              </span>
            )}
            {!embedded && (
              <CodexTooltip label="收起" placement="top">
                <button
                  type="button"
                  className="icon-btn-sm"
                  style={{ width: 24, height: 24 }}
                  onClick={() => setAuthPanelEngineId(null)}
                >
                  <X size={13.5} />
                </button>
              </CodexTooltip>
            )}
          </div>
        )}

        {isPi ? (
          <div className="ap-auth-pane">
            <div className="ap-login-box-desc">
              使用 Pi 内置 OAuth 管理订阅账户，完成授权后将自动同步状态。
            </div>
            <div className="ap-auth-action-row">
              <button
                type="button"
                className={ctaClass}
                onClick={() => onOpenPiOAuth()}
              >
                <ExternalLink size={13} />
                <span>{isAlreadyLoggedIn ? '管理 OAuth 账户' : '前往 OAuth 登录'}</span>
              </button>
            </div>
          </div>
        ) : activeTab === 'oauth' && hasOAuth ? (
          <div className="ap-auth-pane">
            <div className="ap-login-box-desc">
              {supportsInAppCode
                ? '打开系统浏览器完成官方授权后，将页面返回的授权码粘贴到此处即可。'
                : '将打开系统浏览器完成官方授权，登录完成后状态会自动同步。'}
            </div>
            <div className="ap-auth-action-row">
              <button
                type="button"
                className={ctaClass}
                onClick={() => handleLoginEngine(engineId, true)}
              >
                <ExternalLink size={13} />
                <span>{isAlreadyLoggedIn ? '重新打开官方登录' : '打开官方登录'}</span>
              </button>
              {!supportsInAppCode && info?.loginCommand && (
                <span className="ap-auth-cmd-hint">
                  后台运行 <code>{info.loginCommand}</code>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="ap-auth-pane">
            <div className="ap-login-box-desc">
              保存在本机，启动 {info?.name || provider?.displayName || engineId} 时自动通过{' '}
              <code>{info?.apiKeyEnvVar || 'API_KEY'}</code> 注入。
            </div>
            <div className="ap-login-input-row">
              <input
                autoFocus={!embedded || !isAlreadyLoggedIn}
                type="password"
                className="input-field ap-auth-key-input"
                placeholder={`输入 ${info?.apiKeyEnvVar || 'API Key'}（如 sk-...）`}
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && apiKeyDraft.trim()) {
                    handleSaveProviderApiKey(engineId);
                  }
                }}
              />
              <button
                type="button"
                className={ctaClass}
                disabled={!apiKeyDraft.trim()}
                onClick={() => handleSaveProviderApiKey(engineId)}
              >
                <span>{isAlreadyLoggedIn ? '更新凭据' : '保存并认证'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleSubmitLoginCode = async (engineId: string) => {
    const code = loginCodeInput.trim();
    if (!code) {
      onNotify('请先粘贴浏览器中复制的授权代码');
      return;
    }
    setSubmittingCode(true);
    try {
      const res = await window.piDesktop?.submitCliLoginCode(engineId, code);
      if (!res?.ok) {
        setSubmittingCode(false);
        onNotify(res?.error || '提交授权代码失败');
      }
    } catch (err: any) {
      setSubmittingCode(false);
      onNotify(`提交失败：${err?.message || String(err)}`);
    }
  };

  const handleCancelLogin = async (engineId: string) => {
    await window.piDesktop?.cancelCliLogin(engineId).catch(() => {});
    setLoginSession(null);
    setLoginCodeInput('');
    setSubmittingCode(false);
  };

  const renderInlineLoginBox = (engineId: string, options?: { embedded?: boolean }) => {
    if (!loginSession || loginSession.engine !== engineId || loginSession.state === 'cancelled') {
      return null;
    }
    const embedded = options?.embedded === true;
    const isDone = loginSession.state === 'success';
    const isErr = loginSession.state === 'error';
    const isVerifying = loginSession.state === 'verifying' || submittingCode;
    const providerName =
      configuredProviders.find((p) => p.id === engineId)?.displayName || engineId;
    const needsCode = loginSession.needsCodeInput === true;
    return (
      <div
        className={`${embedded ? 'ap-auth-embedded' : 'ap-login-box'} ${isDone ? 'ok' : isErr ? 'err' : ''}`}
      >
        <div className="ap-login-box-head">
          <div className="ap-login-flow-title">
            <span
              className={`ap-status-dot ${isDone ? 'ok' : isErr ? 'err' : 'active'}`}
              aria-hidden="true"
            />
            <span>
              {isDone
                ? '授权登录已完成'
                : isErr
                  ? '授权未完成'
                  : needsCode
                    ? '粘贴浏览器授权码完成认证'
                    : `正在等待 ${providerName} 浏览器授权…`}
            </span>
          </div>
          {!isDone && (
            <button
              type="button"
              className="ap-quiet-link-btn"
              onClick={() => handleCancelLogin(engineId)}
            >
              取消
            </button>
          )}
        </div>

        {isDone ? (
          <div className="ap-login-box-desc">
            {providerName} 已完成本机认证，可直接测试连接或开始对话。
          </div>
        ) : needsCode ? (
          <div className="ap-auth-pane">
            <div className="ap-login-box-desc">
              在浏览器完成登录后，点击 <b>Copy to Clipboard</b> 复制授权码并粘贴到下方：
            </div>

            {loginSession.authUrl && (
              <div>
                <button
                  type="button"
                  className="ap-login-url-link"
                  onClick={() => window.piDesktop?.openExternalUrl(loginSession.authUrl!)}
                >
                  <ExternalLink size={12} />
                  <span>重新打开浏览器授权页</span>
                </button>
              </div>
            )}

            <div className="ap-login-input-row">
              <input
                autoFocus
                className="input-field ap-auth-key-input"
                placeholder="粘贴授权代码（如 4/0AUn6Hd8...）或回调 URL"
                value={loginCodeInput}
                disabled={isVerifying}
                onChange={(e) => setLoginCodeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isVerifying) {
                    handleSubmitLoginCode(engineId);
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-blue"
                disabled={isVerifying || !loginCodeInput.trim()}
                onClick={() => handleSubmitLoginCode(engineId)}
              >
                <span>{isVerifying ? '验证中…' : '提交认证'}</span>
              </button>
            </div>

            {isErr && loginSession.error && (
              <div className="ap-login-error-note">
                {loginSession.error}（可重新发起授权获取新代码）
              </div>
            )}
          </div>
        ) : (
          <div className="ap-auth-pane">
            <div className="ap-login-box-desc">
              已在后台发起授权并打开浏览器，完成登录后此处会自动更新状态。
            </div>

            <div className="ap-auth-action-row">
              <button
                type="button"
                className="btn"
                disabled={checking}
                onClick={() => refreshEngines(true, true)}
              >
                {refreshDone ? (
                  <Check size={12.5} className="ap-icon-ok" />
                ) : (
                  <RefreshCw size={12.5} className={checking ? 'spin' : ''} />
                )}
                <span>{checking ? '检查中…' : refreshDone ? '已更新' : '检查登录状态'}</span>
              </button>
              {loginSession.authUrl && (
                <button
                  type="button"
                  className="ap-login-url-link"
                  onClick={() => window.piDesktop?.openExternalUrl(loginSession.authUrl!)}
                >
                  <ExternalLink size={12} />
                  <span>重新打开授权页</span>
                </button>
              )}
            </div>

            {isErr && loginSession.error && (
              <div className="ap-login-error-note">{loginSession.error}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const handleInstallEngine = async (engineId: string) => {
    try {
      await window.piDesktop?.installCliEngine(engineId);
      onNotify('已打开终端运行官方安装命令，安装完成后点击右上角刷新检查即可');
    } catch (err: any) {
      onNotify(`启动安装失败：${err?.message || String(err)}`);
    }
  };

  // --- Add Provider Modal helpers ---
  const runCatalogScan = async () => {
    setScanningCatalog(true);
    try {
      const map = await window.piDesktop?.scanLocalCliCatalog();
      if (map && typeof map === 'object') {
        setCatalogDetections(map);
      }
    } catch {
      // ignore scan errors
    } finally {
      setScanningCatalog(false);
    }
  };

  const openAddModal = () => {
    setWizardStep(1);
    setDraftPreset(null);
    setIsCustomAcpMode(false);
    setRegistrySearch('');
    setWizardName('');
    setWizardBinary('');
    setWizardArgs('acp');
    setCreatedProviderId(null);
    setWizardReauthOpen(false);
    setAuthPanelEngineId(null);
    setApiKeyDraft('');
    setAddModalOpen(true);
    void runCatalogScan();
  };

  const selectCatalogItemForWizard = (item: FrontendCliCatalogItem) => {
    setDraftPreset(item);
    setIsCustomAcpMode(false);
    const existing = configuredProviders.find((p) => p.presetId === item.presetId);
    const detected = catalogDetections[item.presetId];
    setWizardName(existing ? existing.displayName : item.name);
    setWizardBinary(existing?.binaryPath || detected?.resolvedPath || '');
    setWizardArgs((existing?.args ?? item.defaultArgs).join(' '));
    setWizardStep(2);
  };

  const selectCustomAcpForWizard = () => {
    setDraftPreset(null);
    setIsCustomAcpMode(true);
    setWizardName('');
    setWizardBinary('');
    setWizardArgs('acp');
    setWizardStep(2);
  };

  const commitWizardStep2 = async () => {
    const displayName = wizardName.trim() || draftPreset?.name || '本地 ACP 智能体';
    const binaryPath = wizardBinary.trim();
    const args = wizardArgs
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (isCustomAcpMode && !binaryPath) {
      onNotify('请输入本地 ACP 可执行命令或绝对路径');
      return;
    }

    const existing =
      !isCustomAcpMode && draftPreset
        ? configuredProviders.find((p) => p.presetId === draftPreset.presetId)
        : undefined;

    let targetId: string;
    let nextList: CliProviderConfig[];

    if (existing) {
      targetId = existing.id;
      nextList = configuredProviders.map((p) =>
        p.id === existing.id
          ? { ...p, displayName, enabled: true, binaryPath, args }
          : p
      );
    } else {
      targetId = isCustomAcpMode
        ? `acp_${Date.now().toString(36)}`
        : draftPreset!.presetId;
      const newEntry: CliProviderConfig = {
        id: targetId,
        presetId: isCustomAcpMode ? 'custom-acp' : draftPreset!.presetId,
        displayName,
        enabled: true,
        protocol: isCustomAcpMode ? 'acp' : draftPreset!.protocolKind,
        binaryPath,
        args,
        builtIn: false,
      };
      nextList = [...configuredProviders, newEntry];
    }

    setCreatedProviderId(targetId);
    setSelectedId(targetId);
    setWizardReauthOpen(false);
    setAuthPanelEngineId(null);
    setApiKeyDraft('');
    const targetInfo = engineById.get(targetId);
    setAuthPanelTab(targetInfo?.loginModes?.[0] === 'api-key' ? 'apikey' : 'oauth');
    await updateProviderList(nextList);
    setWizardStep(3);
  };

  const primaryCatalog = useMemo(
    () => CLI_FRONTEND_CATALOG.filter((c) => c.group === 'primary'),
    []
  );
  const cnCatalog = useMemo(
    () => CLI_FRONTEND_CATALOG.filter((c) => c.group === 'cn'),
    []
  );
  const moreCatalog = useMemo(
    () => CLI_FRONTEND_CATALOG.filter((c) => c.group === 'more'),
    []
  );
  const detectedLocalItems = useMemo(() => {
    return CLI_FRONTEND_CATALOG.filter((item) => {
      const det = catalogDetections[item.presetId];
      return det?.status === 'installed';
    });
  }, [catalogDetections]);
  const filteredRegistry = useMemo(() => {
    const q = registrySearch.trim().toLowerCase();
    const list = CLI_FRONTEND_CATALOG.filter((c) => c.group === 'registry');
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.presetId.toLowerCase().includes(q)
    );
  }, [registrySearch]);

  const createdInfo = createdProviderId ? engineById.get(createdProviderId) ?? null : null;

  return (
    <div className="pi-config-panel ap-panel">
      {/* Top Context Pill (matches Image 1 top bar) */}
      <div className="ap-context-bar">
        <span className="ap-context-label">设置应用于</span>
        <span className="ap-context-pill">所有项目</span>
        <span className="ap-context-label">位于</span>
        <span className="ap-context-pill">
          <Server size={12.5} strokeWidth={1.8} />
          <span>{hostname}</span>
        </span>
      </div>

      {/* Section Title + Right Refresh Meta (exact Image 1 layout) */}
      <div className="ap-section-head">
        <div className="ap-section-title-group">
          <h2 className="ap-section-title">智能体提供方</h2>
          <button
            type="button"
            className="ap-icon-plus-btn"
            onClick={openAddModal}
            title="添加 CLI 智能体提供方"
          >
            <Plus size={15} strokeWidth={2} />
          </button>
        </div>

        <div className="ap-section-actions">
          <button
            type="button"
            className="ap-text-action-btn"
            disabled={checking}
            onClick={() => refreshEngines(false)}
          >
            <RefreshCw size={12.5} className={checking ? 'spin' : ''} />
            <span>{detectionError ? '检测失败，点击重试' : `检查时间：${formatCheckedAgo(checkedAt)}`}</span>
          </button>
        </div>
      </div>

      {/* Unified Rounded Card Container (exact Image 1 card with rows + "+ 添加提供方" + Detail Panel) */}
      <div className="ap-unified-card">
        <div className="ap-provider-rows">
          {configuredProviders.map((prov) => {
            const info = engineById.get(prov.id);
            const isSelected = selectedProvider?.id === prov.id;
            const isDefault = (settings.defaultEngine ?? 'pi') === prov.id;

            let statusSubtitle = '已停用';
            if (prov.enabled) {
              if (!info) {
                statusSubtitle = checking ? '检测中…' : detectionError || '未检查';
              } else if (info.detectionFailed) {
                statusSubtitle = info.authDetail;
              } else if (!info.installed) {
                statusSubtitle = '未安装 · 点击查看安装命令';
              } else if (info.protocolKind === 'pi-rpc' && info.authState === 'unauthenticated') {
                statusSubtitle = '已安装 · 待配置模型';
              } else if (info.protocolKind === 'codex-app-server' || info.authState === 'authenticated') {
                statusSubtitle = info.authDetail;
              } else {
                statusSubtitle = '已安装 · 未检查登录状态';
              }
            }

            return (
              <div
                key={prov.id}
                className={`ap-provider-row ${isSelected ? 'selected' : ''} ${!prov.enabled ? 'disabled' : ''}`}
                onClick={() => setSelectedId(prov.id)}
              >
                <div className="ap-provider-row-left">
                  <div className="ap-provider-icon-wrap">
                    <CliProviderIcon presetId={prov.presetId} size={18} />
                  </div>
                  <div className="ap-provider-row-meta">
                    <div className="ap-provider-name-line">
                      <span className="ap-provider-name">{prov.displayName}</span>
                      {info?.version && (
                        <span className="ap-provider-version">{info.version}</span>
                      )}
                      {isDefault && <span className="ap-default-tag">默认</span>}
                    </div>
                    <div className="ap-provider-status-line">{statusSubtitle}</div>
                  </div>
                </div>

                <div
                  className="ap-provider-row-right"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`ap-blue-switch ${prov.enabled ? 'on' : ''}`}
                    onClick={() => handleToggleProvider(prov.id)}
                    title={prov.enabled ? '停用此提供方' : '启用此提供方'}
                  >
                    <span className="ap-blue-switch-thumb" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* "+ 添加提供方" row inside card (matches Image 1) */}
          <button type="button" className="ap-add-row-btn" onClick={openAddModal}>
            <Plus size={14} strokeWidth={2} />
            <span>添加提供方</span>
          </button>
        </div>

        {/* Selected Provider Inline Detail Section (matches Image 1 bottom half) */}
        {selectedProvider && (
          <div className="ap-detail-section">
            <div className="ap-detail-head">
              <div className="ap-detail-title-wrap">
                <CliProviderIcon presetId={selectedProvider.presetId} size={18} />
                <span className="ap-detail-title">{selectedProvider.displayName}</span>
                {selectedInfo?.protocol && (
                  <span className="sidebar-brand-pill">{selectedInfo.protocol}</span>
                )}
              </div>
              <div className="ap-detail-head-actions">
                {selectedProvider.enabled &&
                  (settings.defaultEngine ?? 'pi') !== selectedProvider.id && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() =>
                        onSaveAppSettings(
                          { defaultEngine: selectedProvider.id },
                          `已将 ${selectedProvider.displayName} 设为新对话默认提供方`
                        )
                      }
                    >
                      设为默认
                    </button>
                  )}
                <button
                  type="button"
                  className="icon-btn-sm"
                  onClick={handleResetSelected}
                  title="恢复默认配置"
                >
                  <RotateCcw size={14} />
                </button>
                {selectedProvider.id !== 'pi' && configuredProviders.length > 1 && (
                  <button
                    type="button"
                    className="icon-btn-sm"
                    onClick={() => handleDeleteProvider(selectedProvider.id)}
                    title="移除此提供方"
                  >
                    <Trash2 size={14} color="#dc2626" />
                  </button>
                )}
              </div>
            </div>

            {/* 状态 row (Clean status + Test/Install only) */}
            <div className="ap-detail-row ap-detail-status-row">
              <div className="ap-detail-status-text-block">
                <div className="ap-detail-label">状态</div>
                <div className="ap-detail-desc">
                  {selectedInfo?.authDetail || (checking ? '正在检测本机 CLI 环境…' : detectionError || '尚未检测本机 CLI。')}
                  {selectedInfo?.resolvedPath && (
                    <span className="ap-detail-path-inline"> · {selectedInfo.resolvedPath}</span>
                  )}
                </div>
              </div>
              <div className="ap-detail-status-btns">
                {selectedInfo?.detectionFailed || (!selectedInfo && detectionError) ? (
                  <button type="button" className="btn" disabled={checking} onClick={() => void refreshEngines(false)}>
                    <RefreshCw size={12.5} /> 重新检测
                  </button>
                ) : selectedInfo && !selectedInfo.installed ? (
                  <button
                    type="button"
                    className="btn btn-blue"
                    style={{ padding: '5px 11px', fontSize: 12 }}
                    onClick={() => handleInstallEngine(selectedProvider.id)}
                  >
                    <Download size={12.5} />
                    <span>一键安装</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    disabled={testingId === selectedProvider.id}
                    onClick={() => handleTestEngine(selectedProvider.id)}
                  >
                    <PlugZap size={12.5} />
                    <span>{testingId === selectedProvider.id ? '测试中…' : '测试连接'}</span>
                  </button>
                )}
              </div>
            </div>

            {testResults[selectedProvider.id] && (
              <div
                className={`cli-engine-test-banner ${testResults[selectedProvider.id].ok ? 'ok' : 'err'}`}
                style={{ margin: '0 18px 12px 18px' }}
              >
                {testResults[selectedProvider.id].ok ? (
                  <CheckCircle2 size={13} />
                ) : (
                  <AlertCircle size={13} />
                )}
                <span>{testResults[selectedProvider.id].message}</span>
              </div>
            )}

            {/* 账户 row (Exact Image 4 look: 已登录 -> 切换账户 + 退出登录; 未登录 -> 登录账号) */}
            {(!selectedInfo || selectedInfo.installed) && (
              <div className="ap-detail-row">
                <div>
                  <div className="ap-detail-label">账户</div>
                  <div className="ap-detail-subdesc">
                    {selectedProvider.protocol === 'codex-app-server'
                      ? selectedInfo?.authDetail || '待检查登录状态'
                      : selectedInfo?.loggedIn
                      ? selectedInfo.hasSavedApiKey
                        ? `已登录 · API Key (${selectedInfo.apiKeyEnvVar || 'API_KEY'})`
                        : '已登录'
                      : '未登录'}
                  </div>
                </div>
                <div className="ap-account-actions">
                  {selectedInfo?.loggedIn || selectedInfo?.hasSavedApiKey ? (
                    <>
                      <button
                        type="button"
                        className="ap-account-switch-btn"
                        onClick={() => handleLoginEngine(selectedProvider.id)}
                      >
                        {selectedProvider.protocol === 'pi-rpc' ? '管理 OAuth 账户' : '切换账户'}
                      </button>
                      {selectedProvider.protocol !== 'pi-rpc' && (
                        <button
                          type="button"
                          className="ap-account-logout-btn"
                          disabled={loggingOutId === selectedProvider.id}
                          onClick={() => handleLogoutEngine(selectedProvider.id)}
                        >
                          {loggingOutId === selectedProvider.id ? '退出中…' : '退出登录'}
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-blue"
                      style={{ padding: '5px 12px', fontSize: 12.2 }}
                      onClick={() => handleLoginEngine(selectedProvider.id)}
                    >
                      <ExternalLink size={12.5} />
                      <span>
                        {selectedProvider.protocol === 'pi-rpc' ? '前往 OAuth 登录' : '登录账号'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {renderInlineLoginBox(selectedProvider.id)}
            {renderCompatibleAuthPanel(selectedProvider.id, {
              loggedIn: Boolean(selectedInfo?.loggedIn),
            })}

            {/* 显示名称 row (exact Image 1 bottom row) */}
            <div className="ap-detail-row">
              <div className="ap-detail-label">显示名称</div>
              <div className="ap-detail-control">
                <input
                  className="input-field ap-detail-input"
                  value={displayNameDraft}
                  placeholder={selectedProvider.displayName}
                  onChange={(e) => setDisplayNameDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = displayNameDraft.trim();
                    if (trimmed && trimmed !== selectedProvider.displayName) {
                      handleSaveSelectedDetails({ displayName: trimmed });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>
            </div>

            {/* Collapsible Advanced Launch Settings (keeps ACP launch args out of the way for normal users) */}
            <button
              type="button"
              className="ap-advanced-toggle-row"
              onClick={() => setShowAdvancedConfig((v) => !v)}
            >
              {showAdvancedConfig ? <ChevronDown size={13.5} /> : <ChevronRight size={13.5} />}
              <span>高级启动配置（可执行路径与协议参数）</span>
            </button>

            {showAdvancedConfig && (
              <>
                <div className="ap-detail-row">
                  <div>
                    <div className="ap-detail-label">可执行路径</div>
                    <div className="ap-detail-subdesc">留空自动探测本机安装路径</div>
                  </div>
                  <div className="ap-detail-control">
                    <input
                      className="input-field ap-detail-input mono"
                      value={binaryPathDraft}
                      placeholder="自动探测"
                      onChange={(e) => setBinaryPathDraft(e.target.value)}
                      onBlur={() => {
                        const trimmed = binaryPathDraft.trim();
                        if (trimmed !== (selectedProvider.binaryPath ?? '')) {
                          handleSaveSelectedDetails({ binaryPath: trimmed });
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                    />
                  </div>
                </div>

                {selectedProvider.protocol === 'acp' && (
                  <div className="ap-detail-row">
                    <div>
                      <div className="ap-detail-label">底层通信参数（无需手动登录）</div>
                      <div className="ap-detail-subdesc">
                        桌面端启动 CLI 时附加的协议子命令（如 acp），已登录账号后保持默认即可
                      </div>
                    </div>
                    <div className="ap-detail-control">
                      <input
                        className="input-field ap-detail-input mono"
                        value={argsDraft}
                        placeholder="acp"
                        onChange={(e) => setArgsDraft(e.target.value)}
                        onBlur={() => {
                          const nextArgs = argsDraft
                            .trim()
                            .split(/\s+/)
                            .filter(Boolean);
                          if (nextArgs.join(' ') !== (selectedProvider.args ?? []).join(' ')) {
                            handleSaveSelectedDetails({ args: nextArgs });
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        }}
                      />
                    </div>
                  </div>
                )}

                {selectedInfo && (selectedInfo.installCommand || selectedInfo.loginCommand) && (
                  <div className="ap-detail-row">
                    <div>
                      <div className="ap-detail-label">
                        {selectedInfo.installed ? 'CLI 登录命令' : '官方安装命令'}
                      </div>
                      <div className="ap-detail-subdesc">配置路径：{selectedInfo.configHint}</div>
                    </div>
                    <div className="cli-engine-cmd-chip">
                      <code>
                        {selectedInfo.installed ? selectedInfo.loginCommand : selectedInfo.installCommand}
                      </code>
                      <button
                        type="button"
                        className="icon-btn-sm"
                        style={{ width: 22, height: 22 }}
                        onClick={() => {
                          const cmd = selectedInfo.installed
                            ? selectedInfo.loginCommand
                            : selectedInfo.installCommand;
                          navigator.clipboard?.writeText(cmd).catch(() => {});
                          setCopiedCmdId(selectedProvider.id);
                          setTimeout(
                            () => setCopiedCmdId((cur) => (cur === selectedProvider.id ? null : cur)),
                            1500
                          );
                        }}
                        title="复制命令"
                      >
                        {copiedCmdId === selectedProvider.id ? (
                          <Check size={12} color="#16a34a" />
                        ) : (
                          <Copy size={12} />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ============ Add Provider Modal (Portal to document.body for smooth scroll & close) ============ */}
      {addModalOpen &&
        createPortal(
          <div
            className="codex-modal-backdrop ap-modal-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setAddModalOpen(false);
            }}
          >
            <div className="ap-modal">
            <div className="ap-modal-head">
              <div>
                <h3 className="ap-modal-title">添加提供方</h3>
                <div className="ap-modal-subtitle">
                  在 {hostname} 上添加或配置 CLI 智能体提供方
                </div>
              </div>
              <CodexTooltip label="关闭" shortcut="Esc" placement="left">
                <button
                  type="button"
                  className="icon-btn-sm ap-modal-close"
                  onClick={() => setAddModalOpen(false)}
                >
                  <X size={15} />
                </button>
              </CodexTooltip>
            </div>

            {/* Borderless Quiet Horizontal Stepper */}
            <div className="ap-wizard-steps" role="navigation" aria-label="添加步骤">
              {(
                [
                  { step: 1, label: '提供方' },
                  { step: 2, label: '标识' },
                  { step: 3, label: '登录' },
                ] as const
              ).map((s, idx) => {
                const isActive = wizardStep === s.step;
                const isDone = wizardStep > s.step;
                return (
                  <React.Fragment key={s.step}>
                    {idx > 0 && (
                      <span
                        className={`ap-wizard-step-line ${wizardStep >= s.step ? 'reached' : ''}`}
                        aria-hidden="true"
                      />
                    )}
                    <button
                      type="button"
                      className={`ap-wizard-step ${isActive ? 'active' : isDone ? 'done' : ''}`}
                      disabled={s.step > wizardStep}
                      onClick={() => {
                        if (s.step < wizardStep) setWizardStep(s.step);
                      }}
                    >
                      <span className="ap-wizard-step-num">
                        {isDone ? <Check size={10.5} strokeWidth={2.5} /> : s.step}
                      </span>
                      <span>{s.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            <div className="ap-modal-body">
              {/* STEP 1: Local Detected + Chinese CLIs + International CLIs + ACP Registry */}
              {wizardStep === 1 && (
                <>
                  {/* Auto-detected local CLIs section */}
                  {(scanningCatalog || detectedLocalItems.length > 0) && (
                    <div className="ap-detected-section">
                      <div className="ap-detected-head">
                        <span className="ap-modal-group-label" style={{ marginBottom: 0 }}>
                          {scanningCatalog
                            ? '正在扫描本机已安装的 CLI…'
                            : `本机已识别（${detectedLocalItems.length}）`}
                        </span>
                        <button
                          type="button"
                          className="ap-text-action-btn"
                          style={{ fontSize: 11.5, padding: '2px 6px' }}
                          disabled={scanningCatalog}
                          onClick={runCatalogScan}
                        >
                          <RefreshCw size={11.5} className={scanningCatalog ? 'spin' : ''} />
                          <span>重新扫描</span>
                        </button>
                      </div>

                      {detectedLocalItems.length > 0 && (
                        <div className="ap-provider-grid" style={{ marginTop: 8 }}>
                          {detectedLocalItems.map((item) => {
                            const det = catalogDetections[item.presetId];
                            const alreadyAdded = configuredProviders.some(
                              (p) => p.presetId === item.presetId
                            );
                            return (
                              <button
                                key={`det-${item.presetId}`}
                                type="button"
                                className="ap-grid-card detected"
                                onClick={() => selectCatalogItemForWizard(item)}
                                title={det?.resolvedPath || det?.detail || item.description}
                              >
                                <CliProviderIcon presetId={item.presetId} size={18} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div className="ap-grid-card-name">{item.name}</div>
                                  {det?.detail && (
                                    <div className="ap-grid-card-sub">{det.detail}</div>
                                  )}
                                </div>
                                {alreadyAdded ? (
                                  <span className="ap-grid-card-added">已添加</span>
                                ) : (
                                  <span className="ap-grid-card-installed">已安装</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Chinese AI CLIs */}
                  <div className="ap-modal-group-label" style={{ marginTop: 6 }}>
                    国产 CLI 智能体
                  </div>
                  <div className="ap-provider-grid" style={{ marginBottom: 14 }}>
                    {cnCatalog.map((item) => {
                      const det = catalogDetections[item.presetId];
                      const alreadyAdded = configuredProviders.some(
                        (p) => p.presetId === item.presetId
                      );
                      return (
                        <button
                          key={item.presetId}
                          type="button"
                          className="ap-grid-card"
                          onClick={() => selectCatalogItemForWizard(item)}
                          title={det?.resolvedPath || item.description}
                        >
                          <CliProviderIcon presetId={item.presetId} size={18} />
                          <span className="ap-grid-card-name">{item.name}</span>
                          {alreadyAdded ? (
                            <span className="ap-grid-card-added">已添加</span>
                          ) : det?.status === 'installed' ? (
                            <span className="ap-grid-card-installed">已安装</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  {/* International Mainstream CLIs */}
                  <div className="ap-modal-group-label">国际主流 CLI</div>
                  <div className="ap-provider-grid">
                    {primaryCatalog.map((item) => {
                      const det = catalogDetections[item.presetId];
                      const alreadyAdded = configuredProviders.some(
                        (p) => p.presetId === item.presetId
                      );
                      return (
                        <button
                          key={item.presetId}
                          type="button"
                          className="ap-grid-card"
                          onClick={() => selectCatalogItemForWizard(item)}
                          title={det?.resolvedPath || item.description}
                        >
                          <CliProviderIcon presetId={item.presetId} size={18} />
                          <span className="ap-grid-card-name">{item.name}</span>
                          {alreadyAdded ? (
                            <span className="ap-grid-card-added">已添加</span>
                          ) : det?.status === 'installed' ? (
                            <span className="ap-grid-card-installed">已安装</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="ap-expand-toggle"
                    onClick={() => setShowMoreProviders((v) => !v)}
                  >
                    <span>{showMoreProviders ? '收起' : '展开更多'}</span>
                    {showMoreProviders ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>

                  {showMoreProviders && (
                    <div className="ap-provider-grid" style={{ marginBottom: 16 }}>
                      {moreCatalog.map((item) => {
                        const alreadyAdded = configuredProviders.some(
                          (p) => p.presetId === item.presetId
                        );
                        return (
                          <button
                            key={item.presetId}
                            type="button"
                            className="ap-grid-card"
                            onClick={() => selectCatalogItemForWizard(item)}
                          >
                            <CliProviderIcon presetId={item.presetId} size={18} />
                            <span className="ap-grid-card-name">{item.name}</span>
                            {item.badge && (
                              <span className="ap-grid-card-early">{item.badge}</span>
                            )}
                            {!item.badge && alreadyAdded && (
                              <span className="ap-grid-card-added">已添加</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Divider: 或从 ACP Registry 中选择 */}
                  <div className="ap-registry-divider">
                    <span>或从 ACP Registry 中选择</span>
                  </div>

                  {/* Search + Manual Local ACP Command */}
                  <div className="ap-registry-toolbar">
                    <div className="ap-registry-search-wrap">
                      <Search size={14} color="#9ca3af" />
                      <input
                        className="ap-registry-search-input"
                        placeholder="搜索智能体…"
                        value={registrySearch}
                        onChange={(e) => setRegistrySearch(e.target.value)}
                      />
                    </div>
                    <span className="ap-registry-manual-label">手动输入</span>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '6px 12px', fontSize: 12.4 }}
                      onClick={selectCustomAcpForWizard}
                    >
                      本地 ACP 命令
                    </button>
                  </div>

                  {/* ACP Registry List */}
                  <div className="ap-registry-list">
                    {filteredRegistry.map((item) => {
                      const alreadyAdded = configuredProviders.some(
                        (p) => p.presetId === item.presetId
                      );
                      return (
                        <div key={item.presetId} className="ap-registry-row">
                          <div className="ap-registry-row-icon">
                            <CliProviderIcon presetId={item.presetId} size={18} />
                          </div>
                          <div className="ap-registry-row-info">
                            <div className="ap-registry-row-name">{item.name}</div>
                            <div className="ap-registry-row-desc">{item.description}</div>
                          </div>
                          <div className="ap-registry-row-actions">
                            {item.docsUrl && (
                              <button
                                type="button"
                                className="icon-btn-sm"
                                title="打开官网文档"
                                onClick={() => window.piDesktop?.openExternalUrl(item.docsUrl!)}
                              >
                                <ExternalLink size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '4px 12px', fontSize: 12 }}
                              onClick={() => selectCatalogItemForWizard(item)}
                            >
                              {alreadyAdded ? '配置' : '添加'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* STEP 2: 标识与启动命令配置 */}
              {wizardStep === 2 && (
                <div className="ap-wizard-form">
                  <div className="ap-wizard-identity">
                    <div className="ap-wizard-identity-icon">
                      <CliProviderIcon
                        presetId={isCustomAcpMode ? 'custom-acp' : draftPreset?.presetId || 'custom-acp'}
                        size={19}
                      />
                    </div>
                    <div className="ap-wizard-identity-meta">
                      <div className="ap-wizard-identity-name">
                        {isCustomAcpMode ? '本地 ACP 命令' : draftPreset?.name}
                      </div>
                      <div className="ap-wizard-identity-sub">
                        {isCustomAcpMode
                          ? '通过标准 Agent Client Protocol (JSON-RPC stdio) 接入任意本地 CLI 智能体'
                          : draftPreset?.description}
                      </div>
                    </div>
                  </div>

                  <div className="pi-hform ap-wizard-hform">
                    <div className="pi-hform-row">
                      <label className="pi-hform-label">显示名称</label>
                      <div className="pi-hform-field">
                        <input
                          className="input-field"
                          placeholder={isCustomAcpMode ? '如 My Local Agent' : draftPreset?.name}
                          value={wizardName}
                          onChange={(e) => setWizardName(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="pi-hform-row">
                      <label className="pi-hform-label">
                        {isCustomAcpMode ? '可执行命令 *' : '自定义路径'}
                      </label>
                      <div className="pi-hform-field">
                        <input
                          className="input-field"
                          style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                          placeholder={
                            isCustomAcpMode
                              ? '如 my-agent 或 C:\\path\\to\\agent.exe'
                              : `留空自动探测 ${draftPreset?.defaultBinary || 'CLI'}`
                          }
                          value={wizardBinary}
                          onChange={(e) => setWizardBinary(e.target.value)}
                        />
                      </div>
                    </div>

                    {(isCustomAcpMode || draftPreset?.protocolKind === 'acp') && (
                      <div className="pi-hform-row">
                        <label className="pi-hform-label">ACP 参数</label>
                        <div className="pi-hform-field">
                          <input
                            className="input-field"
                            style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                            placeholder="如 acp 或 --experimental-acp"
                            value={wizardArgs}
                            onChange={(e) => setWizardArgs(e.target.value)}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ap-wizard-footer has-left">
                    <button
                      type="button"
                      className="ap-wizard-ghost-btn"
                      onClick={() => setWizardStep(1)}
                    >
                      上一步
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={commitWizardStep2}
                    >
                      继续
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3: 登录与连接检查（Quiet UI 扁平单焦点布局） */}
              {wizardStep === 3 && createdProviderId && (() => {
                const isInstalled = createdInfo ? createdInfo.installed : true;
                const isLoggedIn = Boolean(createdInfo?.loggedIn);
                const isActiveLoginFlow = Boolean(
                  loginSession &&
                    loginSession.engine === createdProviderId &&
                    loginSession.state !== 'cancelled'
                );
                const testResult = testResults[createdProviderId];
                const isPiProvider =
                  configuredProviders.find((p) => p.id === createdProviderId)?.protocol === 'pi-rpc';
                const isCodexProvider = createdInfo?.protocolKind === 'codex-app-server';
                const statusLabel = !createdInfo
                  ? '检测中…'
                  : !isInstalled
                    ? '未安装'
                    : isLoggedIn
                      ? isCodexProvider ? 'CLI 已登录' : '已认证'
                      : isCodexProvider && createdInfo.authState === 'unchecked' ? '待验证' : '未登录';
                const statusTone = !createdInfo
                  ? 'muted'
                  : !isInstalled
                    ? 'warn'
                    : isLoggedIn
                      ? 'ok'
                      : 'muted';
                const credentialSummary = (() => {
                  if (!createdInfo) return '正在读取本机配置…';
                  if (!isInstalled) return '本机未检测到可执行文件';
                  if (createdInfo.authDetail) {
                    const cleaned = createdInfo.authDetail.replace(/^已认证\s*[·•]\s*/, '');
                    return cleaned;
                  }
                  return isLoggedIn ? '本机凭据已就绪' : '请完成授权或配置 API Key';
                })();

                return (
                  <div className="ap-wizard-form ap-wizard-login-view">
                    {/* Calm Identity & Status Header Strip (no box-in-box) */}
                    <div className="ap-wizard-identity">
                      <div className="ap-wizard-identity-icon">
                        <CliProviderIcon
                          presetId={createdInfo?.presetId || draftPreset?.presetId || 'custom-acp'}
                          size={19}
                        />
                      </div>
                      <div className="ap-wizard-identity-meta">
                        <div className="ap-wizard-identity-name-row">
                          <span className="ap-wizard-identity-name">
                            {createdInfo?.name || wizardName || '智能体提供方'}
                          </span>
                          <span className={`ap-status-inline ${statusTone}`}>
                            <span className={`ap-status-dot ${statusTone}`} aria-hidden="true" />
                            <span>{statusLabel}</span>
                          </span>
                        </div>
                        <div className="ap-wizard-identity-sub mono-aware">
                          {credentialSummary}
                        </div>
                      </div>

                      <div className="ap-wizard-identity-tools">
                        {isInstalled && (
                          <button
                            type="button"
                            className="ap-quiet-tool-btn"
                            disabled={testingId === createdProviderId}
                            onClick={() => handleTestEngine(createdProviderId)}
                          >
                            <PlugZap size={12.5} />
                            <span>{testingId === createdProviderId ? '测试中…' : '测试连接'}</span>
                          </button>
                        )}
                        <CodexTooltip
                          label={refreshDone ? '状态已更新' : '刷新状态'}
                          placement="top"
                        >
                          <button
                            type="button"
                            className="icon-btn-sm ap-quiet-icon-btn"
                            disabled={checking}
                            onClick={() => refreshEngines(true, true)}
                            aria-label="刷新状态"
                          >
                            {refreshDone ? (
                              <Check size={13.5} className="ap-icon-ok" />
                            ) : (
                              <RefreshCw size={13.5} className={checking ? 'spin' : ''} />
                            )}
                          </button>
                        </CodexTooltip>
                      </div>
                    </div>

                    {/* Subtle inline connection test result (hairline note, no loud banner) */}
                    {testResult && (
                      <div className={`ap-inline-status ${testResult.ok ? 'ok' : 'err'}`}>
                        <span
                          className={`ap-status-dot ${testResult.ok ? 'ok' : 'err'}`}
                          aria-hidden="true"
                        />
                        <span className="ap-inline-status-text">{testResult.message}</span>
                        <button
                          type="button"
                          className="icon-btn-sm ap-inline-status-close"
                          onClick={() =>
                            setTestResults((prev) => {
                              const next = { ...prev };
                              delete next[createdProviderId];
                              return next;
                            })
                          }
                          aria-label="关闭测试结果"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    )}

                    {/* Main Contextual Auth Area */}
                    <div className="ap-wizard-login-body">
                      {!isInstalled ? (
                        <div className="ap-auth-embedded">
                          <div className="ap-login-box-desc">
                            本机尚未检测到 <b>{createdInfo?.name || wizardName}</b> 命令行工具，安装后即可继续登录。
                          </div>
                          {createdInfo?.installCommand && (
                            <div className="ap-cmd-row">
                              <Terminal size={12.5} className="ap-cmd-row-icon" />
                              <code>{createdInfo.installCommand}</code>
                              <button
                                type="button"
                                className="ap-quiet-link-btn"
                                onClick={() => {
                                  navigator.clipboard
                                    ?.writeText(createdInfo.installCommand)
                                    .catch(() => {});
                                  setCopiedInstallCmd(true);
                                  if (copiedInstallTimerRef.current) {
                                    window.clearTimeout(copiedInstallTimerRef.current);
                                  }
                                  copiedInstallTimerRef.current = window.setTimeout(() => {
                                    setCopiedInstallCmd(false);
                                  }, 1600);
                                }}
                              >
                                {copiedInstallCmd ? (
                                  <>
                                    <Check size={12} className="ap-icon-ok" />
                                    <span>已复制</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} />
                                    <span>复制</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                          <div className="ap-auth-action-row">
                            {createdInfo?.installCommand && (
                              <button
                                type="button"
                                className="btn btn-blue"
                                onClick={() => handleInstallEngine(createdProviderId)}
                              >
                                <Download size={13} />
                                <span>安装官方 CLI</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn"
                              disabled={checking}
                              onClick={() => refreshEngines(true, true)}
                            >
                              {refreshDone ? (
                                <Check size={13} className="ap-icon-ok" />
                              ) : (
                                <RefreshCw size={13} className={checking ? 'spin' : ''} />
                              )}
                              <span>{checking ? '检测中…' : refreshDone ? '已检测' : '我已安装，重新检测'}</span>
                            </button>
                          </div>
                        </div>
                      ) : isActiveLoginFlow ? (
                        renderInlineLoginBox(createdProviderId, { embedded: true })
                      ) : isLoggedIn ? (
                        <div className="ap-ready-section">
                          <div className="ap-ready-row">
                            <span className="ap-ready-hint">
                              当前凭据已就绪，可直接用于对话。
                            </span>
                            {isPiProvider ? (
                              <button
                                type="button"
                                className="ap-quiet-link-btn"
                                onClick={() => onOpenPiOAuth()}
                              >
                                <span>管理 OAuth 账户</span>
                                <ExternalLink size={12} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="ap-quiet-link-btn"
                                aria-expanded={wizardReauthOpen}
                                onClick={() => setWizardReauthOpen((v) => !v)}
                              >
                                <span>{wizardReauthOpen ? '收起凭据选项' : '切换账户或凭据'}</span>
                                <ChevronDown
                                  size={13}
                                  className={`ap-disclosure-chevron ${wizardReauthOpen ? 'open' : ''}`}
                                />
                              </button>
                            )}
                          </div>

                          {!isPiProvider && (
                            <div
                              className={`ap-accordion ${wizardReauthOpen ? 'open' : ''}`}
                              aria-hidden={!wizardReauthOpen}
                            >
                              <div className="ap-accordion-inner">
                                <div className="ap-reauth-divider" />
                                {renderCompatibleAuthPanel(createdProviderId, {
                                  embedded: true,
                                  primaryCta: false,
                                  loggedIn: true,
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        renderCompatibleAuthPanel(createdProviderId, {
                          embedded: true,
                          primaryCta: true,
                          loggedIn: false,
                        })
                      )}
                    </div>

                    <div className="ap-wizard-footer has-left">
                      <button
                        type="button"
                        className="ap-wizard-ghost-btn"
                        onClick={() => setWizardStep(2)}
                      >
                        上一步
                      </button>
                      <button
                        type="button"
                        className={isInstalled && isLoggedIn ? 'btn btn-primary' : 'btn'}
                        onClick={() => setAddModalOpen(false)}
                      >
                        {isInstalled && isLoggedIn ? '完成' : !isInstalled ? '稍后配置' : '稍后登录'}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
