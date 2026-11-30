import React, { useRef, useState } from 'react';
import {
  FileText,
  Folder,
  Globe,
  Pencil,
  Plus,
  Scale,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ManagedRule, ProjectItem, RuleActivation, RuleScope } from '../types/pi';
import {
  ExtensionAdd,
  ExtensionDialog,
  ExtensionEmpty,
  ExtensionSearch,
  extensionError,
} from './ExtensionControls';

export interface RulesViewProps {
  rules: ManagedRule[];
  projects: ProjectItem[];
  activeProjectId?: string;
  onRefresh: () => Promise<void>;
  onNotify: (message: string) => void;
}

const RULE_TEMPLATES: Array<{
  name: string;
  description: string;
  scope: RuleScope;
  activation: RuleActivation;
  content: string;
}> = [
  {
    name: '简体中文沟通规范',
    description: '所有回复、计划步骤、提问与选项默认使用简体中文，保留代码与路径原样。',
    scope: 'global',
    activation: 'always',
    content:
      '1. 所有回复、进度说明、计划步骤均使用简体中文。\n2. 提问或提供多选方案时，问题与所有选项均用简体中文表述。\n3. 代码标识符、CLI 命令与文件路径保持原样，不强行翻译。',
  },
  {
    name: '改代码后必须验证构建',
    description: '完成代码改动后自动运行类型检查与构建/测试，不跳过验证直接汇报。',
    scope: 'global',
    activation: 'always',
    content:
      '修改源码后必须执行项目对应的类型检查、构建或单元测试，确认退出码为 0 后再向用户交付结果；如检查失败，先修复全部报错再重新验证。',
  },
  {
    name: '危险操作前二次确认',
    description: '执行删除文件、清库、强制覆盖或修改生产配置前，必须先获得用户明确确认。',
    scope: 'global',
    activation: 'always',
    content:
      '在执行任何不可逆的数据删除（如 rm -rf、DROP TABLE、TRUNCATE、清空配置或强推远程分支）之前，必须先向用户说明影响范围并获得明确同意。',
  },
  {
    name: '代码清晰与最小改动原则',
    description: '优先做清晰、可维护的最小必要改动，保持与既有代码风格一致。',
    scope: 'global',
    activation: 'always',
    content:
      '修改既有模块前先阅读上下文与周边约定；避免无关重构和过度抽象，保持命名、配色、排版与项目既有设计体系一致。',
  },
];

const ACTIVATION_LABELS: Record<RuleActivation, string> = {
  always: '始终生效',
  glob: '按路径匹配',
  manual: '手动参考',
};

