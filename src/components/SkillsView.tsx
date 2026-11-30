import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileInput,
  FolderInput,
  FolderOpen,
  Github,
  Layers,
  Pencil,
  Plus,
  Radar,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CliProviderConfig,
  DiscoveredExternalSkill,
  InstalledPlugin,
  ManagedSkill,
  ProjectItem,
  SkillDocument,
} from '../types/pi';
import { CliProviderIcon } from './CliProviderIcons';
import { OptionDropdown } from './OptionDropdown';
import {
  ExtensionAdd,
  ExtensionDialog,
  ExtensionEmpty,
  ExtensionSearch,
  GitHubImportDialog,
  extensionError,
} from './ExtensionControls';

export interface SkillsViewProps {
  skills: ManagedSkill[];
  projects: ProjectItem[];
  activeProjectId?: string;
  cliProviders?: CliProviderConfig[];
  onRefreshSkills: () => Promise<void>;
  onUpdateProjectSkillOverride: (
    projectId: string,
    skillId: string,
    value: boolean | 'inherit'
  ) => Promise<void>;
  onNotify: (message: string) => void;
}

type SkillDialog = { kind: 'edit'; doc?: SkillDocument } | { kind: 'scan' | 'github' };

const fallbackProviders: CliProviderConfig[] = [
  { id: 'pi', presetId: 'pi', displayName: 'Pi', enabled: true, protocol: 'pi-rpc' },
  { id: 'codex', presetId: 'codex', displayName: 'Codex', enabled: true, protocol: 'codex-app-server' },
  { id: 'agy', presetId: 'agy', displayName: 'Antigravity', enabled: true, protocol: 'acp' },
  { id: 'claude', presetId: 'claude', displayName: 'Claude', enabled: false, protocol: 'acp' },
];

const SKILL_PALETTES = [
  { bg: '#eff6ff', fg: '#2563eb' },
  { bg: '#eef2ff', fg: '#4f46e5' },
  { bg: '#f5f3ff', fg: '#7c3aed' },
  { bg: '#fff7ed', fg: '#ea580c' },
  { bg: '#fffbeb', fg: '#d97706' },
  { bg: '#f0f9ff', fg: '#0284c7' },
];

function pickSkillPalette(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return SKILL_PALETTES[hash % SKILL_PALETTES.length];
}

const SKILL_CATEGORY_ORDER = [
  '自进化元技能',
  '平台与定制',
  '界面与交互',
  '编排与自动化',
  '群体协作',
  '我的自定义技能',
];

const SKILL_CATEGORY_SUBTITLES: Record<string, string> = {
  自进化元技能: '寻技、造技、作用域裁决与经验沉淀闭环',
  平台与定制: 'Sigma Desk 配置、定制系统、插件打包与迁移指南',
  界面与交互: '富交互图表展示、MCP App 开发与工作台面板导航',
  编排与自动化: '多 Agent 脚本工作流、后台自动化与本地会话管理',
  群体协作: '多智能体 Swarm 协调看板与状态巡检规范',
  我的自定义技能: '由你手动创建或从本机 / GitHub 导入的专属技能',
};

