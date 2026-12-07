import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { OptionDropdown, type OptionDropdownItem } from './OptionDropdown';
import type {
  AppSettings,
  MemoryItem,
  MemoryKind,
  MemorySettings,
  MemorySnapshot,
  ProjectItem,
} from '../types/pi';

interface MemoryPersonalizationPanelProps {
  settings: AppSettings;
  projects: ProjectItem[];
  activeProjectId?: string;
  onSaveMemorySettings: (next: MemorySettings, toastMessage?: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const KIND_LABELS: Record<MemoryKind, { label: string; bg: string; color: string }> = {
  user: { label: '用户偏好 (USER.md)', bg: '#eff6ff', color: '#2563eb' },
  memory: { label: '长期记忆 (MEMORY.md)', bg: '#f5f3ff', color: '#7c3aed' },
  project: { label: '项目经验', bg: '#ecfdf5', color: '#059669' },
};

const TONE_OPTIONS: Array<OptionDropdownItem<NonNullable<MemorySettings['toneStyle']>>> = [
  { value: 'default', label: '默认', description: '均衡自然，根据任务自动调整语气' },
  { value: 'concise', label: '简明直接', description: '减少寒暄铺垫，直奔结论与代码' },
  { value: 'professional', label: '专业严谨', description: '条理清晰、术语准确、结论先行' },
  { value: 'friendly', label: '亲切自然', description: '语气友好柔和，注重循序渐进讲解' },
  { value: 'candid', label: '直率客观', description: '优先指出根因、缺陷与潜在风险' },
];

const STRUCTURE_OPTIONS: Array<OptionDropdownItem<NonNullable<MemorySettings['structureStyle']>>> = [
  { value: 'default', label: '默认', description: '按内容复杂度自动组合段落与列表' },
  { value: 'structured', label: '偏重标题与列表', description: '多用分级标题、清单与表格提高扫读效率' },
  { value: 'narrative', label: '偏重连贯自然段', description: '减少零碎 bullet，改用流畅段落说明' },
];

const EMOJI_OPTIONS: Array<OptionDropdownItem<NonNullable<MemorySettings['emojiStyle']>>> = [
  { value: 'default', label: '默认', description: '仅在必要提示处偶尔使用' },
  { value: 'less', label: '少用', description: '保持克制干净，尽量不使用表情符号' },
  { value: 'more', label: '适度多用', description: '用直观图标与 Emoji 强化分组层次' },
];

const VISUAL_OPTIONS: Array<OptionDropdownItem<NonNullable<MemorySettings['visualAnswer']>>> = [
  { value: 'default', label: '默认', description: '标准文本与代码回复，按需附带图表' },
  { value: 'rich', label: '更丰富（图表与交互）', description: '优先配 Mermaid 流程图、架构图与对比表' },
  { value: 'minimal', label: '极简文本', description: '以精简文字和代码为主，除非明确要求不画图' },
];

export const MemoryPersonalizationPanel: React.FC<MemoryPersonalizationPanelProps> = ({
  settings,
  projects,
  activeProjectId,
  onSaveMemorySettings,
  onNotify,
}) => {
  const mem: Required<MemorySettings> = {
    enabled: settings.memory?.enabled !== false,
    autoLearn: settings.memory?.autoLearn !== false,
    allowToolChatMemory: settings.memory?.allowToolChatMemory !== false,
    autoSkillSuggestion: settings.memory?.autoSkillSuggestion !== false,
    referenceWritingStyle: Boolean(settings.memory?.referenceWritingStyle),
    toneStyle: settings.memory?.toneStyle ?? 'default',
    structureStyle: settings.memory?.structureStyle ?? 'default',
    emojiStyle: settings.memory?.emojiStyle ?? 'default',
    visualAnswer: settings.memory?.visualAnswer ?? 'default',
  };

  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [learning, setLearning] = useState(false);
  const [syncingCli, setSyncingCli] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [filterKind, setFilterKind] = useState<'all' | MemoryKind>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Add new memory inline form
  const [newKind, setNewKind] = useState<MemoryKind>('user');
  const [newContent, setNewContent] = useState('');
  const [newProjectId, setNewProjectId] = useState(activeProjectId || projects[0]?.id || '');

  const loadSnapshot = useCallback(async () => {
    try {
      const snap = await window.piDesktop?.getMemorySnapshot();
      if (snap) setSnapshot(snap);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const off = window.piDesktop?.onStoreChanged?.(({ reason }) => {
      if (reason.startsWith('memory:')) {
        void loadSnapshot();
      }
    });
    return () => off?.();
  }, [loadSnapshot]);

  const updateMem = (patch: Partial<MemorySettings>, toast?: string) => {
    return onSaveMemorySettings({ ...mem, ...patch }, toast);
  };

  const handleLearnNow = async (forceRescan = false) => {
    setLearning(true);
    try {
      const res = await window.piDesktop?.learnRecentMemories(forceRescan);
      await loadSnapshot();
      if (res) {
        onNotify(
          `已扫描 ${res.scannedThreads} 个多 CLI 会话：新增 ${res.addedCount} 条记忆、合并更新 ${res.updatedCount} 条（共 ${res.totalMemories} 条）`
        );
      }
    } catch (err: any) {
      onNotify(`自动学习失败：${err?.message || String(err)}`);
    } finally {
      setLearning(false);
    }
  };

  const handleSyncExternalClis = async () => {
    setSyncingCli(true);
    try {
      const res = await window.piDesktop?.syncExternalCliMemories();
      await loadSnapshot();
      if (res) {
        if (res.scannedFiles.length === 0) {
          onNotify('未在本机检测到 Codex / Claude / Pi 外部记忆文件（~/.codex/memories、CLAUDE.md 等）');
        } else {
          onNotify(
            `已同步 ${res.scannedFiles.join('、')}：新增 ${res.addedCount} 条、去重合并 ${res.updatedCount} 条`
          );
        }
      }
    } catch (err: any) {
      onNotify(`同步外部 CLI 记忆失败：${err?.message || String(err)}`);
    } finally {
      setSyncingCli(false);
    }
  };

  const handleAddMemory = async () => {
    const content = newContent.trim();
    if (!content) return;
    try {
      await window.piDesktop?.upsertMemory({
        kind: newKind,
        content,
        projectId: newKind === 'project' ? newProjectId || activeProjectId : undefined,
        tags: ['手动添加'],
      });
      setNewContent('');
      await loadSnapshot();
      onNotify('已保存到跨 CLI 统一记忆并同步更新 USER.md / MEMORY.md');
    } catch (err: any) {
      onNotify(`保存记忆失败：${err?.message || String(err)}`);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    await window.piDesktop?.deleteMemory(id);
    await loadSnapshot();
    onNotify('已删除该条记忆');
  };

  const handleClearAll = async () => {
    await window.piDesktop?.clearAllMemories();
    setConfirmClear(false);
    await loadSnapshot();
    onNotify('已清空全部本地记忆');
  };

  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const items = snapshot?.items ?? [];
  const filteredItems = items.filter((item) => {
    if (filterKind !== 'all' && item.kind !== filterKind) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return `${item.content} ${(item.tags ?? []).join(' ')}`.toLowerCase().includes(q);
  });

  const renderToggle = (checked: boolean, onChange: (next: boolean) => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );

  return (
    <>
      {/* 1. Sigma 跨 CLI 统一记忆中枢（参考 Hermes-Agent & Codex） */}
      <div className="codex-settings-section">
        <div
          className="codex-settings-section-title"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Brain size={14} color="#2563eb" />
            <span>跨 CLI 统一记忆与自动学习</span>
          </span>
          <span style={{ fontSize: 11.5, fontWeight: 500, color: '#64748b' }}>
            {items.length} 条记忆 · Pi / Codex / Antigravity / Claude 共享
          </span>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">启用统一记忆</div>
            <div className="codex-setting-desc">
              以 Sigma Desk 为唯一真相源（USER.md / MEMORY.md），无论切换到 Pi、Codex、Antigravity 还是 Claude，均自动注入同一套精炼记忆，避免多 CLI 记忆割裂
            </div>
          </div>
          <div className="codex-setting-control">
            {renderToggle(mem.enabled, (v) =>
              void updateMem({ enabled: v }, v ? '已启用跨 CLI 统一记忆注入' : '已暂停记忆注入')
            )}
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">记忆摘要与多 CLI 同步</div>
            <div className="codex-setting-desc">
              查看、编辑本地记忆条目，或从近期全部 CLI 会话学习、导入本机 Codex/Claude 既有记忆文件（敏感密钥自动脱敏）
            </div>
          </div>
          <div className="codex-setting-control" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 11px', fontSize: 12 }}
              disabled={syncingCli}
              onClick={() => void handleSyncExternalClis()}
              title="导入 ~/.codex/memories、AGENTS.md、~/.claude/CLAUDE.md 中的记忆到统一中枢"
            >
              <Layers size={12.5} />
              <span>{syncingCli ? '同步中…' : '同步外部 CLI 记忆'}</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 11px', fontSize: 12 }}
              disabled={learning}
              onClick={() => void handleLearnNow(true)}
              title="扫描近期全部 CLI 会话并提炼长期偏好与项目经验"
            >
              <RefreshCw size={12.5} className={learning ? 'spin' : undefined} />
              <span>{learning ? '学习中…' : '立即学习更新'}</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 12px', fontSize: 12 }}
              onClick={() => setManageOpen((v) => !v)}
            >
              <span>{manageOpen ? '收起管理' : '管理'}</span>
            </button>
          </div>
        </div>

        {manageOpen && (
          <div
            style={{
              borderTop: '1px solid #eef0f4',
              background: '#fafbfc',
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {/* Quick add memory bar */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="select-field"
                style={{ width: 158, fontSize: 12.5 }}
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as MemoryKind)}
              >
                <option value="user">用户偏好 (USER.md)</option>
                <option value="memory">长期记忆 (MEMORY.md)</option>
                <option value="project">项目经验</option>
              </select>
              {newKind === 'project' && projects.length > 0 && (
                <select
                  className="select-field"
                  style={{ width: 150, fontSize: 12.5 }}
                  value={newProjectId}
                  onChange={(e) => setNewProjectId(e.target.value)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                className="input-field"
                style={{ flex: 1, minWidth: 200, fontSize: 12.5 }}
                placeholder="手动添加一条跨 CLI 共享记忆，例如：回复代码修改后总是给出验证命令…"
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAddMemory();
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                disabled={!newContent.trim()}
                onClick={() => void handleAddMemory()}
              >
                <Plus size={13} />
                <span>添加</span>
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '6px 10px', fontSize: 12 }}
                title="在资源管理器中打开本地 USER.md / MEMORY.md 目录"
                onClick={() => void window.piDesktop?.openMemoryFolder()}
              >
                <FolderOpen size={13} />
                <span>打开目录</span>
              </button>
            </div>

            {/* Filter & search bar */}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
                <Search
                  size={13}
                  style={{
                    position: 'absolute',
                    left: 9,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#94a3b8',
                  }}
                />
                <input
                  className="input-field"
                  style={{ width: '100%', paddingLeft: 28, fontSize: 12 }}
                  placeholder="筛选已保存记忆…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              {(['all', 'user', 'memory', 'project'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`tab-pill ${filterKind === k ? 'active' : ''}`}
                  style={{
                    fontSize: 11.5,
                    border: filterKind === k ? '1px solid var(--border-focus)' : '1px solid var(--border-card)',
                    background: filterKind === k ? 'var(--accent-blue-soft)' : 'var(--bg-elevated)',
                    color: filterKind === k ? 'var(--accent-blue)' : 'var(--text-secondary)',
                  }}
                  onClick={() => setFilterKind(k)}
                >
                  {k === 'all'
                    ? `全部 (${items.length})`
                    : k === 'user'
                      ? '用户偏好'
                      : k === 'memory'
                        ? '长期记忆'
                        : '项目经验'}
                </button>
              ))}
            </div>

            {/* Memory list */}
            {filteredItems.length === 0 ? (
              <div
                style={{
                  padding: '18px 12px',
                  textAlign: 'center',
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                  background: 'var(--bg-elevated)',
                  borderRadius: 10,
                  border: '1px dashed var(--border-card)',
                }}
              >
                暂无记忆条目。可点击上方「同步外部 CLI 记忆」或「立即学习更新」，或在任意 CLI 对话中直接说「记住…」。
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  maxHeight: 280,
                  overflowY: 'auto',
                }}
              >
                {filteredItems.map((item: MemoryItem) => {
                  const meta = KIND_LABELS[item.kind] ?? KIND_LABELS.memory;
                  const projName = item.projectId ? projectNames.get(item.projectId) : undefined;
                  return (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '9px 11px',
                        borderRadius: 9,
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-card)',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: 999,
                              background: meta.bg,
                              color: meta.color,
                            }}
                          >
                            {meta.label}
                          </span>
                          {projName && (
                            <span
                              style={{
                                fontSize: 10.5,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: 'var(--bg-subtle)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {projName}
                            </span>
                          )}
                          {(item.tags ?? []).slice(0, 2).map((tag) => (
                            <span
                              key={tag}
                              style={{
                                fontSize: 10.5,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: 'var(--bg-subtle)',
                                color: 'var(--text-muted)',
                                border: '1px solid var(--border-hairline)',
                              }}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--text-primary)', lineHeight: 1.5, wordBreak: 'break-word' }}>
                          {item.content}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn-sm"
                        title="删除这条记忆"
                        onClick={() => void handleDeleteMemory(item.id)}
                      >
                        <X size={13.5} color="#94a3b8" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">启用自动学习与记忆更新</div>
            <div className="codex-setting-desc">
              自动汇总 Pi / Codex / Antigravity / Claude 全部近期会话，提炼你的偏好、项目约定与排障经验，持续更新 USER.md 与 MEMORY.md
            </div>
          </div>
          <div className="codex-setting-control">
            {renderToggle(mem.autoLearn, (v) =>
              void updateMem({ autoLearn: v }, v ? '已开启自动学习与记忆更新' : '已关闭后台自动学习')
            )}
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">允许从使用工具的聊天中生成记忆</div>
            <div className="codex-setting-desc">
              从使用过 MCP 工具、浏览器或网页搜索的聊天中提炼并生成记忆
            </div>
          </div>
          <div className="codex-setting-control">
            {renderToggle(mem.allowToolChatMemory, (v) =>
              void updateMem(
                { allowToolChatMemory: v },
                v ? '已允许从工具聊天生成记忆' : '已跳过含工具/搜索调用的聊天记忆提取'
              )
            )}
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">删除 Sigma 本地记忆</div>
            <div className="codex-setting-desc">
              清除本机保存的全部记忆条目并重置 USER.md / MEMORY.md
            </div>
          </div>
          <div className="codex-setting-control">
            {confirmClear ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 12, padding: '4px 10px' }}
                  onClick={() => setConfirmClear(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{
                    fontSize: 12,
                    padding: '4px 10px',
                    color: '#dc2626',
                    borderColor: '#fecaca',
                    background: '#fef2f2',
                  }}
                  onClick={() => void handleClearAll()}
                >
                  确认清空
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn"
                disabled={items.length === 0}
                style={{
                  fontSize: 12,
                  padding: '5px 12px',
                  color: items.length > 0 ? '#dc2626' : '#94a3b8',
                  borderColor: items.length > 0 ? '#fecaca' : '#e5e7eb',
                  background: items.length > 0 ? '#fff5f5' : '#f8fafc',
                }}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 size={12.5} />
                <span>删除</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. 回复风格与写作个性化（使用图 8 风格浮动卡片下拉） */}
      <div className="codex-settings-section">
        <div className="codex-settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Sparkles size={14} color="#2563eb" />
          <span>回复风格与个性化</span>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">基础风格和语气</div>
            <div className="codex-setting-desc">选择助手回复的整体语气与信息密度</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="基础风格和语气"
              value={mem.toneStyle}
              options={TONE_OPTIONS}
              onChange={(v) => void updateMem({ toneStyle: v }, '已更新基础风格和语气')}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">标题和列表</div>
            <div className="codex-setting-desc">选择回复中使用标题层级、列表和表格的偏好</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="标题和列表"
              value={mem.structureStyle}
              options={STRUCTURE_OPTIONS}
              onChange={(v) => void updateMem({ structureStyle: v }, '已更新标题和列表风格')}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">可视化回答</div>
            <div className="codex-setting-desc">在标准文本回复与包含更多 Mermaid 图表、交互式 HTML 卡片的回复间选择</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="可视化回答"
              value={mem.visualAnswer}
              options={VISUAL_OPTIONS}
              onChange={(v) => void updateMem({ visualAnswer: v }, '已更新可视化回答偏好')}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">表情符号</div>
            <div className="codex-setting-desc">选择在回复中使用表情符号的频率</div>
          </div>
          <div className="codex-setting-control">
            <OptionDropdown
              ariaLabel="表情符号"
              value={mem.emojiStyle}
              options={EMOJI_OPTIONS}
              onChange={(v) => void updateMem({ emojiStyle: v }, '已更新表情符号偏好')}
            />
          </div>
        </div>

        <div className="codex-setting-row">
          <div className="codex-setting-meta">
            <div className="codex-setting-title">参考我的写作风格</div>
            <div className="codex-setting-desc">
              让助手参考你的历史聊天记录与当前项目文档，贴合你的表达习惯与术语风格
            </div>
          </div>
          <div className="codex-setting-control">
            {renderToggle(mem.referenceWritingStyle, (v) =>
              void updateMem(
                { referenceWritingStyle: v },
                v ? '已开启参考写作风格' : '已关闭参考写作风格'
              )
            )}
          </div>
        </div>
      </div>
    </>
  );
};
