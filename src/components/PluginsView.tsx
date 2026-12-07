import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  Blocks,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Github,
  Globe,
  KeyRound,
  Loader2,
  PackageOpen,
  Plug,
  Plus,
  RefreshCw,
  Scale,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { InstalledPlugin, ManagedRule, PluginCatalogItem, SavePluginEnvResult } from '../types/pi';
import {
  ExtensionAdd,
  ExtensionDialog,
  ExtensionEmpty,
  ExtensionSearch,
  GitHubImportDialog,
  extensionError,
} from './ExtensionControls';
import { PluginBrandIcon } from './PluginBrandIcons';
import { SkillsView, type SkillsViewProps } from './SkillsView';
import { RulesView } from './RulesView';
import './extensions.css';

type Plugin = InstalledPlugin | PluginCatalogItem;
export type ExtensionTab = 'plugins' | 'skills' | 'rules';
type PluginDialog = { kind: 'details'; item: Plugin } | { kind: 'github' | 'create' };

const sourceLabels: Record<InstalledPlugin['source'], string> = {
  library: '插件市场',
  folder: '本地导入',
  github: 'GitHub',
  custom: '自定义',
};

const CATEGORY_ORDER = [
  'Google Workspace',
  'Build with Google',
  '开发与云平台',
  '设计与团队协作',
];

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  'Google Workspace': '连接 Google Docs、Sheets、Slides、Drive、Calendar 与 Gmail',
  'Build with Google': 'Google 开发者生态：Chrome DevTools、Gemini API、Firebase 与 Android',
  开发与云平台: 'GitHub、Playwright 浏览器自动化、Context7 实时文档、Cloudflare 与 PostgreSQL',
  设计与团队协作: 'Figma、Notion、Linear、Canva、Atlassian (Jira/Confluence) 与 Slack',
};

function PluginIcon({ id }: { id: string }) {
  return (
    <span className="extensions-package-icon brand" aria-hidden="true">
      <PluginBrandIcon id={id} size={26} />
    </span>
  );
}

