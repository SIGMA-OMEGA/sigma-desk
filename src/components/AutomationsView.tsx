import React, { useState } from 'react';
import { CalendarClock, Play, Plus, Trash2, Save } from 'lucide-react';
import type { AutomationItem, ProjectItem } from '../types/pi';

interface AutomationsViewProps {
  automations: AutomationItem[];
  projects: ProjectItem[];
  onSaveAutomation: (
    item: Omit<AutomationItem, 'id' | 'createdAt'> & { id?: string }
  ) => Promise<void>;
  onDeleteAutomation: (id: string) => Promise<void>;
  onRunAutomation: (item: AutomationItem) => Promise<void>;
}

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  automations,
  projects,
  onSaveAutomation,
  onDeleteAutomation,
  onRunAutomation,
}) => {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');

  const handleSave = async () => {
    if (!name.trim() || !prompt.trim() || !projectId) return;
    await onSaveAutomation({
      name: name.trim(),
      description: description.trim(),
      projectId,
      prompt: prompt.trim(),
    });
    setEditing(false);
    setName('');
    setDescription('');
    setPrompt('');
  };

  return (
    <div className="page-view">
      <div className="page-header">
        <div>
          <h1 className="page-title">自动化指令与工作流</h1>
          <p className="page-subtitle">
            保存你在各个项目中高频使用的任务指令，一键在对应项目中启动新会话并交给 AI 智能体执行。
          </p>
        </div>
        <button
          className="btn btn-primary"
          disabled={projects.length === 0}
          onClick={() => {
            setProjectId(projects[0]?.id ?? '');
            setEditing(true);
          }}
        >
          <Plus size={14} />
          <span>新建工作流</span>
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '22px 28px' }}>
        <div style={{ maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {editing && (
            <div
              style={{
                border: '1px solid var(--border-focus)',
                borderRadius: 13,
                padding: 16,
                background: 'var(--bg-elevated)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 14 }}>新建一键工作流</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 10 }}>
                <input
                  className="input-field"
                  placeholder="任务名称，例如：每日报表检查与生成"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <select
                  className="select-field"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <input
                className="input-field"
                placeholder="简短说明（可选）"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <textarea
                className="textarea-field"
                rows={4}
                placeholder="输入发给 AI 智能体的完整指令…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn" onClick={() => setEditing(false)}>
                  取消
                </button>
                <button className="btn btn-blue" onClick={handleSave}>
                  <Save size={13} />
                  <span>保存工作流</span>
                </button>
              </div>
            </div>
          )}

          {automations.length === 0 && !editing ? (
            <div style={{ padding: '56px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
              <CalendarClock size={28} strokeWidth={1.6} style={{ marginBottom: 10, opacity: 0.6 }} />
              <div style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 600, marginBottom: 4 }}>
                还没有保存的自动化工作流
              </div>
              <div style={{ fontSize: 12.5 }}>
                可以把重复性的检查、构建、报表生成或代码审查指令存成模板，随时一键触发。
              </div>
            </div>
          ) : (
            automations.map((item) => {
              const proj = projects.find((p) => p.id === item.projectId);
              return (
                <div
                  key={item.id}
                  style={{
                    border: '1px solid var(--border-card)',
                    borderRadius: 12,
                    padding: '14px 16px',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 14,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</span>
                      {proj && <span className="chat-header-project-tag">{proj.name}</span>}
                    </div>
                    {item.description && (
                      <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 6 }}>
                        {item.description}
                      </div>
                    )}
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        fontFamily: 'var(--font-mono)',
                        background: 'var(--bg-subtle)',
                        padding: '7px 10px',
                        borderRadius: 8,
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {item.prompt}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      className="btn btn-blue"
                      onClick={() => onRunAutomation(item)}
                      disabled={!proj}
                    >
                      <Play size={13} />
                      <span>立即运行</span>
                    </button>
                    <button
                      className="btn btn-danger"
                      onClick={() => onDeleteAutomation(item.id)}
                      title="删除"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