export function RulesView({
  rules,
  projects,
  activeProjectId,
  onRefresh,
  onNotify,
}: RulesViewProps) {
  const [query, setQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'project'>('all');
  const [editing, setEditing] = useState<{ mode: 'new' | 'edit'; rule?: ManagedRule } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const busyRef = useRef(false);

  const term = query.trim().toLowerCase();
  const filtered = rules.filter((r) => {
    if (scopeFilter !== 'all' && r.scope !== scopeFilter) return false;
    if (!term) return true;
    const projectName = projects.find((p) => p.id === r.projectId)?.name ?? '';
    return [r.name, r.description, r.content, r.globs ?? '', projectName].some((field) =>
      field.toLowerCase().includes(term)
    );
  });

  const globalRules = filtered.filter((r) => r.scope === 'global');
  const projectRules = filtered.filter((r) => r.scope === 'project');

  async function runAction(id: string, fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setPendingId(id);
    try {
      await fn();
    } catch (err) {
      onNotify(extensionError(err));
    } finally {
      busyRef.current = false;
      setPendingId(null);
    }
  }

  async function addTemplate(tpl: (typeof RULE_TEMPLATES)[number]) {
    await runAction(`tpl:${tpl.name}`, async () => {
      await window.piDesktop.upsertRule({
        name: tpl.name,
        description: tpl.description,
        content: tpl.content,
        scope: tpl.scope,
        activation: tpl.activation,
        enabled: true,
      });
      await onRefresh();
      onNotify(`已添加规则「${tpl.name}」`);
    });
  }

  const renderRuleCard = (rule: ManagedRule) => {
    const projectName =
      rule.scope === 'project'
        ? projects.find((p) => p.id === rule.projectId)?.name || '已删除项目'
        : null;
    return (
      <article
        key={rule.id}
        className="extensions-skill-card"
        onClick={() => setEditing({ mode: 'edit', rule })}
      >
        <span
          className="extensions-skill-icon"
          style={{
            background: rule.scope === 'global' ? '#eff6ff' : '#f5f3ff',
            color: rule.scope === 'global' ? '#2563eb' : '#7c3aed',
          }}
          aria-hidden="true"
        >
          {rule.scope === 'global' ? <Globe size={17} /> : <Folder size={17} />}
        </span>
        <div className="extensions-skill-copy">
          <div className="extensions-item-title-row">
            <h3>{rule.name}</h3>
            <span className={`extensions-pill-tag ${rule.scope === 'global' ? 'accent' : ''}`}>
              {rule.scope === 'global' ? '全局' : projectName}
            </span>
            <span className="extensions-pill-tag">{ACTIVATION_LABELS[rule.activation]}</span>
          </div>
          <p>{rule.description || rule.content.replace(/\s+/g, ' ').slice(0, 90)}</p>
          {rule.activation === 'glob' && rule.globs && (
            <div className="extensions-skill-meta">
              <code>{rule.globs}</code>
            </div>
          )}
        </div>
        <div className="extensions-skill-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="extensions-icon-button"
            title="编辑规则"
            aria-label={`编辑 ${rule.name}`}
            disabled={pendingId !== null}
            onClick={() => setEditing({ mode: 'edit', rule })}
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            role="switch"
            aria-label={`启用 ${rule.name}`}
            aria-checked={rule.enabled}
            className={`switch ${rule.enabled ? 'on' : ''}`}
            disabled={pendingId !== null}
            onClick={() =>
              void runAction(rule.id, async () => {
                await window.piDesktop.upsertRule({ ...rule, enabled: !rule.enabled });
                await onRefresh();
              })
            }
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </article>
    );
  };

  return (
    <>
      <header className="extensions-header-row">
        <div>
          <h1>规则</h1>
          <p>
            类似 Antigravity Rules，为全部项目或指定项目配置常驻生效的沟通习惯、编码规范与安全约束。
          </p>
        </div>
      </header>

      <div className="extensions-tools">
        <ExtensionSearch value={query} onChange={setQuery} placeholder="搜索规则名称、正文或项目…" />
        <div className="extensions-toolbar-actions">
          <ExtensionAdd
            label="添加规则"
            items={[
              {
                label: '新建空白规则',
                description: '自定义全局或项目专属行为准则',
                icon: <Plus size={15} />,
                action: () => setEditing({ mode: 'new' }),
              },
              ...RULE_TEMPLATES.map((tpl) => ({
                label: `模板：${tpl.name}`,
                description: tpl.description,
                icon: tpl.name.includes('危险') ? <ShieldAlert size={15} /> : <Sparkles size={15} />,
                action: () => void addTemplate(tpl),
              })),
            ]}
          />
        </div>
      </div>

      <div className="extensions-filters">
        <div className="extensions-segment" aria-label="规则作用域">
          {(
            [
              ['all', '全部'],
              ['global', '全局规则'],
              ['project', '项目规则'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={scopeFilter === val}
              onClick={() => setScopeFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {globalRules.length > 0 && (
        <section className="extensions-section">
          <div className="extensions-section-head">
            <div>
              <h2>全局规则</h2>
              <p className="extensions-section-sub">自动注入所有项目与所有已接入 CLI 的对话上下文</p>
            </div>
            <span>{globalRules.length} 项</span>
          </div>
          <div className="extensions-skills-grid">{globalRules.map(renderRuleCard)}</div>
        </section>
      )}

      {projectRules.length > 0 && (
        <section className="extensions-section">
          <div className="extensions-section-head">
            <div>
              <h2>项目规则</h2>
              <p className="extensions-section-sub">仅在对应项目会话中自动生效</p>
            </div>
            <span>{projectRules.length} 项</span>
          </div>
          <div className="extensions-skills-grid">{projectRules.map(renderRuleCard)}</div>
        </section>
      )}

      {!globalRules.length && !projectRules.length && (
        <ExtensionEmpty
          icon={<Scale size={22} />}
          title={rules.length ? '未找到匹配的规则' : '还没有配置规则'}
          description={
            rules.length
              ? '试试更换关键词或切换全局/项目筛选。'
              : '规则会在每次对话自动生效（例如回复语言、测试要求、安全边界）。你可以新建规则，或直接选用下方常用模板。'
          }
        >
          {term || scopeFilter !== 'all' ? (
            <button
              type="button"
              className="extensions-button"
              onClick={() => {
                setQuery('');
                setScopeFilter('all');
              }}
            >
              清除筛选
            </button>
          ) : (
            <div className="extensions-empty-actions">
              <button
                type="button"
                className="extensions-button primary"
                onClick={() => setEditing({ mode: 'new' })}
              >
                <Plus size={15} />
                新建规则
              </button>
              <button
                type="button"
                className="extensions-button"
                onClick={() => void addTemplate(RULE_TEMPLATES[0])}
              >
                <FileText size={15} />
                添加简体中文规则
              </button>
            </div>
          )}
        </ExtensionEmpty>
      )}

      {editing && (
        <RuleEditor
          key={editing.rule?.id ?? 'new'}
          rule={editing.rule}
          projects={projects}
          defaultProjectId={activeProjectId}
          onClose={() => setEditing(null)}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}
    </>
  );
}

function RuleEditor({
  rule,
  projects,
  defaultProjectId,
  onClose,
  onRefresh,
  onNotify,
}: {
  rule?: ManagedRule;
  projects: ProjectItem[];
  defaultProjectId?: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [name, setName] = useState(rule?.name ?? '');
  const [description, setDescription] = useState(rule?.description ?? '');
  const [content, setContent] = useState(rule?.content ?? '');
  const [scope, setScope] = useState<RuleScope>(rule?.scope ?? 'global');
  const [projectId, setProjectId] = useState(
    rule?.projectId ?? defaultProjectId ?? projects[0]?.id ?? ''
  );
  const [activation, setActivation] = useState<RuleActivation>(rule?.activation ?? 'always');
  const [globs, setGlobs] = useState(rule?.globs ?? '');
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function save() {
    if (busy) return;
    if (!name.trim() || !content.trim()) {
      setError('请填写规则名称与规则正文');
      return;
    }
    if (scope === 'project' && !projectId) {
      setError('请选择所属项目');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await window.piDesktop.upsertRule({
        id: rule?.id,
        name: name.trim(),
        description: description.trim(),
        content,
        scope,
        projectId: scope === 'project' ? projectId : undefined,
        activation,
        globs: activation === 'glob' ? globs.trim() : undefined,
        enabled,
      });
      await onRefresh();
      onClose();
      onNotify(rule ? '规则已更新' : '规则已创建');
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeRule() {
    if (!rule || busy) return;
    setBusy(true);
    setError('');
    try {
      await window.piDesktop.deleteRule(rule.id);
      await onRefresh();
      onClose();
      onNotify('规则已删除');
    } catch (err) {
      setError(extensionError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ExtensionDialog
      title={rule ? `编辑规则 · ${rule.name}` : '新建规则'}
      description="规则会自动注入对应项目的智能体上下文，统一规范回答风格与工程边界。"
      busy={busy}
      onClose={onClose}
      footer={
        confirmRemove ? (
          <div className="ext-footer-confirm">
            <span>确认永久删除规则「{rule?.name}」？</span>
            <div className="ext-footer-confirm-btns">
              <button
                type="button"
                className="extensions-button compact"
                disabled={busy}
                onClick={() => setConfirmRemove(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="extensions-button compact danger"
                disabled={busy}
                onClick={() => void removeRule()}
              >
                确认删除
              </button>
            </div>
          </div>
        ) : (
          <>
            {rule && (
              <button
                type="button"
                className="extensions-button danger extensions-align-left"
                disabled={busy}
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 size={14} />
                删除规则
              </button>
            )}
            <button type="button" className="extensions-button" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="extensions-button primary"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? '保存中…' : rule ? '保存修改' : '创建规则'}
            </button>
          </>
        )
      }
    >
      <div className="extensions-form">
        {/* Unified Activation & Scope Card */}
        <div className="ext-control-card">
          <div className="ext-control-row">
            <div>
              <strong>启用规则</strong>
              <small>开启后会在匹配范围的会话中自动生效</small>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="启用规则"
              aria-checked={enabled}
              disabled={busy}
              className={`switch ${enabled ? 'on' : ''}`}
              onClick={() => setEnabled(!enabled)}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="ext-control-row">
            <div>
              <strong>作用范围</strong>
              <small>全局规则对所有项目生效；项目规则仅限指定工作区</small>
            </div>
            <div className="extensions-segment compact">
              <button
                type="button"
                aria-pressed={scope === 'global'}
                disabled={busy}
                onClick={() => setScope('global')}
              >
                全局
              </button>
              <button
                type="button"
                aria-pressed={scope === 'project'}
                disabled={busy || projects.length === 0}
                onClick={() => setScope('project')}
              >
                指定项目
              </button>
            </div>
          </div>

          {scope === 'project' && (
            <div className="ext-control-subrow">
              <select
                className="extensions-select"
                style={{ width: '100%' }}
                value={projectId}
                disabled={busy}
                onChange={(e) => setProjectId(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}（{p.path}）
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="ext-control-row">
            <div>
              <strong>生效模式</strong>
              <small>可选择始终注入或仅在匹配文件模式时应用</small>
            </div>
            <div className="extensions-segment compact">
              {(
                [
                  ['always', '始终'],
                  ['glob', '按路径'],
                  ['manual', '仅参考'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={activation === val}
                  disabled={busy}
                  onClick={() => setActivation(val)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {activation === 'glob' && (
            <div className="ext-control-subrow">
              <input
                value={globs}
                disabled={busy}
                placeholder="文件匹配模式，例如：src/**/*.tsx, electron/**/*.ts"
                onChange={(e) => setGlobs(e.target.value)}
              />
            </div>
          )}
        </div>

        <label>
          规则名称
          <input
            autoFocus
            value={name}
            maxLength={80}
            disabled={busy}
            placeholder="例如：代码修改后必须运行构建验证"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label>
          简短说明（可选）
          <input
            value={description}
            maxLength={240}
            disabled={busy}
            placeholder="一句话概括这条规则的目的"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <label>
          规则正文（Markdown）
          <textarea
            rows={7}
            value={content}
            disabled={busy}
            placeholder="写清楚智能体必须遵守的准则、禁忌或输出约定…"
            onChange={(e) => setContent(e.target.value)}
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