export function SkillsView({
  skills,
  plugins,
  projects,
  activeProjectId,
  cliProviders,
  onRefreshSkills,
  onUpdateProjectSkillOverride,
  onNotify,
}: SkillsViewProps & { plugins: InstalledPlugin[] }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [scope, setScope] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dialog, setDialog] = useState<SkillDialog | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const actionInProgress = useRef(false);

  const providers = cliProviders?.length ? cliProviders : fallbackProviders;
  const term = query.trim().toLowerCase();
  const activeProject = projects.find((project) => project.id === activeProjectId);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const s of skills) {
      set.add(s.category?.trim() || '我的自定义技能');
    }
    return Array.from(set).sort((a, b) => {
      const ia = SKILL_CATEGORY_ORDER.indexOf(a);
      const ib = SKILL_CATEGORY_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b, 'zh-CN');
    });
  }, [skills]);

  const matches = (skill: ManagedSkill, enabled: boolean, pluginName = '') => {
    const skillCat = skill.category?.trim() || '我的自定义技能';
    return (
      (status === 'all' || (status === 'enabled') === enabled) &&
      (scope === 'all' || (skill.cliScope === 'specific' ? 'specific' : 'universal') === scope) &&
      (categoryFilter === 'all' || pluginName !== '' || skillCat === categoryFilter) &&
      [skill.name, skill.description, skill.category ?? '', skill.sourceUrl ?? '', pluginName].some(
        (field) => field.toLowerCase().includes(term)
      )
    );
  };

  const ownSkills = skills.filter((skill) => matches(skill, skill.enabled));
  const groupedOwnSkills = useMemo(() => {
    const map = new Map<string, ManagedSkill[]>();
    for (const s of ownSkills) {
      const cat = s.category?.trim() || '我的自定义技能';
      const arr = map.get(cat) ?? [];
      arr.push(s);
      map.set(cat, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      const ia = SKILL_CATEGORY_ORDER.indexOf(a);
      const ib = SKILL_CATEGORY_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b, 'zh-CN');
    });
  }, [ownSkills]);
  const pluginSkills = plugins.flatMap((plugin) =>
    plugin.skills
      .filter((skill) => matches(skill, plugin.enabled, plugin.name))
      .map((skill) => ({ plugin, skill }))
  );

  async function act(key: string, action: () => Promise<void>) {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setPending(key);
    try {
      await action();
    } catch (error) {
      onNotify(extensionError(error));
    } finally {
      actionInProgress.current = false;
      setPending(null);
    }
  }

  async function openEditor(skill: ManagedSkill) {
    const doc = await window.piDesktop.readSkill(skill.id);
    if (!doc) throw new Error('找不到此技能');
    setDialog({ kind: 'edit', doc });
  }

  async function revealImported(skill: ManagedSkill) {
    await onRefreshSkills();
    setQuery('');
    setStatus('all');
    setScope('all');
    await openEditor(skill);
    onNotify(`${skill.name} 已加入我的技能${skill.enabled ? '' : '（默认停用，核对后可开启）'}`);
  }

  function importLocal(kind: 'file' | 'folder') {
    void act('import', async () => {
      const selected = await window.piDesktop.pickSkillPath(kind);
      if (selected) {
        await revealImported(await window.piDesktop.importSkill(selected, 'copy', kind === 'file'));
      }
    });
  }

  return (
    <>
      <header className="extensions-header-row">
        <div>
          <h1>技能</h1>
          <p>通过任务专用技能扩展多 CLI 能力，支持外部下载、本机导入与按项目自定义配置。</p>
        </div>
        <div className="extensions-quick-links">
          <button
            type="button"
            className="extensions-soft-btn"
            onClick={() => setDialog({ kind: 'github' })}
          >
            <Github size={14} />
            <span>从 GitHub 下载</span>
          </button>
          <button
            type="button"
            className="extensions-soft-btn"
            onClick={() => setDialog({ kind: 'scan' })}
          >
            <Radar size={14} />
            <span>扫描本机</span>
          </button>
        </div>
      </header>

      <div className="extensions-tools">
        <ExtensionSearch value={query} onChange={setQuery} placeholder="搜索技能名称、指令或来源…" />
        <div className="extensions-toolbar-actions">
          <button
            type="button"
            className="extensions-icon-button bordered"
            title="打开本地技能目录"
            aria-label="打开本地技能目录"
            onClick={() =>
              void act('folder', async () => {
                await window.piDesktop.openSkillsFolder();
              })
            }
          >
            <FolderOpen size={15} />
          </button>
          <button
            type="button"
            className="extensions-icon-button bordered"
            title="刷新技能"
            aria-label="刷新技能"
            disabled={pending !== null}
            onClick={() => void act('refresh', onRefreshSkills)}
          >
            <RefreshCw size={15} className={pending === 'refresh' ? 'extensions-spin' : ''} />
          </button>
          <ExtensionAdd
            label="添加"
            items={[
              {
                label: '新建技能',
                description: '自定义名称、适用 CLI 与 Markdown 指令',
                icon: <Plus size={15} />,
                action: () => setDialog({ kind: 'edit' }),
              },
              {
                label: '从 GitHub 下载',
                description: '粘贴公开仓库目录或 SKILL.md 链接',
                icon: <Github size={15} />,
                action: () => setDialog({ kind: 'github' }),
              },
              {
                label: '扫描本机技能',
                description: '从当前项目及常见 CLI 目录一键导入',
                icon: <Radar size={15} />,
                action: () => setDialog({ kind: 'scan' }),
              },
              {
                label: '导入本地文件夹',
                description: '选择包含 SKILL.md 的本地目录',
                icon: <FolderInput size={15} />,
                action: () => importLocal('folder'),
              },
              {
                label: '导入 Markdown 文件',
                description: '从单个 .md / SKILL.md 文件导入',
                icon: <FileInput size={15} />,
                action: () => importLocal('file'),
              },
            ]}
          />
        </div>
      </div>

      <div className="extensions-filters">
        <div className="extensions-segment" aria-label="技能状态">
          {(
            [
              ['all', '全部'],
              ['enabled', '已启用'],
              ['disabled', '已停用'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() => setStatus(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="extensions-filter-selects">
          <OptionDropdown
            ariaLabel="按适用 CLI 筛选"
            value={scope}
            align="right"
            minMenuWidth={220}
            options={[
              { value: 'all', label: '全部适用范围', description: '同时显示通用技能与 CLI 专属技能' },
              { value: 'universal', label: '通用 CLI', description: '所有 CLI 均可调用的通用技能' },
              { value: 'specific', label: '仅指定 CLI', description: '限定在特定 CLI 中生效的专属技能' },
            ]}
            onChange={(val) => setScope(val)}
          />
          {availableCategories.length > 1 && (
            <OptionDropdown
              ariaLabel="按技能分类筛选"
              value={categoryFilter}
              align="right"
              minMenuWidth={230}
              options={[
                { value: 'all', label: '全部分类', description: `查看全部 ${skills.length} 项托管技能` },
                ...availableCategories.map((cat) => ({
                  value: cat,
                  label: cat,
                  description: SKILL_CATEGORY_SUBTITLES[cat],
                })),
              ]}
              onChange={(val) => setCategoryFilter(val)}
            />
          )}
        </div>
      </div>

      {groupedOwnSkills.map(([categoryName, categorySkills]) => (
        <section key={categoryName} className="extensions-section">
          <div className="extensions-section-head">
            <div>
              <h2>{categoryName}</h2>
              <p className="extensions-section-sub">
                {SKILL_CATEGORY_SUBTITLES[categoryName] ?? '支持独立编辑、按 CLI 隔离与按项目覆盖'}
              </p>
            </div>
            <span>{categorySkills.length} 项</span>
          </div>
          <div className="extensions-skills-grid">
            {categorySkills.map((skill) => {
              const palette = pickSkillPalette(skill.name);
              const projectOverride = activeProject?.skillOverrides?.[skill.id];
              return (
                <article
                  key={skill.id}
                  className="extensions-skill-card"
                  onClick={() => void act(skill.id, () => openEditor(skill))}
                >
                  <span
                    className="extensions-skill-icon"
                    style={{ background: palette.bg, color: palette.fg }}
                    aria-hidden="true"
                  >
                    <Sparkles size={17} strokeWidth={1.85} />
                  </span>
                  <div className="extensions-skill-copy">
                    <div className="extensions-item-title-row">
                      <h3>{skill.name}</h3>
                      {skill.disableModelInvocation && (
                        <span className="extensions-pill-tag">仅手动</span>
                      )}
                      {projectOverride !== undefined && (
                        <span className={`extensions-pill-tag ${projectOverride ? 'accent' : ''}`}>
                          {projectOverride ? '当前项目启用' : '当前项目停用'}
                        </span>
                      )}
                    </div>
                    <p>{skill.description || '暂无用途说明'}</p>
                    <div className="extensions-skill-meta">
                      <code>/skill:{skill.name}</code>
                      <span>
                        {skill.sourceUrl
                          ? 'GitHub'
                          : skill.origin === 'linked'
                            ? '外部链接'
                            : '本机托管'}
                      </span>
                      <span>
                        {skill.cliScope === 'specific'
                          ? (skill.targetEngines ?? [])
                              .map(
                                (id) =>
                                  providers.find((provider) => provider.id === id)?.displayName ??
                                  id
                              )
                              .join('、') || '未选 CLI'
                          : '通用 CLI'}
                      </span>
                    </div>
                  </div>
                  <div
                    className="extensions-skill-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="extensions-icon-button"
                      title="编辑与配置"
                      aria-label={`编辑 ${skill.name}`}
                      disabled={pending !== null}
                      onClick={() => void act(skill.id, () => openEditor(skill))}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-label={`启用 ${skill.name}`}
                      aria-checked={skill.enabled}
                      className={`switch ${skill.enabled ? 'on' : ''}`}
                      title={skill.enabled ? '全局已启用' : '全局已停用'}
                      disabled={pending !== null}
                      onClick={() =>
                        void act(skill.id, async () => {
                          await window.piDesktop.toggleSkill(skill.id, !skill.enabled);
                          await onRefreshSkills();
                        })
                      }
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      {pluginSkills.length > 0 && (
        <section className="extensions-section">
          <div className="extensions-section-head">
            <div>
              <h2>插件附带技能</h2>
              <p className="extensions-section-sub">由已安装插件提供，可一键复制为我的技能进行自定义修改</p>
            </div>
            <span>{pluginSkills.length} 项</span>
          </div>
          <div className="extensions-skills-grid">
            {pluginSkills.map(({ plugin, skill }) => (
              <article key={skill.id} className="extensions-skill-card static">
                <span className="extensions-skill-icon plugin" aria-hidden="true">
                  <Layers size={17} strokeWidth={1.8} />
                </span>
                <div className="extensions-skill-copy">
                  <div className="extensions-item-title-row">
                    <h3>{skill.name}</h3>
                    <span className={`extensions-pill-tag ${plugin.enabled ? 'accent' : ''}`}>
                      {plugin.name}
                    </span>
                  </div>
                  <p>{skill.description}</p>
                  <div className="extensions-skill-meta">
                    <code>/skill:{skill.name}</code>
                    <span>{plugin.enabled ? '随插件启用' : '插件已停用'}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="extensions-button compact extensions-copy-skill"
                  title="复制到我的技能进行独立修改"
                  disabled={pending !== null}
                  onClick={() =>
                    void act(skill.id, async () => {
                      await revealImported(
                        await window.piDesktop.copyPluginSkill(plugin.id, skill.name)
                      );
                    })
                  }
                >
                  <Copy size={13} />
                  <span>复制编辑</span>
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      {!ownSkills.length && !pluginSkills.length && (
        <ExtensionEmpty
          icon={<Sparkles size={22} />}
          title={
            skills.length || plugins.some((plugin) => plugin.skills.length)
              ? '未找到匹配的技能'
              : '还没有技能'
          }
          description={
            skills.length || plugins.some((plugin) => plugin.skills.length)
              ? '试试更换关键词或调整筛选条件。'
              : '你可以新建自定义技能，也可以直接从 GitHub 或本机目录导入已有的 SKILL.md。'
          }
        >
          {term || status !== 'all' || scope !== 'all' ? (
            <button
              type="button"
              className="extensions-button"
              onClick={() => {
                setQuery('');
                setStatus('all');
                setScope('all');
              }}
            >
              清除筛选
            </button>
          ) : (
            <div className="extensions-empty-actions">
              <button
                type="button"
                className="extensions-button primary"
                onClick={() => setDialog({ kind: 'edit' })}
              >
                <Plus size={15} />
                新建技能
              </button>
              <button
                type="button"
                className="extensions-button"
                onClick={() => setDialog({ kind: 'github' })}
              >
                <Github size={15} />
                从 GitHub 下载
              </button>
            </div>
          )}
        </ExtensionEmpty>
      )}

      {dialog?.kind === 'edit' && (
        <SkillEditor
          key={dialog.doc?.id ?? 'new'}
          doc={dialog.doc}
          skill={skills.find((skill) => skill.id === dialog.doc?.id)}
          providers={providers}
          projects={projects}
          onClose={() => setDialog(null)}
          onRefresh={onRefreshSkills}
          onNotify={onNotify}
          onOverride={onUpdateProjectSkillOverride}
        />
      )}
      {dialog?.kind === 'github' && (
        <GitHubImportDialog
          kind="技能"
          onClose={() => setDialog(null)}
          onImport={async (url) => revealImported(await window.piDesktop.importGitHubSkill(url))}
        />
      )}
      {dialog?.kind === 'scan' && (
        <SkillScanner
          projectPath={activeProject?.path}
          onClose={() => setDialog(null)}
          onImport={revealImported}
        />
      )}
    </>
  );
}

function SkillEditor({
  doc,
  skill,
  providers,
  projects,
  onClose,
  onRefresh,
  onNotify,
  onOverride,
}: {
  doc?: SkillDocument;
  skill?: ManagedSkill;
  providers: CliProviderConfig[];
  projects: ProjectItem[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string) => void;
  onOverride: SkillsViewProps['onUpdateProjectSkillOverride'];
}) {
  const buildInitialOverrides = () => {
    const map: Record<string, boolean> = {};
    if (doc) {
      for (const p of projects) {
        const val = p.skillOverrides?.[doc.id];
        if (typeof val === 'boolean') map[p.id] = val;
      }
    }
    return map;
  };

  const [baseline, setBaseline] = useState(() => ({
    name: doc?.name ?? '',
    description: doc?.description ?? '',
    body: doc?.body ?? '',
    raw: doc?.rawContent ?? '',
    manual: Boolean(doc?.disableModelInvocation),
    enabled: doc?.enabled ?? true,
    scope: (doc?.cliScope === 'specific' ? 'specific' : 'all') as 'all' | 'specific',
    targets: Array.isArray(doc?.targetEngines) ? [...doc.targetEngines] : [],
    overrides: buildInitialOverrides(),
  }));

  const [mode, setMode] = useState<'form' | 'raw'>('form');
  const [name, setName] = useState(baseline.name);
  const [description, setDescription] = useState(baseline.description);
  const [body, setBody] = useState(baseline.body);
  const [raw, setRaw] = useState(baseline.raw);
  const [manual, setManual] = useState(baseline.manual);
  const [enabled, setEnabled] = useState(baseline.enabled);
  const [scope, setScope] = useState<'all' | 'specific'>(baseline.scope);
  const [targets, setTargets] = useState<string[]>(baseline.targets);
  const [overrideMap, setOverrideMap] = useState<Record<string, boolean>>(baseline.overrides);
  const [addProjectId, setAddProjectId] = useState('');
  const [addProjectVal, setAddProjectVal] = useState<'true' | 'false'>('true');
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState('');
  const [footerConfirm, setFooterConfirm] = useState<'remove' | 'discard' | null>(null);

  const serializeOverrides = (m: Record<string, boolean>) =>
    JSON.stringify(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)));

  const effectiveTargets = scope === 'specific' ? [...targets].sort() : [];
  const baselineEffectiveTargets =
    baseline.scope === 'specific' ? [...baseline.targets].sort() : [];

  const formChanged =
    name !== baseline.name ||
    description !== baseline.description ||
    body !== baseline.body ||
    manual !== baseline.manual;
  const rawChanged = raw !== baseline.raw;
  const overridesChanged =
    serializeOverrides(overrideMap) !== serializeOverrides(baseline.overrides);
  const settingsChanged =
    enabled !== baseline.enabled ||
    scope !== baseline.scope ||
    JSON.stringify(effectiveTargets) !== JSON.stringify(baselineEffectiveTargets) ||
    overridesChanged;
  const dirty = formChanged || rawChanged || settingsChanged;

  useEffect(() => {
    if (dirty && justSaved) {
      setJustSaved(false);
    }
  }, [dirty, justSaved]);

  const unconfiguredProjects = useMemo(
    () => projects.filter((p) => !(p.id in overrideMap)),
    [projects, overrideMap]
  );

  useEffect(() => {
    if (!addProjectId || !(unconfiguredProjects.some((p) => p.id === addProjectId))) {
      setAddProjectId(unconfiguredProjects[0]?.id ?? '');
    }
  }, [unconfiguredProjects, addProjectId]);

  function requestClose() {
    if (busy) return;
    if (dirty && footerConfirm !== 'discard') {
      setFooterConfirm('discard');
      return;
    }
    onClose();
  }

  async function save(closeAfter = false) {
    if (busy) return;
    if (scope === 'specific' && !targets.length) {
      setError('请至少选择一个适用的代理（CLI）');
      return;
    }
    const trimmedName = name.trim();
    if (mode === 'form') {
      if (!trimmedName) {
        setError('请填写技能标识');
        return;
      }
      const allowExistingName =
        doc && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(doc.name) && trimmedName === doc.name;
      if (!allowExistingName && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedName)) {
        setError('技能标识仅支持小写字母、数字与单个短横线（例如 report-review）');
        return;
      }
      if (!doc && !body.trim()) {
        setError('请填写技能指令内容');
        return;
      }
    }

    setBusy(true);
    setError('');
    try {
      const settings = {
        enabled,
        cliScope: scope,
        targetEngines: scope === 'specific' ? targets : [],
      };
      const form = {
        name: trimmedName,
        description: description.trim(),
        body,
        disableModelInvocation: manual,
      };
      if (doc) {
        const content =
          mode === 'raw' ? (rawChanged ? { rawContent: raw } : {}) : formChanged ? form : {};
        if (
          (formChanged || rawChanged || settingsChanged) &&
          !(await window.piDesktop.updateSkill(doc.id, { ...content, ...settings }))
        ) {
          throw new Error('找不到此技能');
        }
        // Apply added/changed/removed per-project overrides
        const allProjectIds = new Set([
          ...Object.keys(baseline.overrides),
          ...Object.keys(overrideMap),
        ]);
        for (const pid of allProjectIds) {
          const prevVal = baseline.overrides[pid];
          const nextVal = overrideMap[pid];
          if (prevVal !== nextVal) {
            await onOverride(pid, doc.id, nextVal === undefined ? 'inherit' : nextVal);
          }
        }
        await onRefresh();
        if (closeAfter) {
          onNotify('技能修改已保存');
          onClose();
          return;
        }
        // Refresh updated raw/body from disk so switching Form <-> SKILL.md stays in sync
        const refreshed = await window.piDesktop.readSkill(doc.id).catch(() => null);
        const nextBaseline = {
          name: refreshed?.name ?? trimmedName,
          description: refreshed?.description ?? description.trim(),
          body: refreshed?.body ?? body,
          raw: refreshed?.rawContent ?? raw,
          manual: refreshed ? Boolean(refreshed.disableModelInvocation) : manual,
          enabled,
          scope,
          targets: scope === 'specific' ? [...targets] : [],
          overrides: { ...overrideMap },
        };
        setBaseline(nextBaseline);
        setName(nextBaseline.name);
        setDescription(nextBaseline.description);
        setBody(nextBaseline.body);
        setRaw(nextBaseline.raw);
        setManual(nextBaseline.manual);
        setEnabled(nextBaseline.enabled);
        setScope(nextBaseline.scope);
        setTargets(nextBaseline.targets);
        setJustSaved(true);
        setFooterConfirm(null);
        onNotify('技能修改已保存');
      } else {
        await window.piDesktop.createSkill({ ...form, ...settings });
        await onRefresh();
        onClose();
        onNotify('技能已创建');
      }
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeSkill() {
    if (!doc || busy) return;
    setBusy(true);
    setError('');
    try {
      await window.piDesktop.deleteSkill(doc.id, doc.origin === 'managed');
      await onRefresh();
      onClose();
      onNotify('技能已移除');
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  const overrideEntries = Object.entries(overrideMap);

  return (
    <ExtensionDialog
      title={doc ? `编辑技能 · ${baseline.name}` : '新建技能'}
      description={doc ? undefined : '统一设置生效范围与触发方式，再填写清晰的 Markdown 执行指令。'}
      busy={busy}
      onClose={requestClose}
      footer={
        footerConfirm === 'discard' ? (
          <div className="ext-footer-confirm">
            <span>有尚未保存的修改，是否保存后再关闭？</span>
            <div className="ext-footer-confirm-btns">
              <button
                type="button"
                className="extensions-button compact"
                disabled={busy}
                onClick={onClose}
              >
                不保存
              </button>
              <button
                type="button"
                className="extensions-button compact"
                disabled={busy}
                onClick={() => setFooterConfirm(null)}
              >
                继续编辑
              </button>
              <button
                type="button"
                className="extensions-button primary compact"
                disabled={busy}
                onClick={() => void save(true)}
              >
                {busy ? '保存中…' : '保存修改'}
              </button>
            </div>
          </div>
        ) : footerConfirm === 'remove' ? (
          <div className="ext-footer-confirm">
            <span>
              {doc?.origin === 'linked'
                ? '确认解除此外部技能链接？（不删除原目录）'
                : '确认移除此技能及其本地副本？'}
            </span>
            <div className="ext-footer-confirm-btns">
              <button
                type="button"
                className="extensions-button compact"
                disabled={busy}
                onClick={() => setFooterConfirm(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="extensions-button compact danger"
                disabled={busy}
                onClick={() => void removeSkill()}
              >
                确认移除
              </button>
            </div>
          </div>
        ) : (
          <>
            {doc && (
              <button
                type="button"
                className="extensions-button danger extensions-align-left"
                disabled={busy}
                onClick={() => setFooterConfirm('remove')}
              >
                <Trash2 size={14} />
                移除技能
              </button>
            )}
            <button
              type="button"
              className="extensions-button"
              disabled={busy}
              onClick={requestClose}
            >
              {dirty ? '取消' : '关闭'}
            </button>
            <button
              type="button"
              className={`extensions-button ${justSaved && !dirty ? 'saved' : 'primary'}`}
              disabled={busy || (Boolean(doc) && !dirty)}
              onClick={() => void save()}
            >
              {busy ? (
                '保存中…'
              ) : doc ? (
                justSaved && !dirty ? (
                  <>
                    <Check size={14} strokeWidth={2.4} />
                    已保存
                  </>
                ) : dirty ? (
                  '保存修改'
                ) : (
                  '已保存'
                )
              ) : (
                '创建技能'
              )}
            </button>
          </>
        )
      }
    >
      <div className="extensions-form">
        {/* Unified Compact Activation & Scope Control Card */}
        <div className="ext-control-card">
          <div className="ext-control-row">
            <div>
              <strong>启用状态</strong>
              <small>关闭后该技能在所有项目均暂停生效（下方可按项目单独覆盖）</small>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="启用状态"
              aria-checked={enabled}
              disabled={busy}
              className={`switch ${enabled ? 'on' : ''}`}
              onClick={() => setEnabled(!enabled)}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          {mode === 'form' && (
            <div className="ext-control-row">
              <div>
                <strong>触发方式</strong>
                <small>自动按任务场景匹配，或仅在输入 /skill: 时手动触发</small>
              </div>
              <div className="extensions-segment compact">
                <button
                  type="button"
                  aria-pressed={!manual}
                  disabled={busy}
                  onClick={() => setManual(false)}
                >
                  自动匹配
                </button>
                <button
                  type="button"
                  aria-pressed={manual}
                  disabled={busy}
                  onClick={() => setManual(true)}
                >
                  仅手动调用
                </button>
              </div>
            </div>
          )}

          <div className="ext-control-row">
            <div>
              <strong>适用代理（CLI）</strong>
              <small>决定该技能对哪些 AI CLI 可见（全部代理共用，或仅限勾选的代理）</small>
            </div>
            <div className="extensions-segment compact">
              <button
                type="button"
                aria-pressed={scope === 'all'}
                disabled={busy}
                onClick={() => setScope('all')}
              >
                全部代理
              </button>
              <button
                type="button"
                aria-pressed={scope === 'specific'}
                disabled={busy}
                onClick={() => {
                  setScope('specific');
                  if (!targets.length) {
                    setTargets([
                      providers.find((provider) => provider.enabled)?.id ?? providers[0].id,
                    ]);
                  }
                }}
              >
                指定代理
              </button>
            </div>
          </div>

          {scope === 'specific' && (
            <div className="ext-cli-chips">
              {providers.map((provider) => {
                const checked = targets.includes(provider.id);
                return (
                  <button
                    key={provider.id}
                    type="button"
                    disabled={busy}
                    className={`ext-cli-chip ${checked ? 'selected' : ''}`}
                    onClick={() =>
                      setTargets(
                        checked
                          ? targets.filter((id) => id !== provider.id)
                          : [...targets, provider.id]
                      )
                    }
                  >
                    <CliProviderIcon presetId={provider.presetId} size={13} />
                    <span>{provider.displayName}</span>
                    {checked && <Check size={12} strokeWidth={2.4} />}
                  </button>
                );
              })}
            </div>
          )}

          {doc && projects.length > 0 && (
            <details className="ext-project-overrides" open={overrideEntries.length > 0}>
              <summary>
                <span>按项目单独覆盖</span>
                <span className={`extensions-pill-tag ${overrideEntries.length > 0 ? 'accent' : ''}`}>
                  {overrideEntries.length > 0
                    ? `已覆盖 ${overrideEntries.length} 个项目`
                    : '默认跟随上方开关'}
                </span>
              </summary>
              <div className="ext-project-overrides-list">
                {overrideEntries.map(([pid, enabledVal]) => {
                  const proj = projects.find((p) => p.id === pid);
                  if (!proj) return null;
                  return (
                    <div key={pid} className="ext-override-item">
                      <span className="ext-override-proj-name" title={proj.path}>
                        {proj.name}
                      </span>
                      <div className="ext-override-controls">
                        <div className="extensions-segment compact">
                          <button
                            type="button"
                            aria-pressed={enabledVal === true}
                            disabled={busy}
                            onClick={() =>
                              setOverrideMap((prev) => ({ ...prev, [pid]: true }))
                            }
                          >
                            强制启用
                          </button>
                          <button
                            type="button"
                            aria-pressed={enabledVal === false}
                            disabled={busy}
                            onClick={() =>
                              setOverrideMap((prev) => ({ ...prev, [pid]: false }))
                            }
                          >
                            强制关闭
                          </button>
                        </div>
                        <button
                          type="button"
                          className="extensions-icon-button"
                          style={{ width: 26, height: 26 }}
                          title="移除覆盖（恢复跟随全局）"
                          aria-label={`移除 ${proj.name} 的覆盖`}
                          disabled={busy}
                          onClick={() =>
                            setOverrideMap((prev) => {
                              const next = { ...prev };
                              delete next[pid];
                              return next;
                            })
                          }
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {unconfiguredProjects.length > 0 && (
                  <div className="ext-override-add-row">
                    <select
                      className="extensions-select ext-override-proj-select"
                      aria-label="选择要单独设置的项目"
                      disabled={busy}
                      value={addProjectId}
                      onChange={(e) => setAddProjectId(e.target.value)}
                    >
                      {unconfiguredProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="extensions-select"
                      aria-label="覆盖规则"
                      disabled={busy}
                      value={addProjectVal}
                      onChange={(e) =>
                        setAddProjectVal(e.target.value === 'false' ? 'false' : 'true')
                      }
                    >
                      <option value="true">强制启用</option>
                      <option value="false">强制关闭</option>
                    </select>
                    <button
                      type="button"
                      className="extensions-button compact"
                      disabled={busy || !addProjectId}
                      onClick={() => {
                        if (!addProjectId) return;
                        setOverrideMap((prev) => ({
                          ...prev,
                          [addProjectId]: addProjectVal === 'true',
                        }));
                      }}
                    >
                      <Plus size={13} />
                      添加覆盖
                    </button>
                  </div>
                )}
              </div>
            </details>
          )}
        </div>

        {/* Content Mode Bar (only when editing existing skill) */}
        {doc && (
          <div className="ext-editor-mode-bar">
            <div className="extensions-segment compact" aria-label="技能编辑模式">
              <button
                type="button"
                aria-pressed={mode === 'form'}
                disabled={busy || (mode === 'raw' && rawChanged)}
                onClick={() => setMode('form')}
              >
                <SlidersHorizontal size={13} />
                表单编辑
              </button>
              <button
                type="button"
                aria-pressed={mode === 'raw'}
                disabled={busy || (mode === 'form' && formChanged)}
                onClick={() => setMode('raw')}
              >
                <Code2 size={13} />
                SKILL.md 源码
              </button>
            </div>
            {(formChanged || rawChanged) && (
              <small className="ext-mode-hint">保存内容后可切换编辑模式</small>
            )}
          </div>
        )}

        {mode === 'raw' ? (
          <label>
            SKILL.md 源码
            <textarea
              className="extensions-mono"
              rows={11}
              required
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
              disabled={busy}
            />
          </label>
        ) : (
          <>
            <label>
              <span className="ext-label-with-tag">
                <span>技能标识</span>
                <code>/skill:{name || 'report-review'}</code>
              </span>
              <input
                required
                autoFocus={!doc}
                value={name}
                maxLength={64}
                placeholder="例如 report-review（仅小写字母、数字和短横线）"
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>

            <label>
              适用场景
              <textarea
                rows={3}
                className="ext-desc-textarea"
                value={description}
                maxLength={1024}
                placeholder="写清什么时候应该触发这个技能、适用哪些关键词或工作场景…"
                disabled={busy}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>

            <label>
              技能指令
              <textarea
                rows={7}
                required={!doc}
                value={body}
                disabled={busy}
                placeholder="用 Markdown 写下详细步骤、约束与输出格式要求。"
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
          </>
        )}

        {doc && (
          <small className="extensions-resource-path" title={doc.path}>
            {skill?.sourceUrl ?? doc.path}
          </small>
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

function SkillScanner({
  projectPath,
  onClose,
  onImport,
}: {
  projectPath?: string;
  onClose: () => void;
  onImport: (skill: ManagedSkill) => Promise<void>;
}) {
  const [items, setItems] = useState<DiscoveredExternalSkill[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    window.piDesktop
      .scanExternalSkills(projectPath)
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((err) => {
        if (active) {
          setError(extensionError(err));
          setItems([]);
        }
      });
    return () => {
      active = false;
    };
  }, [projectPath]);

  const filtered = items?.filter((item) =>
    `${item.name} ${item.sourceLabel} ${item.description}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );

  return (
    <ExtensionDialog
      title="扫描本机技能"
      description="自动扫描当前项目及常见 CLI（Pi / Codex / Antigravity / Claude）目录，选中后导入独立副本。"
      busy={busy}
      onClose={onClose}
      footer={
        <button type="button" className="extensions-button" disabled={busy} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className="extensions-form">
        <ExtensionSearch value={query} onChange={setQuery} placeholder="搜索扫描到的本机技能…" />
        {error && (
          <p className="extensions-error" role="alert">
            {error}
          </p>
        )}
        {filtered === undefined ? (
          <p className="extensions-loading" role="status">
            正在扫描本机目录…
          </p>
        ) : !filtered.length ? (
          <p className="extensions-loading">
            {query ? '未找到匹配的本机技能' : '常见目录中没有发现新的可导入技能'}
          </p>
        ) : (
          <div className="extensions-resource-list extensions-discovered">
            {filtered.map((item) => (
              <div key={item.path} className="extensions-setting-row">
                <div style={{ minWidth: 0 }}>
                  <strong>{item.name}</strong>
                  <p>{item.description}</p>
                  <small title={item.path}>{item.sourceLabel}</small>
                </div>
                <button
                  type="button"
                  className="extensions-button compact"
                  disabled={busy || item.alreadyImported}
                  onClick={async () => {
                    setBusy(true);
                    setError('');
                    try {
                      await onImport(await window.piDesktop.importSkill(item.path, 'copy'));
                    } catch (err) {
                      setError(extensionError(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {item.alreadyImported ? (
                    <>
                      <Check size={14} />
                      已导入
                    </>
                  ) : (
                    '导入副本'
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </ExtensionDialog>
  );
}