export function PluginsView({
  tab,
  onTabChange,
  plugins,
  rules = [],
  disableExtensions,
  embeddedInSettings = false,
  inspectPluginRequest = null,
  onClearInspectPlugin,
  ...skillProps
}: SkillsViewProps & {
  tab: ExtensionTab;
  onTabChange: (tab: ExtensionTab) => void;
  plugins: InstalledPlugin[];
  rules?: ManagedRule[];
  disableExtensions: boolean;
  embeddedInSettings?: boolean;
  inspectPluginRequest?: { pluginId: string; nonce: number } | null;
  onClearInspectPlugin?: () => void;
}) {
  const [view, setView] = useState<'library' | 'installed'>('library');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [catalog, setCatalog] = useState<PluginCatalogItem[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<PluginDialog | null>(null);
  const [mcpAuthMap, setMcpAuthMap] = useState<Record<string, boolean>>({});
  const { onRefreshSkills, onNotify } = skillProps;

  const refreshMcpAuth = useCallback(async () => {
    try {
      const map = await window.piDesktop.getPluginMcpAuthStatus();
      if (map && typeof map === 'object') setMcpAuthMap(map);
    } catch {
      // ignore
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setCatalogError('');
    try {
      const [items] = await Promise.all([
        window.piDesktop.listPluginCatalog(),
        onRefreshSkills(),
        refreshMcpAuth(),
      ]);
      setCatalog(items);
    } catch (error) {
      setCatalogError(extensionError(error));
    } finally {
      setRefreshing(false);
    }
  }, [onRefreshSkills, refreshMcpAuth]);

  useEffect(() => {
    void refreshMcpAuth();
  }, [plugins, refreshMcpAuth]);

  useEffect(() => {
    const onFocus = () => void refreshMcpAuth();
    window.addEventListener('focus', onFocus);
    const offAuth = window.piDesktop.onPluginMcpAuthChanged(({ serverKey, authorized }) => {
      setMcpAuthMap((prev) => ({ ...prev, [serverKey]: authorized }));
      if (authorized) {
        onNotify(`远程 MCP「${serverKey}」已完成授权登录`);
      }
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      offAuth?.();
    };
  }, [refreshMcpAuth, onNotify]);

  useEffect(() => {
    if (tab === 'plugins' && catalog === null && !refreshing && !catalogError) {
      void refresh();
    }
  }, [tab, catalog, refreshing, catalogError, refresh]);

  useEffect(() => {
    if (!inspectPluginRequest) return;
    const target = plugins.find((p) => p.id === inspectPluginRequest.pluginId);
    if (target) {
      onTabChange('plugins');
      setDialog({ kind: 'details', item: target });
    }
    onClearInspectPlugin?.();
  }, [inspectPluginRequest, plugins, onTabChange, onClearInspectPlugin]);

  function switchView(next: 'library' | 'installed') {
    setCategory('全部');
    setView(next);
  }

  async function finishInstall(plugin: InstalledPlugin, openDetails: boolean) {
    await onRefreshSkills();
    if (openDetails) {
      setDialog({ kind: 'details', item: plugin });
    }
    const needsConfig = Boolean(plugin.envFields?.some((f) => f.required));
    onNotify(
      needsConfig
        ? `已安装「${plugin.name}」，点击可填入凭证完成连接`
        : `已安装并启用「${plugin.name}」`
    );
  }

  async function quickInstallLibrary(item: PluginCatalogItem, event: React.MouseEvent) {
    event.stopPropagation();
    if (installingId) return;
    setInstallingId(item.id);
    try {
      const installed = await window.piDesktop.installLibraryPlugin(item.id);
      const needsConfig = Boolean(installed.envFields?.length);
      await finishInstall(installed, needsConfig);
    } catch (error) {
      onNotify(extensionError(error));
    } finally {
      setInstallingId(null);
    }
  }

  async function quickTogglePlugin(plugin: InstalledPlugin, event: React.MouseEvent) {
    event.stopPropagation();
    if (togglingId) return;
    if (
      !plugin.enabled &&
      plugin.extensions.length > 0 &&
      (plugin.source === 'folder' || plugin.source === 'github')
    ) {
      setDialog({ kind: 'details', item: plugin });
      return;
    }
    setTogglingId(plugin.id);
    try {
      await window.piDesktop.togglePlugin(plugin.id, !plugin.enabled);
      await onRefreshSkills();
      onNotify(`「${plugin.name}」已${plugin.enabled ? '停用' : '启用'}`);
    } catch (error) {
      onNotify(extensionError(error));
    } finally {
      setTogglingId(null);
    }
  }

  async function importFolder() {
    try {
      const installed = await window.piDesktop.importPluginFolder();
      if (installed) {
        switchView('installed');
        setQuery('');
        await finishInstall(installed, true);
      }
    } catch (error) {
      onNotify(extensionError(error));
    }
  }

  const items: Plugin[] = view === 'library' ? catalog ?? [] : plugins;
  const rawCategories = Array.from(
    new Set(items.map((item) => item.category).filter((name) => name && name !== '全部'))
  );
  const orderedCategories = [
    ...CATEGORY_ORDER.filter((c) => rawCategories.includes(c)),
    ...rawCategories.filter((c) => !CATEGORY_ORDER.includes(c)),
  ];
  const categories = ['全部', ...orderedCategories];

  const term = query.trim().toLowerCase();
  const visibleItems = items.filter(
    (item) =>
      (category === '全部' || item.category === category) &&
      [
        item.name,
        item.id,
        item.vendor ?? '',
        item.description,
        item.category,
        ...item.skills.map((skill) => skill.name),
      ].some((field) => field.toLowerCase().includes(term))
  );

  const groupedSections: Array<{ title: string; subtitle?: string; list: Plugin[] }> =
    view === 'library' && category === '全部' && !term
      ? orderedCategories
          .map((cat) => ({
            title: cat,
            subtitle: CATEGORY_DESCRIPTIONS[cat],
            list: visibleItems.filter((item) => item.category === cat),
          }))
          .filter((sec) => sec.list.length > 0)
      : [
          {
            title: view === 'installed' ? '已安装插件' : term ? '搜索结果' : category,
            subtitle:
              view === 'library' && !term ? CATEGORY_DESCRIPTIONS[category] : undefined,
            list: visibleItems,
          },
        ];

  const detail = dialog?.kind === 'details' ? dialog.item : null;

  const pluginAdd = (
    <ExtensionAdd
      label="添加"
      items={[
        {
          label: '导入本地文件夹',
          description: '选择含 sigma-plugin.json 的插件目录',
          icon: <FolderInput size={15} />,
          action: () => void importFolder(),
        },
        {
          label: '从 GitHub 下载',
          description: '通过公开仓库或子目录链接安装',
          icon: <Github size={15} />,
          action: () => setDialog({ kind: 'github' }),
        },
        {
          label: '新建自定义插件',
          description: '快速创建一个带初始技能的本地插件包',
          icon: <Plus size={15} />,
          action: () => setDialog({ kind: 'create' }),
        },
      ]}
    />
  );

  return (
    <div className={`extensions-page ${embeddedInSettings ? 'embedded' : ''}`}>
      <div className="extensions-inner">
        {embeddedInSettings && (
          <div className="extensions-embedded-tabs" role="tablist" aria-label="插件、技能与规则">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'plugins'}
              className={tab === 'plugins' ? 'active' : ''}
              onClick={() => onTabChange('plugins')}
            >
              <Blocks size={15} strokeWidth={1.8} />
              <span>插件</span>
              {plugins.length > 0 && <span className="extensions-tab-count">{plugins.length}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'skills'}
              className={tab === 'skills' ? 'active' : ''}
              onClick={() => onTabChange('skills')}
            >
              <Box size={15} strokeWidth={1.8} />
              <span>技能</span>
              {skillProps.skills.length > 0 && (
                <span className="extensions-tab-count">{skillProps.skills.length}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'rules'}
              className={tab === 'rules' ? 'active' : ''}
              onClick={() => onTabChange('rules')}
            >
              <Scale size={15} strokeWidth={1.8} />
              <span>规则</span>
              {rules.filter((r) => r.enabled).length > 0 && (
                <span className="extensions-tab-count">
                  {rules.filter((r) => r.enabled).length}
                </span>
              )}
            </button>
          </div>
        )}

        {tab === 'skills' ? (
          <SkillsView {...skillProps} plugins={plugins} />
        ) : tab === 'rules' ? (
          <RulesView
            rules={rules}
            projects={skillProps.projects}
            activeProjectId={skillProps.activeProjectId}
            onRefresh={onRefreshSkills}
            onNotify={onNotify}
          />
        ) : (
          <>
            <header className="extensions-header-row">
              <div>
                <h1>插件</h1>
                <p>
                  连接 Google、GitHub、Figma、Notion 等主流生态插件（自动注册对应 MCP 服务与配套技能）。
                </p>
              </div>
              <div className="extensions-segment top-switch" aria-label="插件视图">
                <button
                  type="button"
                  aria-pressed={view === 'library'}
                  onClick={() => switchView('library')}
                >
                  插件市场
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'installed'}
                  onClick={() => switchView('installed')}
                >
                  已安装 <span>{plugins.length}</span>
                </button>
              </div>
            </header>

            <div className="extensions-tools">
              <ExtensionSearch
                value={query}
                onChange={setQuery}
                placeholder="搜索 Google、Figma、GitHub、Chrome DevTools 等插件…"
              />
              <div className="extensions-toolbar-actions">
                <button
                  type="button"
                  className="extensions-icon-button bordered"
                  disabled={refreshing}
                  title="刷新插件市场"
                  aria-label="刷新插件市场"
                  onClick={() => void refresh()}
                >
                  <RefreshCw size={15} className={refreshing ? 'extensions-spin' : ''} />
                </button>
                {pluginAdd}
              </div>
            </div>

            {categories.length > 2 && (
              <div className="extensions-chips" aria-label="插件分类">
                {categories.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={category === name}
                    onClick={() => setCategory(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}

            {catalogError && (
              <p className="extensions-error" role="alert">
                {catalogError}
              </p>
            )}

            {visibleItems.length > 0 ? (
              view === 'installed' ? (
                <section className="extensions-section">
                  <div className="extensions-section-head">
                    <h2>已安装插件</h2>
                    <span>{visibleItems.length} 项</span>
                  </div>
                  <div className="extensions-installed-grid">
                    {(visibleItems as InstalledPlugin[]).map((plugin) => (
                      <article
                        key={plugin.id}
                        className="extensions-installed-card"
                        onClick={() => setDialog({ kind: 'details', item: plugin })}
                      >
                        <PluginIcon id={plugin.id} />
                        <div className="extensions-installed-copy">
                          <div className="extensions-item-title-row">
                            <h3>{plugin.name}</h3>
                            <span className="extensions-pill-tag">
                              {plugin.vendor || sourceLabels[plugin.source]}
                            </span>
                            {plugin.mcpServer && (
                              <span className="extensions-pill-tag accent">MCP</span>
                            )}
                            {plugin.mcpServer?.transport === 'http' &&
                              mcpAuthMap[plugin.mcpServer.serverKey] && (
                                <span
                                  className="extensions-pill-tag"
                                  style={{
                                    background: '#f0fdf4',
                                    color: '#15803d',
                                    borderColor: '#bbf7d0',
                                  }}
                                >
                                  已授权
                                </span>
                              )}
                          </div>
                          <p>{plugin.description}</p>
                          <div className="extensions-item-meta">
                            <span>
                              {[
                                plugin.mcpServer ? `MCP: ${plugin.mcpServer.serverKey}` : '',
                                plugin.skills.length ? `${plugin.skills.length} 项技能` : '',
                                plugin.extensions.length ? 'Pi 扩展' : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                        </div>
                        <div
                          className="extensions-installed-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="switch"
                            aria-label={`启用 ${plugin.name}`}
                            aria-checked={plugin.enabled}
                            disabled={togglingId === plugin.id}
                            className={`switch ${plugin.enabled ? 'on' : ''}`}
                            onClick={(e) => void quickTogglePlugin(plugin, e)}
                          >
                            <span className="switch-thumb" />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ) : (
                groupedSections.map((section) => (
                  <section className="extensions-section" key={section.title}>
                    <div className="extensions-section-head">
                      <div>
                        <h2>{section.title}</h2>
                        {section.subtitle && (
                          <p className="extensions-section-sub">{section.subtitle}</p>
                        )}
                      </div>
                      <span>{section.list.length} 项</span>
                    </div>
                    <div className="extensions-catalog-grid">
                      {section.list.map((item) => {
                        const installed = plugins.find((p) => p.id === item.id);
                        const isInstalling = installingId === item.id;
                        const zeroConfig = Boolean(item.authHint?.includes('开箱即用'));
                        return (
                          <article
                            key={item.id}
                            className="extensions-catalog-row"
                            onClick={() => setDialog({ kind: 'details', item: installed ?? item })}
                          >
                            <PluginIcon id={item.id} />
                            <div className="extensions-catalog-copy">
                              <div className="extensions-item-title-row">
                                <h3>{item.name}</h3>
                                {installed ? (
                                  <span
                                    className={`extensions-pill-tag ${installed.enabled ? 'accent' : ''}`}
                                  >
                                    {installed.enabled ? '已启用' : '已停用'}
                                  </span>
                                ) : zeroConfig ? (
                                  <span className="extensions-pill-tag">开箱即用</span>
                                ) : null}
                              </div>
                              <p>{item.description}</p>
                            </div>
                            <button
                              type="button"
                              className={`extensions-row-action ${installed ? 'installed' : ''}`}
                              disabled={isInstalling}
                              title={installed ? '管理插件' : `安装 ${item.name}`}
                              aria-label={installed ? `管理 ${item.name}` : `安装 ${item.name}`}
                              onClick={(e) => {
                                if (installed) {
                                  e.stopPropagation();
                                  setDialog({ kind: 'details', item: installed });
                                } else {
                                  void quickInstallLibrary(item as PluginCatalogItem, e);
                                }
                              }}
                            >
                              {isInstalling ? (
                                <Loader2 size={16} className="extensions-spin" />
                              ) : installed ? (
                                <Check size={16} strokeWidth={2.2} />
                              ) : (
                                <Plus size={17} strokeWidth={1.9} />
                              )}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))
              )
            ) : refreshing && view === 'library' ? (
              <p className="extensions-loading" role="status">
                正在加载插件市场…
              </p>
            ) : (
              !catalogError && (
                <ExtensionEmpty
                  icon={<PackageOpen size={22} />}
                  title={
                    term
                      ? '未找到匹配的插件'
                      : view === 'installed'
                        ? '还没有安装插件'
                        : '此分类暂无插件'
                  }
                  description={
                    term
                      ? '可以尝试搜索厂商名称（如 Google、Figma、GitHub）或用途关键词。'
                      : view === 'installed'
                        ? '在插件市场中点击右侧 + 号即可一键接入官方生态插件与 MCP 服务。'
                        : undefined
                  }
                >
                  {term ? (
                    <button
                      type="button"
                      className="extensions-button"
                      onClick={() => setQuery('')}
                    >
                      清空搜索
                    </button>
                  ) : (
                    view === 'installed' && (
                      <button
                        type="button"
                        className="extensions-button primary"
                        onClick={() => switchView('library')}
                      >
                        浏览插件市场
                        <ArrowRight size={15} />
                      </button>
                    )
                  )}
                </ExtensionEmpty>
              )
            )}
          </>
        )}
      </div>

      {tab === 'plugins' && detail && (
        <PluginDetails
          key={detail.id}
          item={detail}
          catalogItem={catalog?.find((entry) => entry.id === detail.id)}
          installed={plugins.find((plugin) => plugin.id === detail.id)}
          mcpAuthorized={
            detail.mcpServer?.transport === 'http'
              ? Boolean(mcpAuthMap[detail.mcpServer.serverKey])
              : false
          }
          disableExtensions={disableExtensions}
          onClose={() => setDialog(null)}
          onInstall={(plugin) => finishInstall(plugin, false)}
          onRefresh={async () => {
            await onRefreshSkills();
            await refreshMcpAuth();
          }}
          onNotify={onNotify}
        />
      )}
      {tab === 'plugins' && dialog?.kind === 'github' && (
        <GitHubImportDialog
          kind="插件"
          onClose={() => setDialog(null)}
          onImport={async (url) => {
            const installed = await window.piDesktop.importGitHubPlugin(url);
            switchView('installed');
            await finishInstall(installed, true);
          }}
        />
      )}
      {tab === 'plugins' && dialog?.kind === 'create' && (
        <CreatePluginDialog
          onClose={() => setDialog(null)}
          onCreate={async (plugin) => {
            switchView('installed');
            await finishInstall(plugin, true);
          }}
        />
      )}
    </div>
  );
}

type EnvSaveState = 'idle' | 'saving' | 'saved' | 'save-failed' | SavePluginEnvResult['mcpSync'];

const envSaveFeedback: Record<EnvSaveState, string> = {
  idle: '',
  saving: '正在保存凭证…',
  saved: '凭证已保存。',
  'save-failed': '凭证保存失败，请重试。',
  synced: '凭证已保存，MCP 配置已同步。',
  'missing-required': '更改已保存。请补齐必填凭证后再同步 MCP。',
  disabled: '凭证已保存。插件未启用，暂未同步 MCP。',
  'not-applicable': '凭证已保存。',
  failed: '凭证已保存，但 MCP 配置同步失败。请检查 mcp.json 后重试。',
};

function PluginDetails({
  item,
  catalogItem,
  installed,
  mcpAuthorized = false,
  disableExtensions,
  onClose,
  onInstall,
  onRefresh,
  onNotify,
}: {
  item: Plugin;
  catalogItem?: PluginCatalogItem;
  installed?: InstalledPlugin;
  mcpAuthorized?: boolean;
  disableExtensions: boolean;
  onClose: () => void;
  onInstall: (plugin: InstalledPlugin) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<'remove' | 'enable' | null>(null);
  const [envDraft, setEnvDraft] = useState<Record<string, string> | null>(null);
  const [envSaveState, setEnvSaveState] = useState<EnvSaveState>('idle');
  const [storedMcpStatus, setStoredMcpStatus] = useState<SavePluginEnvResult['mcpSync']>();
  const [mcpAuthUrl, setMcpAuthUrl] = useState<string | null>(null);
  const [browserLogin, setBrowserLogin] = useState<{
    status: 'idle' | 'waiting' | 'success' | 'error';
    userCode?: string;
    authUrl?: string;
    message?: string;
  }>({ status: 'idle' });
  const [manualEnvOpen, setManualEnvOpen] = useState<boolean | null>(null);
  const plugin = installed ?? item;
  const authGuide = catalogItem?.authGuide ?? plugin.authGuide;
  const connectionGuide: typeof authGuide = authGuide ?? (plugin.mcpServer?.transport === 'http' ? {
    kind: 'mcp-oauth',
    buttonLabel: '授权登录',
    summary: '在浏览器中完成授权后，返回 Desk 即可使用。',
  } : undefined);
  const savedEnv = installed?.envValues;
  const envValues = envDraft ?? savedEnv ?? {};
  const effectiveEnvState = envSaveState === 'idle' && !envDraft && savedEnv
    ? storedMcpStatus ?? 'saved'
    : envSaveState;
  const envSaveComplete = ['saved', 'synced', 'missing-required', 'disabled', 'not-applicable'].includes(effectiveEnvState);
  const hasAllRequiredEnv = Boolean(
    plugin.envFields?.length &&
    plugin.envFields.every((field) => !field.required || Boolean((savedEnv?.[field.key] ?? '').trim()))
  );
  const envConnected = envSaveComplete && hasAllRequiredEnv && effectiveEnvState !== 'missing-required';
  const authorizationInProgress = browserLogin.status === 'waiting' && !mcpAuthorized;
  const connectionConfigured = Boolean(mcpAuthorized || envConnected || browserLogin.status === 'success');
  const envSaveError = effectiveEnvState === 'failed' || effectiveEnvState === 'save-failed';
  const envStatusText = envSaveFeedback[effectiveEnvState] || (envDraft ? '有未保存的更改。' : '');
  const installedId = installed?.id;
  const checkStoredStatus = envSaveState === 'idle' && !envDraft && Boolean(savedEnv && plugin.envFields?.length);
  const showManualEnv = manualEnvOpen !== null
    ? manualEnvOpen
    : !authGuide || (authGuide.kind === 'web-token' && !envConnected) || envSaveError;

  useEffect(() => {
    if (!checkStoredStatus || !installedId) return;
    let cancelled = false;
    setStoredMcpStatus(undefined);
    void window.piDesktop.getPluginEnvMcpStatus(installedId).then((status) => {
      if (!cancelled) setStoredMcpStatus(status);
    }).catch(() => {
      // The saved values still prove that the credentials were persisted.
    });
    return () => { cancelled = true; };
  }, [checkStoredStatus, installedId, installed?.enabled]);

  useEffect(() => {
    setMcpAuthUrl(null);
  }, [installed?.id, installed?.envValues]);

  useEffect(() => {
    const off = window.piDesktop.onPluginBrowserLoginEvent?.((evt) => {
      if (evt.pluginId !== plugin.id) return;
      if (evt.type === 'device_code') {
        setBrowserLogin({
          status: 'waiting',
          userCode: evt.userCode,
          authUrl: evt.verificationUri,
          message: '请在已打开的浏览器页面输入下方验证码并确认授权。',
        });
      } else if (evt.type === 'success') {
        setBrowserLogin({ status: 'success', message: evt.message || '已完成浏览器授权登录！' });
        setEnvDraft(null);
        setEnvSaveState('idle');
        setManualEnvOpen(false);
        void onRefresh();
        onNotify(evt.message || `已完成「${plugin.name}」浏览器登录`);
      } else if (evt.type === 'error') {
        setBrowserLogin({ status: 'error', message: evt.message || '浏览器登录未完成' });
      }
    });
    return () => off?.();
  }, [plugin.id, plugin.name, onRefresh, onNotify]);

  async function handlePrimaryBrowserAuth() {
    if (!installed || !connectionGuide) return;
    await act(async () => {
      if (connectionGuide.kind === 'mcp-oauth' && plugin.mcpServer?.transport === 'http') {
        setMcpAuthUrl(null);
        const res = await window.piDesktop.authPluginMcp(plugin.mcpServer.serverKey);
        if (res?.authUrl) setMcpAuthUrl(res.authUrl);
        setBrowserLogin({
          status: 'waiting',
          authUrl: res?.authUrl,
          message: `已在浏览器中打开「${plugin.name}」官方授权页，点击同意后将自动同步。`,
        });
        onNotify(`已打开浏览器进行「${plugin.name}」授权登录，完成后自动生效`);
        return;
      }
      setBrowserLogin({ status: 'waiting', message: '正在唤起浏览器授权…' });
      const res = await window.piDesktop.browserLoginPlugin(plugin.id);
      if (res.mode === 'error') {
        const msg = res.error || '浏览器登录失败';
        setBrowserLogin({ status: 'error', message: msg });
        setError(msg);
        return;
      }
      if (res.saved) {
        setBrowserLogin({ status: 'success', message: res.message || '已自动完成登录并保存配置！' });
        setEnvDraft(null);
        setEnvSaveState('idle');
        setManualEnvOpen(false);
        await onRefresh();
        onNotify(res.message || `已完成「${plugin.name}」登录`);
        return;
      }
      setBrowserLogin({
        status: 'waiting',
        userCode: res.userCode,
        authUrl: res.authUrl,
        message: res.message,
      });
      if (res.mode === 'web-prefilled' && plugin.envFields?.length) {
        setManualEnvOpen(true);
      }
      if (res.message) onNotify(res.message);
    });
  }

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  function toggle() {
    if (!installed) return;
    void act(async () => {
      await window.piDesktop.togglePlugin(installed.id, !installed.enabled);
      setEnvSaveState('idle');
      await onRefresh();
      setConfirm(null);
      onNotify(`「${installed.name}」已${installed.enabled ? '停用' : '启用'}`);
    });
  }

  function saveEnv() {
    if (!installed || busy) return;
    void act(async () => {
      setEnvSaveState('saving');
      let result: SavePluginEnvResult;
      try {
        result = await window.piDesktop.savePluginEnv(installed.id, envValues);
      } catch {
        setEnvSaveState('save-failed');
        return;
      }
      setEnvDraft(result.plugin.envValues ?? {});
      setEnvSaveState(result.mcpSync);
      if (result.mcpSync === 'synced') {
        onNotify(`已保存「${installed.name}」凭证并同步到 mcp.json`);
      }
      // A list refresh failure doesn't undo the completed save.
      try {
        await onRefresh();
        setEnvDraft(null);
      } catch {
        // Keep the values returned by the save.
      }
    });
  }

  return (
    <ExtensionDialog
      title={plugin.name}
      busy={busy}
      onClose={onClose}
      footer={
        confirm ? (
          <div className="ext-footer-confirm">
            <span>
              {confirm === 'remove'
                ? '卸载后将移除插件文件及自动注册的 MCP 服务，确认卸载？'
                : '确认允许 Pi 运行此外部原生扩展？'}
            </span>
            <div className="ext-footer-confirm-btns">
              <button
                type="button"
                className="extensions-button compact"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                取消
              </button>
              {confirm === 'enable' ? (
                <button
                  type="button"
                  className="extensions-button primary compact"
                  disabled={busy}
                  onClick={toggle}
                >
                  确认启用
                </button>
              ) : (
                <button
                  type="button"
                  className="extensions-button danger compact"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await window.piDesktop.removePlugin(plugin.id);
                      await onRefresh();
                      onClose();
                      onNotify(`已卸载「${plugin.name}」`);
                    })
                  }
                >
                  确认卸载
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {plugin.docsUrl && (
              <button
                type="button"
                className="extensions-button extensions-align-left"
                disabled={busy}
                onClick={() => void window.piDesktop.openExternalUrl(plugin.docsUrl!)}
              >
                <ExternalLink size={14} />
                官方文档
              </button>
            )}
            {installed ? (
              <>
                <button
                  type="button"
                  className="extensions-button"
                  disabled={busy}
                  onClick={() => void act(() => window.piDesktop.openPluginFolder(installed.id))}
                >
                  <FolderOpen size={14} />
                  打开目录
                </button>
                <button
                  type="button"
                  className="extensions-button danger"
                  disabled={busy}
                  onClick={() => setConfirm('remove')}
                >
                  <Trash2 size={14} />
                  卸载
                </button>
              </>
            ) : (
              <button
                type="button"
                className="extensions-button primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const inst = await window.piDesktop.installLibraryPlugin(item.id);
                    await onInstall(inst);
                    if (!inst.envFields?.length && inst.mcpServer?.transport !== 'http' && !catalogItem?.authGuide) {
                      onClose();
                    }
                  })
                }
              >
                <ArrowDownToLine size={15} />
                {busy ? '安装中…' : '安装并启用'}
              </button>
            )}
          </>
        )
      }
    >
      <div className="extensions-plugin-details">
        <div className="extensions-detail-summary">
          <PluginIcon id={plugin.id} />
          <div>
            <p>{plugin.description}</p>
            <span>
              {[
                plugin.vendor || (installed ? sourceLabels[installed.source] : '插件市场'),
                plugin.category,
                `v${plugin.version}`,
              ].join(' · ')}
            </span>
          </div>
        </div>

        {plugin.authHint && (!installed || !connectionGuide) && (
          <div
            className="ext-auth-hint"
            style={
              mcpAuthorized
                ? {
                    background: '#f0fdf4',
                    borderColor: '#bbf7d0',
                    color: '#15803d',
                  }
                : undefined
            }
          >
            {mcpAuthorized ? <CheckCircle2 size={14} /> : <KeyRound size={14} />}
            <span>
              {mcpAuthorized
                ? `已完成 ${plugin.name} 远程 MCP OAuth 授权，后续对话可直接调用`
                : plugin.authHint}
            </span>
          </div>
        )}

        {installed && (
          <div className="ext-plugin-enable">
            <div className="ext-control-row">
              <div>
                <strong>启用插件</strong>
                <small>控制插件技能与 MCP 服务的加载。</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={installed.enabled}
                aria-label="启用插件"
                className={`switch ${installed.enabled ? 'on' : ''}`}
                disabled={busy}
                onClick={() =>
                  !installed.enabled &&
                  installed.extensions.length &&
                  ['folder', 'github'].includes(installed.source)
                    ? setConfirm('enable')
                    : toggle()
                }
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </div>
        )}

        {installed && connectionGuide && (
          <section className="ext-connection" aria-label="账号连接">
            <div className="ext-connection-head">
              <h3><Globe size={14} aria-hidden="true" />账号连接</h3>
              <span className="ext-connection-status" data-ready={connectionConfigured && !authorizationInProgress} role="status">
                {authorizationInProgress ? '待完成'
                  : mcpAuthorized || browserLogin.status === 'success' ? '已授权'
                  : envConnected ? '凭证已保存' : '未配置'}
              </span>
            </div>
            {(!connectionConfigured || authorizationInProgress) && (
              <p className="ext-connection-copy">{connectionGuide.summary}</p>
            )}
            <div className="ext-connection-actions">
              <button
                type="button"
                className={`extensions-button compact ${connectionConfigured ? '' : 'primary'}`}
                disabled={busy}
                onClick={() => void handlePrimaryBrowserAuth()}
              >
                {busy ? (
                  <Loader2 size={13} className="extensions-spin" />
                ) : connectionConfigured && connectionGuide.kind !== 'web-token' ? (
                  <RefreshCw size={12.5} />
                ) : (
                  <ExternalLink size={13} />
                )}
                {busy
                  ? '正在跳转…'
                  : connectionConfigured && connectionGuide.kind !== 'web-token'
                    ? '重新授权'
                    : connectionGuide.buttonLabel}
              </button>
              {connectionGuide.fallbackUrlLabel && connectionGuide.actionUrl && connectionGuide.kind !== 'web-token' && (
                <button
                  type="button"
                  className="extensions-button compact ext-connection-secondary"
                  disabled={busy}
                  onClick={() => {
                    void window.piDesktop.openExternalUrl(connectionGuide.actionUrl!);
                    if (plugin.envFields?.length) setManualEnvOpen(true);
                  }}
                >
                  <ExternalLink size={12} />
                  {connectionGuide.fallbackUrlLabel}
                </button>
              )}
            </div>

            {browserLogin.userCode && (
              <div className="ext-device-code">
                <div>
                  <div className="ext-device-label">在浏览器中输入验证码</div>
                  <code>
                    {browserLogin.userCode}
                  </code>
                </div>
                <div className="ext-connection-actions">
                  <button
                    type="button"
                    className="extensions-button compact"
                    onClick={() => {
                      void navigator.clipboard.writeText(browserLogin.userCode!)
                        .then(() => onNotify('已复制验证码'))
                        .catch(() => onNotify('可选中验证码手动复制'));
                    }}
                  >
                    <Copy size={12} />
                    复制验证码
                  </button>
                  {browserLogin.authUrl && (
                    <button
                      type="button"
                      className="extensions-button compact primary"
                      onClick={() => void window.piDesktop.openExternalUrl(browserLogin.authUrl!)}
                    >
                      <ExternalLink size={12} />
                      打开网页
                    </button>
                  )}
                </div>
              </div>
            )}

            {browserLogin.message && (!mcpAuthorized || browserLogin.status === 'error') && (
              <div className="ext-connection-feedback" data-status={browserLogin.status} role={browserLogin.status === 'error' ? 'alert' : 'status'}>
                <span>{browserLogin.message}</span>
                {(browserLogin.authUrl || mcpAuthUrl) && !browserLogin.userCode && browserLogin.status === 'waiting' && (
                  <button
                    type="button"
                    className="extensions-button compact"
                    onClick={() => void window.piDesktop.openExternalUrl((browserLogin.authUrl || mcpAuthUrl)!)}
                  >
                    <ExternalLink size={12} />
                    重新打开授权页
                  </button>
                )}
              </div>
            )}

            {connectionGuide.steps && connectionGuide.steps.length > 0 && !connectionConfigured && (
              <ol className="ext-connection-steps">
                {connectionGuide.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}
          </section>
        )}

        {installed && plugin.envFields && plugin.envFields.length > 0 && (
          <section className="ext-credential-section">
            {authGuide ? (
              <button type="button" className="ext-credential-toggle" aria-expanded={showManualEnv}
                onClick={() => setManualEnvOpen(!showManualEnv)}>
                <span><KeyRound size={14} aria-hidden="true" />高级凭证</span>
                <span>手动填写或更换
                  {showManualEnv ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                </span>
              </button>
            ) : (
              <h3><KeyRound size={14} aria-hidden="true" />连接凭证与环境变量</h3>
            )}
            {showManualEnv && (
              <div className="ext-env-box">
                {plugin.envFields.map((field) => (
                  <label key={field.key} className="ext-env-field">
                    <span>
                      {field.label} <code>{field.key}</code>
                    </span>
                    <input
                      type={field.secret ? 'password' : 'text'}
                      value={envValues[field.key] ?? ''}
                      placeholder={field.placeholder ?? ''}
                      disabled={busy}
                      onChange={(e) => {
                        const next = { ...envValues, [field.key]: e.target.value };
                        const unchanged = plugin.envFields?.every(({ key }) => (next[key] ?? '') === (savedEnv?.[key] ?? ''));
                        setEnvDraft(unchanged ? null : next);
                        setEnvSaveState('idle');
                      }}
                    />
                  </label>
                ))}
                <div className="ext-env-actions">
                  <span
                    className={`ext-env-status ${envSaveError ? 'error' : envSaveComplete ? 'success' : ''}`}
                    role={envSaveError ? 'alert' : 'status'}
                  >
                    {envStatusText}
                  </span>
                  <button
                    type="button"
                    className={`extensions-button compact ${envSaveComplete ? 'saved' : 'primary'}`}
                    disabled={busy || envSaveComplete}
                    onClick={saveEnv}
                  >
                    {effectiveEnvState === 'saving' ? (
                      <><Loader2 size={14} className="extensions-spin" aria-hidden="true" /> 保存中…</>
                    ) : envSaveComplete ? (
                      <><Check size={14} aria-hidden="true" /> 已保存</>
                    ) : effectiveEnvState === 'failed' ? '重试同步 MCP'
                      : effectiveEnvState === 'save-failed' ? '重试保存'
                      : plugin.mcpServer ? '保存凭证并同步 MCP' : '保存凭证'}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {plugin.mcpServer && (
          <section>
            <h3>
              <Plug size={14} />
              关联 MCP 服务
            </h3>
            <div className="extensions-resource-list ext-mcp-resources">
              <div className="extensions-setting-row" style={{ padding: '9px 11px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <code>{plugin.mcpServer.serverKey}</code>
                    {installed && plugin.mcpServer.transport === 'http' && mcpAuthorized && (
                      <span
                        className="extensions-pill-tag"
                        style={{
                          background: '#f0fdf4',
                          color: '#15803d',
                          borderColor: '#bbf7d0',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                        }}
                      >
                        <CheckCircle2 size={11} />
                        已授权
                      </span>
                    )}
                  </div>
                  <p>
                    {plugin.mcpServer.transport === 'http'
                      ? `远程 MCP：${plugin.mcpServer.url}`
                      : `本地命令：${plugin.mcpServer.command} ${(plugin.mcpServer.args ?? []).join(' ')}`}
                  </p>
                </div>
                {installed && plugin.mcpServer.transport === 'http' && connectionGuide?.kind !== 'mcp-oauth' && (
                  <button
                    type="button"
                    className={`extensions-button compact ${mcpAuthorized ? '' : 'primary'}`}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        setMcpAuthUrl(null);
                        const res = await window.piDesktop.authPluginMcp(plugin.mcpServer!.serverKey);
                        if (res?.authUrl) setMcpAuthUrl(res.authUrl);
                        onNotify(`已打开浏览器进行「${plugin.name}」授权登录，完成后自动生效`);
                      })
                    }
                  >
                    {mcpAuthorized ? <RefreshCw size={12.5} /> : <KeyRound size={13} />}
                    {busy ? '正在跳转…' : mcpAuthorized ? '重新授权' : '授权登录'}
                  </button>
                )}
              </div>
              {mcpAuthUrl && connectionGuide?.kind !== 'mcp-oauth' && (
                <div style={{ padding: '6px 11px 9px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="extensions-secondary" style={{ fontSize: 12 }}>
                    若浏览器未自动弹出，可手动打开授权页：
                  </span>
                  <button
                    type="button"
                    className="extensions-button compact"
                    onClick={() => void window.piDesktop.openExternalUrl(mcpAuthUrl)}
                  >
                    <ExternalLink size={12.5} />
                    打开授权页面
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {plugin.skills.length > 0 && (
          <section>
            <h3>
              <Sparkles size={14} />
              配套技能
            </h3>
            <div className="extensions-resource-list">
              {plugin.skills.map((skill) => (
                <div key={skill.name}>
                  <code>/skill:{skill.name}</code>
                  <p>{skill.description}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {plugin.extensions.length > 0 && (
          <section>
            <h3>
              <Code2 size={14} />
              Pi 原生扩展
            </h3>
            <p className="extensions-secondary">
              适用于 Pi 会话。
              {disableExtensions
                ? '当前已在设置中关闭扩展加载。'
                : '只读审查模式会自动跳过原生扩展。'}
            </p>
            <div className="extensions-resource-list">
              {plugin.extensions.map((entry) => (
                <div key={entry}>
                  <code>{entry}</code>
                </div>
              ))}
            </div>
          </section>
        )}

        {installed?.sourceUrl && (
          <div className="extensions-resource-path" title={installed.sourceUrl}>
            来源：{installed.sourceUrl}
          </div>
        )}

        {error && (
          <p className="extensions-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ExtensionDialog>
  );
}

function CreatePluginDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (plugin: InstalledPlugin) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [skillName, setSkillName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const plugin = await window.piDesktop.createPlugin({
        name: name.trim(),
        description: description.trim(),
        skillName: skillName.trim(),
        instructions: instructions.trim(),
      });
      await onCreate(plugin);
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ExtensionDialog
      title="新建自定义插件"
      description="将常用工作流封装成可分享、可启停的本地插件包。"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="extensions-button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="extensions-button primary"
            disabled={busy || !name.trim() || !skillName.trim() || !instructions.trim()}
            onClick={() => void submit()}
          >
            {busy ? '创建中…' : '创建并启用'}
          </button>
        </>
      }
    >
      <div className="extensions-form">
        <div className="ext-form-two-col">
          <label>
            插件名称
            <input
              autoFocus
              value={name}
              maxLength={80}
              disabled={busy}
              placeholder="例如：内部接口助手"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            技能标识
            <input
              value={skillName}
              maxLength={64}
              disabled={busy}
              placeholder="例如 internal-api"
              onChange={(e) => setSkillName(e.target.value)}
            />
          </label>
        </div>
        <label>
          用途说明
          <input
            value={description}
            maxLength={400}
            disabled={busy}
            placeholder="简明描述插件能完成什么任务"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label>
          技能指令
          <textarea
            rows={7}
            value={instructions}
            disabled={busy}
            placeholder="用 Markdown 写清楚触发场景、执行步骤与最终产出要求。"
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        {error && (
          <p className="extensions-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ExtensionDialog>
  );
}
