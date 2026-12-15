import React, { useEffect, useMemo, useState } from 'react';
import { readCliDetection } from '../cli-detection';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import {
  Pencil,
  Check,
  X,
  RefreshCw,
  FolderOpen,
  Sparkles,
  Download,
  Radar,
  FolderInput,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Plus,
  Trash2,
  Mic,
  Archive,
  ArchiveRestore,
  Search,
  Info,
  Folder,
  ListFilter,
  ChevronDown,
  MoreHorizontal,
} from 'lucide-react';
import { ApprovalModePicker } from './ApprovalModePicker';
import { CodexTooltip } from './CodexTooltip';
import { PiConfigManager } from './PiConfigManager';
import { PluginsView, type ExtensionTab } from './PluginsView';
import { UsageAnalyticsView } from './UsageAnalyticsView';
import { MemoryPersonalizationPanel } from './MemoryPersonalizationPanel';
import { BrowserSettingsPanel } from './BrowserSettingsPanel';
import { AppearanceSettingsPanel } from './AppearanceSettingsPanel';
import { useVoiceModelInstall } from './useVoiceModelInstall';
import { CliProviderIcon } from './CliProviderIcons';
import type { CodexSettingsTab } from './SettingsSidebar';
import { workspaceProfile } from '../workspace-profile';
import { STANDALONE_CONVERSATIONS_PROJECT_ID } from '../types/pi';
import type {
  AgentTeamRoleModels,
  AppSettings,
  CliEngineInfo,
  DiscoveredExternalSkill,
  InstalledPlugin,
  ManagedRule,
  ManagedSkill,
  PermissionMode,
  PiModel,
  ProjectItem,
  ThreadItem,
  VoiceSttEngine,
} from '../types/pi';

interface SettingsViewProps {
  updateVersion?: string | null;
  activeTab: CodexSettingsTab;
  onSelectTab: (tab: CodexSettingsTab) => void;
  extensionsTab: ExtensionTab;
  onExtensionsTabChange: (tab: ExtensionTab) => void;
  settings: AppSettings;
  availableModels: PiModel[];
  providerDisplayNames?: Record<string, string>;
  plugins: InstalledPlugin[];
  rules: ManagedRule[];
  skills: ManagedSkill[];
  projects: ProjectItem[];
  threads: ThreadItem[];
  activeProjectId?: string;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshSkills: () => Promise<void>;
  onUpdateProjectSkillOverride: (
    projectId: string,
    skillId: string,
    value: boolean | 'inherit'
  ) => Promise<void>;
  onUnarchiveThread: (threadId: string) => Promise<void>;
  onOpenArchivedThread: (threadId: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const TEAM_ROLES: Array<{
  key: keyof AgentTeamRoleModels;
  title: string;
  badge: string;
  desc: string;
}> = [
  {
    key: 'scout',
    title: 'Scout（侦察）',
    badge: '只读检索',
    desc: '快速检索代码库、定位文件与关键符号，适合分配高速轻量模型',
  },
  {
    key: 'planner',
    title: 'Planner（规划）',
    badge: '方案设计',
    desc: '拆解复杂需求、梳理架构与边界条件，适合分配强推理模型',
  },
  {
    key: 'worker',
    title: 'Worker（开发）',
    badge: '编码执行',
    desc: '独立编写与修改代码、运行命令与验证，适合分配主力编程模型',
  },
  {
    key: 'reviewer',
    title: 'Reviewer（审查）',
    badge: '独立审查',
    desc: '以独立视角审查代码质量、缺陷与回归风险，适合分配不同厂商模型交叉复核',
  },
];

interface InlineEditableRowProps {
  title: string;
  description: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  onCommit: (nextValue: string) => void;
}

const InlineEditableRow: React.FC<InlineEditableRowProps> = ({
  title,
  description,
  value,
  placeholder,
  maxLength,
  onCommit,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const save = () => {
    setEditing(false);
    if (draft !== value) {
      onCommit(draft);
    }
  };

  return (
    <div className="codex-setting-row">
      <div className="codex-setting-meta">
        <div className="codex-setting-title">{title}</div>
        <div className="codex-setting-desc">{description}</div>
      </div>

      <div className="codex-setting-control">
        {editing ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              autoFocus
              className="input-field"
              style={{ width: 230, maxWidth: '100%', padding: '5px 9px', fontSize: 13 }}
              value={draft}
              maxLength={maxLength}
              placeholder={placeholder}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save();
                if (e.key === 'Escape') {
                  setDraft(value);
                  setEditing(false);
                }
              }}
            />
            <button className="icon-btn-sm" onClick={save} title="保存">
              <Check size={14} color="#16a34a" />
            </button>
            <button
              className="icon-btn-sm"
              onClick={() => {
                setDraft(value);
                setEditing(false);
              }}
              title="取消"
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <button
            className="codex-inline-edit-trigger"
            onClick={() => setEditing(true)}
            title="点击编辑"
          >
            <span className="codex-setting-value">{value || placeholder || '未设置'}</span>
            <Pencil size={13} strokeWidth={1.7} color="#8b92a1" />
          </button>
        )}
      </div>
    </div>
  );
};

interface SwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

const SwitchRow: React.FC<SwitchRowProps> = ({ title, description, checked, onChange }) => (
  <div className="codex-setting-row">
    <div className="codex-setting-meta">
      <div className="codex-setting-title">{title}</div>
      <div className="codex-setting-desc">{description}</div>
    </div>
    <div className="codex-setting-control">
      <button type="button" role="switch" aria-label={title} aria-checked={checked}
        className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
        <span className="switch-thumb" />
      </button>
    </div>
  </div>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  updateVersion,
  activeTab,
  onSelectTab,
  extensionsTab,
  onExtensionsTabChange,
  settings,
  availableModels,
  providerDisplayNames,
  plugins,
  rules,
  skills,
  projects,
  threads,
  activeProjectId,
  onSaveSettings,
  onRefreshSkills,
  onUpdateProjectSkillOverride,
  onUnarchiveThread,
  onOpenArchivedThread,
  onDeleteThread,
  onNotify,
}) => {
  const [archivedSearch, setArchivedSearch] = useState('');
  const [archivedTimeFilter, setArchivedTimeFilter] = useState<'all' | '7d' | '30d' | 'older'>('all');
  const [archivedProjectFilter, setArchivedProjectFilter] = useState<string>('all');
  const [archivedOpenMenu, setArchivedOpenMenu] = useState<string | null>(null);
  const [cliEngines, setCliEngines] = useState<CliEngineInfo[]>([]);
  const [appVersion, setAppVersion] = useState<string>('');

  useEffect(() => {
    let active = true;
    window.piDesktop
      ?.getAppVersion?.()
      .then((ver) => {
        if (active && ver) setAppVersion(ver);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!archivedOpenMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-archived-menu]')) return;
      setArchivedOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setArchivedOpenMenu(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [archivedOpenMenu]);
  const [checking, setChecking] = useState(false);
  const [promptDraft, setPromptDraft] = useState(settings.appendSystemPrompt);
  const [scannedSkills, setScannedSkills] = useState<DiscoveredExternalSkill[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<PiModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Pi native compaction settings (~/.pi/agent/settings.json -> compaction)
  const [piSettingsDoc, setPiSettingsDoc] = useState<Record<string, any>>({});
  const [reserveTokensDraft, setReserveTokensDraft] = useState('16384');
  const [keepRecentDraft, setKeepRecentDraft] = useState('20000');
  const [addingOverride, setAddingOverride] = useState(false);
  const [overrideModelDraft, setOverrideModelDraft] = useState('');
  const [overrideReserveDraft, setOverrideReserveDraft] = useState('100000');
  const [overrideKeepDraft, setOverrideKeepDraft] = useState('25000');

  // Voice STT / TTS settings drafts (for 设置 -> 常规 -> 语音输入与播报)
  const [voiceEngineDraft, setVoiceEngineDraft] = useState<VoiceSttEngine>(
    settings.voice?.sttEngine === 'api' ? 'api' : 'local-paraformer'
  );
  const [voiceUrlDraft, setVoiceUrlDraft] = useState(settings.voice?.sttBaseUrl ?? '');
  const [voiceModelDraft, setVoiceModelDraft] = useState(settings.voice?.sttModel ?? '');
  const [voiceKeyDraft, setVoiceKeyDraft] = useState(settings.voice?.sttApiKey ?? '');
  const [hasLocalParaformer, setHasLocalParaformer] = useState<boolean | null>(null);
  const [localParaformerLabel, setLocalParaformerLabel] = useState('本地离线 Paraformer-zh（实时流式 · 自动标点）');
  const voiceModel = useVoiceModelInstall();
  const voiceModelReady = hasLocalParaformer || voiceModel.installed;

  useEffect(() => {
    setVoiceEngineDraft(settings.voice?.sttEngine === 'api' ? 'api' : 'local-paraformer');
    setVoiceUrlDraft(settings.voice?.sttBaseUrl ?? '');
    setVoiceModelDraft(settings.voice?.sttModel ?? '');
    setVoiceKeyDraft(settings.voice?.sttApiKey ?? '');
  }, [
    settings.voice?.sttEngine,
    settings.voice?.sttBaseUrl,
    settings.voice?.sttModel,
    settings.voice?.sttApiKey,
  ]);

  useEffect(() => {
    if (activeTab !== 'general') return;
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
  }, [activeTab]);

  const effectiveModels = useMemo(() => {
    const source = fetchedModels.length > 0 ? fetchedModels : availableModels;
    const dedup = new Map<string, PiModel>();
    for (const m of source) {
      if (m?.provider && m?.id) {
        dedup.set(`${m.provider}/${m.id}`, m);
      }
    }
    return Array.from(dedup.values());
  }, [fetchedModels, availableModels]);

  const groupedModels = useMemo(() => {
    const map = new Map<string, PiModel[]>();
    for (const m of effectiveModels) {
      const list = map.get(m.provider) ?? [];
      list.push(m);
      map.set(m.provider, list);
    }
    return Array.from(map.entries());
  }, [effectiveModels]);

  const refreshConnectedModels = async (silent = false) => {
    setLoadingModels(true);
    try {
      const list = await window.piDesktop?.listAvailableModels();
      if (Array.isArray(list)) {
        setFetchedModels(list);
        if (!silent) onNotify(`已同步 ${list.length} 个已接入模型`);
      }
    } catch {
      if (!silent) onNotify('读取已接入模型失败，请确认已完成模型认证或配置');
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    const onConfigUpdated = () => {
      refreshConnectedModels(true);
    };
    window.addEventListener('pi-config-updated', onConfigUpdated);
    return () => window.removeEventListener('pi-config-updated', onConfigUpdated);
  }, []);

  const loadPiCompactionSettings = async () => {
    try {
      const res = await window.piDesktop?.readPiConfigFiles();
      const raw = res?.files?.['settings.json']?.content;
      const parsed = raw ? JSON.parse(raw) : {};
      const doc = parsed && typeof parsed === 'object' ? parsed : {};
      setPiSettingsDoc(doc);
      const comp = doc.compaction && typeof doc.compaction === 'object' ? doc.compaction : {};
      setReserveTokensDraft(
        String(
          typeof comp.reserveTokens === 'number' && comp.reserveTokens >= 0
            ? comp.reserveTokens
            : 16384
        )
      );
      setKeepRecentDraft(
        String(
          typeof comp.keepRecentTokens === 'number' && comp.keepRecentTokens >= 0
            ? comp.keepRecentTokens
            : 20000
        )
      );
    } catch {
      // ignore invalid json
    }
  };

  const savePiCompactionPatch = async (
    patch: {
      enabled?: boolean;
      reserveTokens?: number;
      keepRecentTokens?: number;
      modelOverrides?: Record<string, { reserveTokens?: number; keepRecentTokens?: number }>;
    },
    toastMsg = '已更新上下文压缩配置（写入 settings.json）'
  ) => {
    try {
      // Re-read latest settings.json before merging so we never clobber other fields
      const res = await window.piDesktop?.readPiConfigFiles();
      let latestDoc: Record<string, any> = { ...piSettingsDoc };
      try {
        const raw = res?.files?.['settings.json']?.content;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') latestDoc = parsed;
        }
      } catch {
        // fallback to in-memory doc
      }

      const prevComp =
        latestDoc.compaction && typeof latestDoc.compaction === 'object'
          ? { ...latestDoc.compaction }
          : {};
      const nextComp: Record<string, any> = {
        ...prevComp,
        ...patch,
      };
      if (
        nextComp.modelOverrides &&
        typeof nextComp.modelOverrides === 'object' &&
        Object.keys(nextComp.modelOverrides).length === 0
      ) {
        delete nextComp.modelOverrides;
      }

      const nextDoc = { ...latestDoc, compaction: nextComp };
      await window.piDesktop?.writePiConfigFile(
        'settings.json',
        JSON.stringify(nextDoc, null, 2)
      );
      setPiSettingsDoc(nextDoc);
      if (typeof nextComp.reserveTokens === 'number') {
        setReserveTokensDraft(String(nextComp.reserveTokens));
      }
      if (typeof nextComp.keepRecentTokens === 'number') {
        setKeepRecentDraft(String(nextComp.keepRecentTokens));
      }
      onNotify(toastMsg);
    } catch (err: any) {
      onNotify(`保存压缩配置失败：${err?.message || String(err)}`);
    }
  };

  useEffect(() => {
    if ((activeTab === 'agent-team' || activeTab === 'personalization') && effectiveModels.length === 0) {
      refreshConnectedModels(true);
    }
    if (activeTab === 'personalization') {
      loadPiCompactionSettings();
    }
  }, [activeTab]);

  useEffect(() => {
    setPromptDraft(settings.appendSystemPrompt);
  }, [settings.appendSystemPrompt]);

  const checkCliEngines = async () => {
    setChecking(true);
    try {
      const res = await readCliDetection();
      setCliEngines(res.engines);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '智能体检测失败，请重试。');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'account') {
      void checkCliEngines();
    }
  }, [activeTab, settings.cliProviders, settings.piBinaryPath]);

  const patchAndNotify = async (patch: Partial<AppSettings>, message = '已保存更改') => {
    await onSaveSettings(patch);
    onNotify(message);
  };

  const handleScanExternal = async () => {
    setScanning(true);
    try {
      const activeProj = projects.find((p) => p.id === activeProjectId);
      const list = await window.piDesktop?.scanExternalSkills(activeProj?.path);
      setScannedSkills(list ?? []);
    } finally {
      setScanning(false);
    }
  };

  const handleImportExternal = async (item: DiscoveredExternalSkill) => {
    try {
      const imported = await window.piDesktop?.importSkill(item.path, 'copy');
      await onRefreshSkills();
      setScannedSkills((prev) =>
        prev ? prev.map((x) => (x.path === item.path ? { ...x, alreadyImported: true } : x)) : null
      );
      if (imported) onNotify(`已导入 Skill 副本：${imported.name}`);
    } catch (err: any) {
      onNotify(`导入失败：${err?.message || String(err)}`);
    }
  };

  const handlePickImportFolder = async () => {
    const picked = await window.piDesktop?.pickSkillPath('folder');
    if (!picked) return;
    try {
      const imported = await window.piDesktop?.importSkill(picked, 'copy');
      await onRefreshSkills();
      if (imported) onNotify(`已导入 Skill：${imported.name}`);
    } catch (err: any) {
      onNotify(`导入失败：${err?.message || String(err)}`);
    }
  };

  if (activeTab === 'config') {
    return (
      <PiConfigManager
        settings={settings}
        onSaveAppSettings={patchAndNotify}
        onNotify={onNotify}
      />
    );
  }

  if (activeTab === 'skills') {
    return (
      <PluginsView
        embeddedInSettings
        tab={extensionsTab}
        onTabChange={onExtensionsTabChange}
        plugins={plugins}
        rules={rules}
        skills={skills}
        projects={projects}
        activeProjectId={activeProjectId}
        cliProviders={settings.cliProviders}
        disableExtensions={settings.disableExtensions}
        onRefreshSkills={onRefreshSkills}
        onUpdateProjectSkillOverride={onUpdateProjectSkillOverride}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="codex-settings-canvas">
      <div className="codex-settings-container">
        {activeTab === 'diagnostics' && <DiagnosticsPanel />}
        {activeTab === 'account' && (() => {
          const enabledCliEngines = cliEngines.filter((e) => e.enabled);
          const displayEngines = enabledCliEngines.length > 0 ? enabledCliEngines : cliEngines;
          const installedCount = displayEngines.filter((e) => e.installed).length;
          const protocolSet = new Set(
            (settings.cliProviders ?? [])
              .filter((p) => p.enabled)
              .map((p) => p.protocol)
          );
          const protocolLabels = [
            protocolSet.has('codex-app-server') ? 'Codex App Server' : null,
            protocolSet.has('acp') ? 'ACP (Agent Client Protocol)' : null,
            protocolSet.has('pi-rpc') || protocolSet.size === 0 ? 'Pi RPC (JSONL)' : null,
          ].filter(Boolean) as string[];
          const enabledProviderOptions = (settings.cliProviders ?? []).filter((p) => p.enabled);

          return (
            <>
              <h1 className="codex-settings-h1">账户</h1>
              <p className="codex-settings-sub">
                查看你的工作区资料、本机已接入的多 CLI 运行时状态与统一通信协议
              </p>

              <div className="codex-settings-section">
                <div className="codex-settings-section-title">详细信息</div>

                <InlineEditableRow
                  title="姓名"
                  description="显示在设置侧边栏、工作区和本地代码评论中，头像自动取姓名首字"
                  value={settings.userDisplayName}
                  placeholder="Workspace"
                  onCommit={(v) => {
                    void patchAndNotify(workspaceProfile(v));
                  }}
                />

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">插件与技能</div>
                    <div className="codex-setting-desc">
                      默认隔离本机旧全局技能，支持所有 CLI 通用或按单个 CLI 定向生效
                    </div>
                  </div>
                  <div className="codex-setting-control">
                    <button
                      className="codex-inline-edit-trigger"
                      onClick={() => onSelectTab('skills')}
                    >
                      <span className="codex-setting-value">
                        独立隔离 · 已启用 {skills.filter((s) => s.enabled).length} 项
                      </span>
                      <Sparkles size={13} color="#2563eb" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="codex-settings-section">
                <div
                  className="codex-settings-section-title"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    AI CLI 运行时状态
                    {displayEngines.length > 0 && (
                      <span style={{ fontWeight: 400, fontSize: 12, color: '#8b92a1', marginLeft: 8 }}>
                        （已安装 {installedCount} / {displayEngines.length}）
                      </span>
                    )}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => {
                        onSelectTab('config');
                        window.setTimeout(() => {
                          window.dispatchEvent(new CustomEvent('open-agent-providers'));
                        }, 30);
                      }}
                    >
                      管理智能体提供方
                    </button>
                    <button
                      type="button"
                      className="icon-btn-sm"
                      onClick={() => void checkCliEngines()}
                      disabled={checking}
                      title="重新检测本机全部 CLI"
                    >
                      <RefreshCw size={13} className={checking ? 'spin' : ''} />
                    </button>
                  </div>
                </div>

                {displayEngines.length === 0 ? (
                  <div className="codex-setting-row">
                    <div className="codex-setting-meta">
                      <div className="codex-setting-title">
                        {checking ? '正在检测本机已安装的 AI CLI…' : '暂未检测到已启用的 CLI 引擎'}
                      </div>
                      <div className="codex-setting-desc">
                        可在「配置 → 智能体提供方」中启用或添加 Codex、Antigravity、Pi、Claude 等代理
                      </div>
                    </div>
                  </div>
                ) : (
                  displayEngines.map((eng) => {
                    const isReady = eng.installed && eng.authState !== 'unauthenticated';
                    const statusColor = !eng.installed
                      ? '#94a3b8'
                      : eng.authState === 'unauthenticated'
                        ? '#d97706'
                        : '#16a34a';
                    const statusLabel = eng.detectionFailed ? '检测失败' : !eng.installed
                      ? '未安装'
                      : eng.authState === 'unauthenticated'
                        ? `${eng.protocolKind === 'pi-rpc' ? '已安装 · 待配置模型' : '待登录'}${eng.version ? ` · v${eng.version}` : ''}`
                        : eng.version
                          ? `${eng.name} v${eng.version}`
                          : '已就绪';
                    const protoShort =
                      eng.protocolKind === 'codex-app-server'
                        ? 'App Server'
                        : eng.protocolKind === 'acp'
                          ? 'ACP'
                          : 'Pi RPC';
                    return (
                      <div className="codex-setting-row" key={eng.engine}>
                        <div className="codex-setting-meta">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <CliProviderIcon presetId={eng.presetId} size={15} />
                            <span className="codex-setting-title">{eng.name}</span>
                            <span className="sidebar-brand-pill">{protoShort}</span>
                          </div>
                          <div className="codex-setting-desc" style={{ wordBreak: 'break-all' }}>
                            {eng.protocolKind === 'pi-rpc' && eng.authState === 'unauthenticated'
                              ? eng.authDetail
                              : eng.resolvedPath || eng.authDetail || eng.installCommand || '未检测到可执行文件'}
                          </div>
                        </div>
                        <div className="codex-setting-control">
                          <span
                            className="codex-setting-value"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              color: statusColor,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isReady ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                            {statusLabel}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="codex-settings-section">
                <div className="codex-settings-section-title">Sigma Desk 工作台架构</div>

                {enabledProviderOptions.length > 0 && (
                  <div className="codex-setting-row">
                    <div className="codex-setting-meta">
                      <div className="codex-setting-title">默认 CLI</div>
                      <div className="codex-setting-desc">
                        新聊天优先沿用输入框上次选择的 CLI；没有可用的最近选择时，使用此默认值。
                      </div>
                    </div>
                    <div className="codex-setting-control">
                      <select
                        className="codex-inline-select"
                        style={{ minWidth: 165 }}
                        value={settings.defaultEngine || enabledProviderOptions[0].id}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const label =
                            enabledProviderOptions.find((p) => p.id === nextId)?.displayName || nextId;
                          void patchAndNotify(
                            { defaultEngine: nextId },
                            `默认 CLI 已切换为 ${label}`
                          );
                        }}
                      >
                        {enabledProviderOptions.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">多引擎通信协议</div>
                    <div className="codex-setting-desc">
                      桌面宿主与本机各类 AI CLI 子进程之间的统一调度控制通道
                    </div>
                  </div>
                  <div
                    className="codex-setting-control"
                    style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}
                  >
                    {protocolLabels.map((label) => (
                      <span key={label} className="sidebar-brand-pill" style={{ fontSize: 11, padding: '3px 9px' }}>
                        {label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">离线语音转写</div>
                    <div className="codex-setting-desc">
                      当前用于输入框实时听写与语音对话模式的本地/云端识别引擎
                    </div>
                  </div>
                  <div className="codex-setting-control">
                    <button
                      className="codex-inline-edit-trigger"
                      onClick={() => onSelectTab('general')}
                    >
                      <span className="codex-setting-value">
                        {settings.voice?.sttEngine === 'api'
                          ? '语音转写 API'
                          : 'Paraformer-zh INT8 · 实时流式'}
                      </span>
                      <Mic size={13} color="#2563eb" />
                    </button>
                  </div>
                </div>

                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">软件版本</div>
                    <div className="codex-setting-desc">
                      当前安装的 Sigma Desk 桌面客户端版本
                    </div>
                  </div>
                  <div
                    className="codex-setting-control"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}
                  >
                    <span
                      className="codex-setting-value"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {appVersion ? `v${appVersion}` : '—'}
                    </span>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => void window.piDesktop?.checkForUpdates()}
                    >
                      {updateVersion ? `更新至 v${updateVersion}` : '检查更新'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          );
        })()}

        {activeTab === 'appearance' && (
          <AppearanceSettingsPanel
            appearance={settings.appearance}
            onSaveAppearance={(appearance, toast) => patchAndNotify({ appearance }, toast)}
          />
        )}

        {activeTab === 'usage' && (
          <UsageAnalyticsView
            projects={projects}
            threads={threads}
            skills={skills}
            settings={settings}
            onSaveSettings={patchAndNotify}
            onOpenSkills={() => onSelectTab('skills')}
          />
        )}

        {activeTab === 'agent-team' && (
          <>
            <h1 className="codex-settings-h1">智能体团队</h1>
            <p className="codex-settings-sub">
              为不同专职子智能体分配已接入的模型，并支持主智能体按子任务动态调度多模型并行协作
            </p>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">协作开关</div>

              <SwitchRow
                title="启用智能体团队协作"
                description="开启后 Pi 可自动拆分复杂任务，并行或接力调度多个独立子智能体共同完成（与输入框菜单开关实时同步）"
                checked={Boolean(settings.agentTeamEnabled)}
                onChange={(v) => onSaveSettings({ agentTeamEnabled: v })}
              />

              <SwitchRow
                title="允许主智能体动态分配多模型"
                description="允许主智能体根据子任务特点，直接从你已接入的多个模型（如 DeepSeek / GPT / Claude / Qwen / Gemini）中选择不同模型并行执行"
                checked={settings.agentTeamAllowDynamicModels !== false}
                onChange={(v) => onSaveSettings({ agentTeamAllowDynamicModels: v })}
              />
            </div>

            <div className="codex-settings-section">
              <div
                className="codex-settings-section-title"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <span>
                  角色默认模型分配
                  <span style={{ fontWeight: 400, fontSize: 12, color: '#8b92a1', marginLeft: 8 }}>
                    （已探测 {effectiveModels.length} 个可用模型 · 留空则跟随当前会话模型）
                  </span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    disabled={loadingModels}
                    onClick={() => refreshConnectedModels(false)}
                  >
                    <RefreshCw size={12} className={loadingModels ? 'spin' : ''} />
                    <span>{loadingModels ? '同步中…' : '刷新模型'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() =>
                      patchAndNotify(
                        {
                          agentTeamRoleModels: {
                            scout: '',
                            planner: '',
                            worker: '',
                            reviewer: '',
                          },
                        },
                        '已将所有角色恢复为跟随当前会话模型'
                      )
                    }
                  >
                    <RotateCcw size={12} />
                    <span>全部恢复默认</span>
                  </button>
                </div>
              </div>

              {TEAM_ROLES.map((role) => {
                const currentVal = settings.agentTeamRoleModels?.[role.key] ?? '';
                const hasCurrentInList =
                  !currentVal ||
                  effectiveModels.some((m) => `${m.provider}/${m.id}` === currentVal);
                return (
                  <div className="codex-setting-row" key={role.key}>
                    <div className="codex-setting-meta">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="codex-setting-title">{role.title}</span>
                        <span className="sidebar-brand-pill">{role.badge}</span>
                      </div>
                      <div className="codex-setting-desc">{role.desc}</div>
                    </div>
                    <div className="codex-setting-control">
                      <select
                        className="codex-inline-select"
                        style={{ minWidth: 230, maxWidth: 290 }}
                        value={currentVal}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          patchAndNotify(
                            {
                              agentTeamRoleModels: {
                                ...(settings.agentTeamRoleModels ?? {}),
                                [role.key]: nextVal,
                              },
                            },
                            nextVal
                              ? `已将 ${role.title} 指定为 ${nextVal}`
                              : `${role.title} 已恢复跟随当前模型`
                          );
                        }}
                      >
                        <option value="">跟随当前会话模型（留空）</option>
                        {!hasCurrentInList && (
                          <option value={currentVal}>{currentVal}（已保存）</option>
                        )}
                        {groupedModels.map(([provider, models]) => (
                          <optgroup
                            key={provider}
                            label={providerDisplayNames?.[provider] || provider}
                          >
                            {models.map((m) => {
                              const spec = `${m.provider}/${m.id}`;
                              return (
                                <option key={spec} value={spec}>
                                  {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                                </option>
                              );
                            })}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}

              {effectiveModels.length === 0 && !loadingModels && (
                <div className="pi-empty-card" style={{ marginTop: 12 }}>
                  暂未探测到已接入的模型。请先前往左侧「配置」完成 OAuth 订阅登录、API Key 认证或自定义 <code>models.json</code>，再点击上方「刷新模型」。
                </div>
              )}
            </div>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">调度优先级说明</div>
              <div className="pi-source-footer-note" style={{ marginTop: 12 }}>
                <div>
                  1. <b>主智能体动态指派</b>（开启上方开关且主智能体显式指定了子任务模型时优先生效）
                </div>
                <div>
                  2. <b>角色预设模型</b>（上方为 Scout / Planner / Worker / Reviewer 单独指定的模型）
                </div>
                <div>
                  3. <b>当前会话模型</b>（留空或未指定时自动继承当前对话选中的模型）
                </div>
              </div>
            </div>
          </>
        )}

        {activeTab === 'general' && (
          <>
            <h1 className="codex-settings-h1">常规</h1>
            <p className="codex-settings-sub">管理新建对话的默认批准方式与网络自动恢复</p>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">输入框</div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">排队消息</div>
                  <div className="codex-setting-desc">
                    配置在智能体运行中发送追问消息的方式
                  </div>
                  <div className="codex-setting-sub-hint">
                    <span>键盘快捷键</span>
                    <CodexTooltip
                      label="运行中默认按此处设定发送；Shift+Enter 始终换行，Esc 中止当前运行"
                      placement="right"
                    >
                      <button type="button" className="codex-info-icon-btn">
                        <Info size={13} strokeWidth={1.8} />
                      </button>
                    </CodexTooltip>
                  </div>
                </div>
                <div className="codex-setting-control">
                  <div className="appearance-segmented" role="radiogroup" aria-label="排队消息方式">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={(settings.queuedMessageMode ?? 'steer') === 'queue'}
                      className={(settings.queuedMessageMode ?? 'steer') === 'queue' ? 'active' : ''}
                      onClick={() => patchAndNotify({ queuedMessageMode: 'queue' })}
                    >
                      排队
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={(settings.queuedMessageMode ?? 'steer') === 'steer'}
                      className={(settings.queuedMessageMode ?? 'steer') === 'steer' ? 'active' : ''}
                      onClick={() => patchAndNotify({ queuedMessageMode: 'steer' })}
                    >
                      立即发送
                    </button>
                  </div>
                </div>
              </div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">发送消息</div>
                  <div className="codex-setting-desc">
                    选择在聊天输入框中发送消息的按键
                  </div>
                </div>
                <div className="codex-setting-control">
                  <div className="appearance-segmented" role="radiogroup" aria-label="发送消息按键">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={(settings.sendMessageShortcut ?? 'enter') === 'enter'}
                      className={(settings.sendMessageShortcut ?? 'enter') === 'enter' ? 'active' : ''}
                      onClick={() => patchAndNotify({ sendMessageShortcut: 'enter' })}
                    >
                      Enter
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={(settings.sendMessageShortcut ?? 'enter') === 'ctrl+enter'}
                      className={(settings.sendMessageShortcut ?? 'enter') === 'ctrl+enter' ? 'active' : ''}
                      onClick={() => patchAndNotify({ sendMessageShortcut: 'ctrl+enter' })}
                    >
                      Ctrl+Enter
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">对话与执行</div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">默认执行权限</div>
                  <div className="codex-setting-desc">新建对话时默认使用的操作批准模式</div>
                </div>
                <div className="codex-setting-control">
                  <ApprovalModePicker
                    variant="settings"
                    value={settings.defaultPermissionMode}
                    onChange={(mode: PermissionMode) =>
                      patchAndNotify({ defaultPermissionMode: mode })
                    }
                  />
                </div>
              </div>

              <SwitchRow
                title="瞬时错误自动重试"
                description="遇到 429 速率限制或 5xx 服务过载时自动退避重试"
                checked={settings.autoRetry}
                onChange={(v) => patchAndNotify({ autoRetry: v })}
              />
            </div>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Mic size={14} />
                <span>语音输入与播报</span>
              </div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">语音识别引擎</div>
                  <div className="codex-setting-desc">
                    可安装 Paraformer-zh 离线模型，也可使用语音转写 API（Whisper / SenseVoice）。
                  </div>
                </div>
                <div className="codex-setting-control">
                  <div className="appearance-segmented" role="radiogroup" aria-label="语音识别引擎">
                    {(
                      [
                        { k: 'local-paraformer', label: '本地离线模型' },
                        { k: 'api', label: '语音转写 API' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.k}
                        type="button"
                        role="radio"
                        aria-checked={voiceEngineDraft === opt.k}
                        className={voiceEngineDraft === opt.k ? 'active' : ''}
                        onClick={() => {
                          setVoiceEngineDraft(opt.k);
                          void patchAndNotify(
                            {
                              voice: {
                                ...(settings.voice ?? {}),
                                sttEngine: opt.k,
                              },
                            },
                            `语音识别引擎已切换为：${opt.label}`
                          );
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {voiceEngineDraft === 'local-paraformer' && (
                <div className="codex-setting-row">
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">
                      {voiceModelReady ? localParaformerLabel : '本地离线 Paraformer-zh'}
                    </div>
                    <div className="codex-setting-desc">
                      {voiceModelReady ? '可离线实时转写和自动添加标点。' : hasLocalParaformer === false ? '安装后可离线转写，无需 API Key。' : '正在检查本地模型…'}
                    </div>
                    {voiceModel.error && !voiceModelReady && <p className="voice-model-error" role="alert">{voiceModel.error}</p>}
                  </div>
                  <div className="codex-setting-control">
                    {voiceModelReady ? <span
                      className="codex-setting-value"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        color: 'var(--success, #16a34a)',
                      }}
                    >
                      <CheckCircle2 size={14} /> 离线模型已就绪
                    </span> : hasLocalParaformer === false && (
                      <button className="btn" type="button" disabled={voiceModel.busy} onClick={() => void voiceModel.install()}>
                        {voiceModel.label}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {voiceEngineDraft === 'api' && (
                <div className="codex-setting-row" style={{ alignItems: 'flex-start' }}>
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">语音转写 API（SenseVoice / Whisper）</div>
                    <div className="codex-setting-desc">
                      支持硅基流动免费 SenseVoiceSmall、OpenAI Whisper、Groq 或本地自建 Whisper 服务（兼容 OpenAI /audio/transcriptions 接口）。
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {[
                        {
                          label: '硅基流动 SenseVoice (免费中文)',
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
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="voice-preset-pill"
                          onClick={() => {
                            setVoiceUrlDraft(preset.url);
                            setVoiceModelDraft(preset.model);
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div
                    className="codex-setting-control"
                    style={{ width: 290, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 7 }}
                  >
                    <input
                      className="input-field"
                      style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                      placeholder="接口地址（如 https://api.siliconflow.cn/v1）"
                      value={voiceUrlDraft}
                      onChange={(e) => setVoiceUrlDraft(e.target.value)}
                    />
                    <input
                      className="input-field"
                      style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                      placeholder="模型名称（如 FunAudioLLM/SenseVoiceSmall）"
                      value={voiceModelDraft}
                      onChange={(e) => setVoiceModelDraft(e.target.value)}
                    />
                    <input
                      type="password"
                      className="input-field"
                      style={{ fontSize: 12, padding: '6px 9px', fontFamily: 'var(--font-mono)' }}
                      placeholder="API Key（本地 Whisper 可留空）"
                      value={voiceKeyDraft}
                      onChange={(e) => setVoiceKeyDraft(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-blue"
                        style={{ padding: '4px 12px', fontSize: 12 }}
                        onClick={() =>
                          patchAndNotify(
                            {
                              voice: {
                                ...(settings.voice ?? {}),
                                sttEngine: 'api',
                                sttBaseUrl: voiceUrlDraft.trim(),
                                sttModel: voiceModelDraft.trim(),
                                sttApiKey: voiceKeyDraft.trim(),
                              },
                            },
                            '自定义语音 API 设置已保存'
                          )
                        }
                      >
                        保存 API 设置
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <SwitchRow
                title="语音对话模式自动朗读 AI 回复"
                description="点击输入框右下角蓝色声波进入语音对话模式时，自动调用 Windows 原生中文语音朗读回复"
                checked={settings.voice?.autoSpeakInVoiceMode !== false}
                onChange={(v) =>
                  patchAndNotify(
                    { voice: { ...(settings.voice ?? {}), autoSpeakInVoiceMode: v } },
                    v ? '已开启语音对话自动朗读' : '已关闭语音对话自动朗读'
                  )
                }
              />
            </div>
          </>
        )}

        {activeTab === 'browser' && (
          <BrowserSettingsPanel
            settings={settings}
            onSaveBrowserSettings={async (nextBrowser, toast) => {
              await patchAndNotify({ browser: nextBrowser }, toast);
            }}
            onNotify={onNotify}
          />
        )}

        {activeTab === 'personalization' && (
          <>
            <h1 className="codex-settings-h1">个性化</h1>
            <p className="codex-settings-sub">选择助手要记住的内容、自动学习规则、回复风格与上下文压缩策略</p>

            <MemoryPersonalizationPanel
              settings={settings}
              projects={projects}
              activeProjectId={activeProjectId}
              onSaveMemorySettings={async (nextMem, toast) => {
                await patchAndNotify({ memory: nextMem }, toast);
              }}
              onNotify={onNotify}
            />

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">上下文压缩（Pi）</div>

              <SwitchRow
                title="自动压缩上下文"
                description="剩余上下文空间低于预留值时由 Pi 自动总结压缩，避免长对话中断"
                checked={settings.autoCompaction}
                onChange={async (v) => {
                  await patchAndNotify({ autoCompaction: v });
                  await savePiCompactionPatch(
                    { enabled: v },
                    v ? '已开启自动压缩上下文' : '已关闭自动压缩上下文'
                  );
                }}
              />

              <SwitchRow
                title="增强压缩"
                description={settings.disableExtensions
                  ? 'Pi 扩展已停用。重新启用后，该选项才会生效。'
                  : '默认使用 Pi 原生压缩。开启后，当前模型会分段总结超长对话并保留部分用户原话，可能增加用量。适用于本地和云端模型。'}
                checked={settings.enhancedCompaction === true}
                onChange={(v) => patchAndNotify(
                  { enhancedCompaction: v },
                  settings.disableExtensions ? '已保存，启用 Pi 扩展后生效' :
                    v ? '已开启增强压缩，下次压缩时生效' : '已恢复 Pi 原生压缩'
                )}
              />

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">触发压缩预留空间（reserveTokens）</div>
                  <div className="codex-setting-desc">
                    当「当前占用 &gt; 窗口上限 − 此值」时自动压缩（Pi 默认 16,384；大窗口模型可调大以提前压缩省 Token）
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {[
                      { label: '16k (默认)', value: 16384 },
                      { label: '32k', value: 32768 },
                      { label: '64k', value: 65536 },
                      { label: '100k (大窗口推荐)', value: 100000 },
                    ].map((preset) => {
                      const active = Number(reserveTokensDraft) === preset.value;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          className={`tab-pill ${active ? 'active' : ''}`}
                          style={{
                            border: active ? '1px solid var(--border-focus)' : '1px solid var(--border-card)',
                            background: active ? 'var(--accent-blue-soft)' : 'var(--bg-subtle)',
                            color: active ? 'var(--accent-blue)' : 'var(--text-secondary)',
                          }}
                          onClick={() =>
                            savePiCompactionPatch(
                              { reserveTokens: preset.value },
                              `已设置触发预留空间为 ${preset.value.toLocaleString()} tokens`
                            )
                          }
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="codex-setting-control" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    className="input-field"
                    type="number"
                    min={0}
                    step={1024}
                    style={{ width: 124, padding: '6px 10px', fontFamily: 'var(--font-mono)' }}
                    value={reserveTokensDraft}
                    onChange={(e) => setReserveTokensDraft(e.target.value)}
                    onBlur={() => {
                      const n = Math.max(0, Math.floor(Number(reserveTokensDraft) || 0));
                      if (n !== (piSettingsDoc.compaction?.reserveTokens ?? 16384)) {
                        savePiCompactionPatch(
                          { reserveTokens: n },
                          `已设置触发预留空间为 ${n.toLocaleString()} tokens`
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = Math.max(0, Math.floor(Number(reserveTokensDraft) || 0));
                        savePiCompactionPatch(
                          { reserveTokens: n },
                          `已设置触发预留空间为 ${n.toLocaleString()} tokens`
                        );
                      }
                    }}
                  />
                  <span style={{ fontSize: 12, color: '#8b92a1', whiteSpace: 'nowrap' }}>tokens</span>
                </div>
              </div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">压缩保留近期内容（keepRecentTokens）</div>
                  <div className="codex-setting-desc">
                    压缩时原样保留的最近对话 Token 数量，更早的历史会被浓缩为结构化摘要（默认 20,000）
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {[
                      { label: '12k', value: 12000 },
                      { label: '20k (默认)', value: 20000 },
                      { label: '32k', value: 32000 },
                      { label: '50k', value: 50000 },
                    ].map((preset) => {
                      const active = Number(keepRecentDraft) === preset.value;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          className={`tab-pill ${active ? 'active' : ''}`}
                          style={{
                            border: active ? '1px solid var(--border-focus)' : '1px solid var(--border-card)',
                            background: active ? 'var(--accent-blue-soft)' : 'var(--bg-subtle)',
                            color: active ? 'var(--accent-blue)' : 'var(--text-secondary)',
                          }}
                          onClick={() =>
                            savePiCompactionPatch(
                              { keepRecentTokens: preset.value },
                              `已设置保留近期内容为 ${preset.value.toLocaleString()} tokens`
                            )
                          }
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="codex-setting-control" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    className="input-field"
                    type="number"
                    min={0}
                    step={1000}
                    style={{ width: 124, padding: '6px 10px', fontFamily: 'var(--font-mono)' }}
                    value={keepRecentDraft}
                    onChange={(e) => setKeepRecentDraft(e.target.value)}
                    onBlur={() => {
                      const n = Math.max(0, Math.floor(Number(keepRecentDraft) || 0));
                      if (n !== (piSettingsDoc.compaction?.keepRecentTokens ?? 20000)) {
                        savePiCompactionPatch(
                          { keepRecentTokens: n },
                          `已设置保留近期内容为 ${n.toLocaleString()} tokens`
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = Math.max(0, Math.floor(Number(keepRecentDraft) || 0));
                        savePiCompactionPatch(
                          { keepRecentTokens: n },
                          `已设置保留近期内容为 ${n.toLocaleString()} tokens`
                        );
                      }
                    }}
                  />
                  <span style={{ fontSize: 12, color: '#8b92a1', whiteSpace: 'nowrap' }}>tokens</span>
                </div>
              </div>

              {/* Per-model compaction overrides */}
              <div className="codex-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">按模型单独覆盖压缩阈值（modelOverrides）</div>
                    <div className="codex-setting-desc">
                      可为 500k 大窗口模型单独设置更大的预留空间，不影响 128k 小窗口模型
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 11px', fontSize: 12 }}
                    onClick={() => {
                      if (!addingOverride && effectiveModels.length > 0 && !overrideModelDraft) {
                        setOverrideModelDraft(`${effectiveModels[0].provider}/${effectiveModels[0].id}`);
                      }
                      setAddingOverride((v) => !v);
                    }}
                  >
                    <Plus size={13} />
                    <span>添加模型覆盖</span>
                  </button>
                </div>

                {addingOverride && (
                  <div className="pi-form-card" style={{ padding: 12 }}>
                    <div className="pi-form-grid">
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label className="pi-field-label">选择模型（provider/modelId）</label>
                        {effectiveModels.length > 0 ? (
                          <select
                            className="select-field"
                            value={overrideModelDraft}
                            onChange={(e) => setOverrideModelDraft(e.target.value)}
                          >
                            <option value="">请选择已接入模型…</option>
                            {groupedModels.map(([provider, models]) => (
                              <optgroup key={provider} label={provider}>
                                {models.map((m) => {
                                  const spec = `${m.provider}/${m.id}`;
                                  return (
                                    <option key={spec} value={spec}>
                                      {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                                    </option>
                                  );
                                })}
                              </optgroup>
                            ))}
                          </select>
                        ) : (
                          <input
                            className="input-field"
                            placeholder="例如 openai-codex/gpt-5.3-codex"
                            value={overrideModelDraft}
                            onChange={(e) => setOverrideModelDraft(e.target.value)}
                          />
                        )}
                      </div>
                      <div>
                        <label className="pi-field-label">预留空间 reserveTokens</label>
                        <input
                          className="input-field"
                          type="number"
                          min={0}
                          step={1024}
                          value={overrideReserveDraft}
                          onChange={(e) => setOverrideReserveDraft(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="pi-field-label">保留近期 keepRecentTokens</label>
                        <input
                          className="input-field"
                          type="number"
                          min={0}
                          step={1000}
                          value={overrideKeepDraft}
                          onChange={(e) => setOverrideKeepDraft(e.target.value)}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                      <button type="button" className="btn" onClick={() => setAddingOverride(false)}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!overrideModelDraft.trim()}
                        onClick={async () => {
                          const key = overrideModelDraft.trim();
                          const prevOverrides =
                            piSettingsDoc.compaction?.modelOverrides &&
                            typeof piSettingsDoc.compaction.modelOverrides === 'object'
                              ? { ...piSettingsDoc.compaction.modelOverrides }
                              : {};
                          prevOverrides[key] = {
                            reserveTokens: Math.max(0, Math.floor(Number(overrideReserveDraft) || 16384)),
                            keepRecentTokens: Math.max(0, Math.floor(Number(overrideKeepDraft) || 20000)),
                          };
                          await savePiCompactionPatch(
                            { modelOverrides: prevOverrides },
                            `已添加 ${key} 的独立压缩阈值`
                          );
                          setAddingOverride(false);
                        }}
                      >
                        保存覆盖
                      </button>
                    </div>
                  </div>
                )}

                {(() => {
                  const overrides: Record<string, any> =
                    piSettingsDoc.compaction?.modelOverrides &&
                    typeof piSettingsDoc.compaction.modelOverrides === 'object'
                      ? piSettingsDoc.compaction.modelOverrides
                      : {};
                  const entries = Object.entries(overrides);
                  if (entries.length === 0) return null;
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {entries.map(([modelKey, cfg]) => (
                        <div
                          key={modelKey}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '8px 11px',
                            borderRadius: 9,
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.6, fontWeight: 600, fontFamily: 'var(--font-mono)' }}>
                              {modelKey}
                            </div>
                            <div style={{ fontSize: 11.8, color: '#64748b', marginTop: 2 }}>
                              预留 {Number(cfg?.reserveTokens ?? 16384).toLocaleString()} · 保留近期{' '}
                              {Number(cfg?.keepRecentTokens ?? 20000).toLocaleString()} tokens
                            </div>
                          </div>
                          <button
                            type="button"
                            className="icon-btn-sm"
                            title="移除此模型覆盖"
                            onClick={() => {
                              const next = { ...overrides };
                              delete next[modelKey];
                              savePiCompactionPatch(
                                { modelOverrides: next },
                                `已移除 ${modelKey} 的压缩覆盖`
                              );
                            }}
                          >
                            <Trash2 size={13} color="#dc2626" />
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">全局附加指令</div>

              <div className="codex-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">追加系统提示词（--append-system-prompt）</div>
                  <div className="codex-setting-desc">
                    会在每次启动 Pi 会话时附加到系统提示词末尾，适合约定回复语言、代码风格或检查习惯
                  </div>
                </div>
                <textarea
                  className="textarea-field"
                  rows={5}
                  placeholder="例如：请始终用简体中文回答，修改代码后优先运行类型检查并总结变更点。"
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn-primary"
                    disabled={promptDraft === settings.appendSystemPrompt}
                    onClick={() => patchAndNotify({ appendSystemPrompt: promptDraft }, '全局指令已更新')}
                  >
                    保存指令
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {activeTab === 'shortcuts' && (
          <>
            <h1 className="codex-settings-h1">键盘快捷键</h1>
            <p className="codex-settings-sub">常用导航与对话操作快捷键</p>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">全局与对话</div>
              {[
                ['显示 / 隐藏左侧边栏', '折叠或展开导航面板', 'Ctrl + Shift + S'],
                ['显示 / 隐藏右侧工作区面板', '切换浏览器、终端与 Git 变更抽屉', 'Ctrl + Shift + E'],
                ['进入 / 退出完整视图', '将右侧面板全宽展开或恢复分屏', 'Ctrl + Shift + F'],
                ['新建聊天', '在当前项目中创建全新对话', 'Ctrl + N'],
                ['重命名当前会话', '对左侧边栏当前会话名称进行行内重命名', 'Ctrl + Alt + G'],
                ['分叉当前会话', '从当前会话复制并创建新的独立分支会话', 'Ctrl + Alt + F'],
                ['归档当前会话', '将当前会话从侧边栏列表中归档移除', 'Ctrl + Shift + A'],
                ['添加本地项目', '打开系统文件夹选择器关联新项目', 'Ctrl + O'],
                ['打开设置', '快速进入设置页面', 'Ctrl + ,'],
                ['发送消息 / 换行', '在底部输入卡中提交或换行', 'Enter / Shift + Enter'],
                ['补全斜杠命令或 Skill', '输入 / 后快速补全可用命令', 'Tab'],
                ['中止运行', '正在流式生成时立即停止当前任务', 'Esc'],
              ].map(([title, desc, kbd]) => (
                <div className="codex-setting-row" key={title}>
                  <div className="codex-setting-meta">
                    <div className="codex-setting-title">{title}</div>
                    <div className="codex-setting-desc">{desc}</div>
                  </div>
                  <div className="codex-setting-control">
                    <span className="codex-kbd-pill">{kbd}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'import' && (
          <>
            <h1 className="codex-settings-h1">导入</h1>
            <p className="codex-settings-sub">
              Sigma Desk 默认完全隔离本机旧 Skill；如需复用某几个技能，可在此手动挑选并导入为独立副本
            </p>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">按需导入 Skills</div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">从本地目录导入 Skill</div>
                  <div className="codex-setting-desc">选择包含 SKILL.md 的文件夹，复制一份到 Sigma Desk 独立托管</div>
                </div>
                <div className="codex-setting-control">
                  <button className="btn" onClick={handlePickImportFolder}>
                    <FolderInput size={14} />
                    <span>选择文件夹…</span>
                  </button>
                </div>
              </div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">扫描本机常规 Skill 目录</div>
                  <div className="codex-setting-desc">仅列出 ~/.pi/agent/skills 与 ~/.agents/skills 中的技能，绝不自动启用</div>
                </div>
                <div className="codex-setting-control">
                  <button className="btn" onClick={handleScanExternal} disabled={scanning}>
                    <Radar size={14} />
                    <span>{scanning ? '扫描中…' : '开始扫描'}</span>
                  </button>
                </div>
              </div>

              {scannedSkills && (
                <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {scannedSkills.length === 0 ? (
                    <div style={{ fontSize: 13, color: '#8b92a1', padding: '12px 0' }}>
                      未在常规目录中发现外部 Skill。
                    </div>
                  ) : (
                    scannedSkills.map((item) => (
                      <div className="codex-setting-row" key={item.path}>
                        <div className="codex-setting-meta">
                          <div className="codex-setting-title">
                            {item.name}{' '}
                            <span className="sidebar-brand-pill" style={{ marginLeft: 4 }}>
                              {item.sourceLabel}
                            </span>
                          </div>
                          <div className="codex-setting-desc">{item.description}</div>
                        </div>
                        <div className="codex-setting-control">
                          <button
                            className="btn"
                            disabled={item.alreadyImported}
                            onClick={() => handleImportExternal(item)}
                          >
                            {item.alreadyImported ? (
                              <>
                                <Check size={13} color="#16a34a" />
                                <span>已导入</span>
                              </>
                            ) : (
                              <>
                                <Download size={13} />
                                <span>导入副本</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'archived' && (() => {
          const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
          projectNameById.set(STANDALONE_CONVERSATIONS_PROJECT_ID, '对话');
          const allArchived = threads
            .filter((t) => Boolean(t.archived))
            .sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt));

          const archivedProjectOptions = Array.from(
            new Set(allArchived.map((t) => t.projectId))
          ).map((pid) => ({
            id: pid,
            name: projectNameById.get(pid) ?? '已移除的项目',
          }));

          const activeProjectFilter =
            archivedProjectFilter === 'all' ||
            archivedProjectOptions.some((p) => p.id === archivedProjectFilter)
              ? archivedProjectFilter
              : 'all';

          const now = Date.now();
          const dayMs = 24 * 60 * 60 * 1000;
          const aq = archivedSearch.trim().toLowerCase();
          const filteredArchived = allArchived.filter((t) => {
            if (activeProjectFilter !== 'all' && t.projectId !== activeProjectFilter) {
              return false;
            }
            const ts = t.archivedAt ?? t.updatedAt;
            if (archivedTimeFilter === '7d' && now - ts > 7 * dayMs) return false;
            if (archivedTimeFilter === '30d' && now - ts > 30 * dayMs) return false;
            if (archivedTimeFilter === 'older' && now - ts <= 30 * dayMs) return false;
            if (aq) {
              const pName = projectNameById.get(t.projectId) ?? '';
              return (
                t.title.toLowerCase().includes(aq) || pName.toLowerCase().includes(aq)
              );
            }
            return true;
          });

          const groupedByProject: Array<{
            projectId: string;
            projectName: string;
            items: ThreadItem[];
          }> = [];
          const groupIndexMap = new Map<string, number>();
          for (const t of filteredArchived) {
            const existingIdx = groupIndexMap.get(t.projectId);
            if (existingIdx !== undefined) {
              groupedByProject[existingIdx].items.push(t);
            } else {
              groupIndexMap.set(t.projectId, groupedByProject.length);
              groupedByProject.push({
                projectId: t.projectId,
                projectName: projectNameById.get(t.projectId) ?? '已移除的项目',
                items: [t],
              });
            }
          }

          const TIME_FILTER_OPTIONS: Array<{
            value: 'all' | '7d' | '30d' | 'older';
            label: string;
          }> = [
            { value: 'all', label: '全部聊天' },
            { value: '7d', label: '近 7 天' },
            { value: '30d', label: '近 30 天' },
            { value: 'older', label: '30 天前' },
          ];
          const currentTimeLabel =
            TIME_FILTER_OPTIONS.find((o) => o.value === archivedTimeFilter)?.label ?? '全部聊天';
          const currentProjectLabel =
            activeProjectFilter === 'all'
              ? '所有项目'
              : archivedProjectOptions.find((p) => p.id === activeProjectFilter)?.name ?? '所有项目';

          const formatArchivedDateTime = (ts?: number) => {
            if (!ts) return '';
            const d = new Date(ts);
            const y = d.getFullYear();
            const m = d.getMonth() + 1;
            const day = d.getDate();
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return `${y}年${m}月${day}日，${hh}:${mm}`;
          };

          return (
            <>
              <h1 className="codex-settings-h1">已归档的聊天</h1>
              <p className="codex-settings-sub">
                查找已归档的聊天，并恢复你想继续使用的聊天
              </p>

              <div className="codex-archived-toolbar">
                <div className="codex-archived-search-pill">
                  <Search size={14.5} color="#8b92a1" strokeWidth={1.85} />
                  <input
                    value={archivedSearch}
                    onChange={(e) => setArchivedSearch(e.target.value)}
                    placeholder="搜索已归档的聊天"
                  />
                  {archivedSearch && (
                    <button
                      type="button"
                      className="icon-btn-sm"
                      style={{ width: 20, height: 20 }}
                      onClick={() => setArchivedSearch('')}
                      aria-label="清空搜索"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="codex-archived-filter-wrap" data-archived-menu>
                  <button
                    type="button"
                    className={`codex-archived-filter-pill ${archivedOpenMenu === 'time' ? 'open' : ''}`}
                    onClick={() =>
                      setArchivedOpenMenu((cur) => (cur === 'time' ? null : 'time'))
                    }
                  >
                    <ListFilter size={14} strokeWidth={1.8} />
                    <span>{currentTimeLabel}</span>
                    <ChevronDown size={13.5} strokeWidth={1.8} className="codex-archived-caret" />
                  </button>
                  {archivedOpenMenu === 'time' && (
                    <div className="codex-archived-dropdown">
                      {TIME_FILTER_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`codex-archived-dropdown-item ${
                            archivedTimeFilter === opt.value ? 'active' : ''
                          }`}
                          onClick={() => {
                            setArchivedTimeFilter(opt.value);
                            setArchivedOpenMenu(null);
                          }}
                        >
                          <span>{opt.label}</span>
                          {archivedTimeFilter === opt.value && <Check size={13} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="codex-archived-filter-wrap" data-archived-menu>
                  <button
                    type="button"
                    className={`codex-archived-filter-pill ${archivedOpenMenu === 'project' ? 'open' : ''}`}
                    onClick={() =>
                      setArchivedOpenMenu((cur) => (cur === 'project' ? null : 'project'))
                    }
                  >
                    <Folder size={14} strokeWidth={1.8} />
                    <span className="codex-archived-filter-label">{currentProjectLabel}</span>
                    <ChevronDown size={13.5} strokeWidth={1.8} className="codex-archived-caret" />
                  </button>
                  {archivedOpenMenu === 'project' && (
                    <div className="codex-archived-dropdown">
                      <button
                        type="button"
                        className={`codex-archived-dropdown-item ${
                          activeProjectFilter === 'all' ? 'active' : ''
                        }`}
                        onClick={() => {
                          setArchivedProjectFilter('all');
                          setArchivedOpenMenu(null);
                        }}
                      >
                        <span>所有项目</span>
                        {activeProjectFilter === 'all' && <Check size={13} />}
                      </button>
                      {archivedProjectOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`codex-archived-dropdown-item ${
                            activeProjectFilter === opt.id ? 'active' : ''
                          }`}
                          onClick={() => {
                            setArchivedProjectFilter(opt.id);
                            setArchivedOpenMenu(null);
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {opt.name}
                          </span>
                          {activeProjectFilter === opt.id && <Check size={13} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {allArchived.length === 0 ? (
                <div className="codex-archived-empty">
                  <div className="codex-archived-empty-icon">
                    <Archive size={20} strokeWidth={1.65} />
                  </div>
                  <div className="codex-archived-empty-title">暂无已归档的聊天</div>
                  <div className="codex-archived-empty-desc">
                    在左侧边栏悬停会话并点击归档图标，或按 Ctrl+Shift+A，即可将不常用的聊天收纳到这里
                  </div>
                </div>
              ) : groupedByProject.length === 0 ? (
                <div className="codex-archived-empty">
                  <div className="codex-archived-empty-title">未找到匹配的归档聊天</div>
                  <div className="codex-archived-empty-desc">尝试调整搜索关键词或筛选条件</div>
                </div>
              ) : (
                <div className="codex-archived-groups">
                  {groupedByProject.map((group) => {
                    const menuKey = `group:${group.projectId}`;
                    return (
                      <div className="codex-archived-group" key={group.projectId}>
                        <div className="codex-archived-group-head">
                          <div className="codex-archived-group-title">
                            <Folder size={15} strokeWidth={1.75} />
                            <span>{group.projectName}</span>
                          </div>
                          <div className="codex-archived-group-right" data-archived-menu>
                            <span className="codex-archived-group-count">
                              {group.items.length} 个聊天
                            </span>
                            <button
                              type="button"
                              className="icon-btn-sm"
                              style={{ width: 26, height: 26 }}
                              onClick={() =>
                                setArchivedOpenMenu((cur) => (cur === menuKey ? null : menuKey))
                              }
                              aria-label="项目归档批量操作"
                            >
                              <MoreHorizontal size={15} />
                            </button>
                            {archivedOpenMenu === menuKey && (
                              <div className="codex-archived-dropdown">
                                <button
                                  type="button"
                                  className="codex-archived-dropdown-item"
                                  onClick={async () => {
                                    setArchivedOpenMenu(null);
                                    for (const item of group.items) {
                                      await onUnarchiveThread(item.id);
                                    }
                                  }}
                                >
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                    <ArchiveRestore size={13.5} />
                                    <span>全部取消归档</span>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="codex-archived-dropdown-item danger"
                                  onClick={async () => {
                                    setArchivedOpenMenu(null);
                                    for (const item of group.items) {
                                      await onDeleteThread(item.id);
                                    }
                                  }}
                                >
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                    <Trash2 size={13.5} />
                                    <span>删除全部已归档</span>
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="codex-archived-group-rows">
                          {group.items.map((t) => (
                            <div className="codex-archived-row" key={t.id}>
                              <div
                                className="codex-archived-row-main clickable"
                                onClick={() => void onOpenArchivedThread(t.id)}
                                title="点击恢复并打开该聊天"
                              >
                                <div className="codex-archived-row-title">{t.title}</div>
                                <div className="codex-archived-row-date">
                                  {formatArchivedDateTime(t.updatedAt)}
                                </div>
                              </div>

                              <div className="codex-archived-row-actions">
                                <button
                                  type="button"
                                  className="codex-archived-btn-restore"
                                  onClick={() => void onUnarchiveThread(t.id)}
                                >
                                  取消归档
                                </button>
                                <button
                                  type="button"
                                  className="codex-archived-btn-delete"
                                  onClick={() => void onDeleteThread(t.id)}
                                >
                                  删除
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          );
        })()}

        {activeTab === 'storage' && (
          <>
            <h1 className="codex-settings-h1">设备存储</h1>
            <p className="codex-settings-sub">管理应用本地托管的 Skills 文件与会话数据</p>

            <div className="codex-settings-section">
              <div className="codex-settings-section-title">本地目录</div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">托管 Skills 存储文件夹</div>
                  <div className="codex-setting-desc">你在 Sigma Desk 中创建与导入的 SKILL.md 均保存在此独立目录中</div>
                </div>
                <div className="codex-setting-control">
                  <button className="btn" onClick={() => window.piDesktop?.openSkillsFolder()}>
                    <FolderOpen size={14} />
                    <span>打开目录</span>
                  </button>
                </div>
              </div>

              <div className="codex-setting-row">
                <div className="codex-setting-meta">
                  <div className="codex-setting-title">会话持久化</div>
                  <div className="codex-setting-desc">
                    每个对话独立保存为本地 JSONL 会话文件，支持跨 CLI 无损恢复上下文与分支分叉
                  </div>
                </div>
                <div className="codex-setting-control">
                  <span className="codex-setting-value">
                    {threads.filter((t) => !t.archived).length} 个活跃 ·{' '}
                    {threads.filter((t) => Boolean(t.archived)).length} 个已归档
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
