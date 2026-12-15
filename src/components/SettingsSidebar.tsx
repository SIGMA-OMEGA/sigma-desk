import React from 'react';
import {
  Search,
  UserCircle2,
  Gauge,
  Settings,
  Blocks,
  Users,
  SlidersHorizontal,
  Palette,
  Sun,
  Globe,
  Keyboard,
  Download,
  Archive,
  HardDrive,
  FileText,
  ArrowUpRight,
  X,
} from 'lucide-react';

export type CodexSettingsTab =
  | 'account'
  | 'usage'
  | 'general'
  | 'appearance'
  | 'agent-team'
  | 'skills'
  | 'config'
  | 'personalization'
  | 'browser'
  | 'shortcuts'
  | 'import'
  | 'archived'
  | 'diagnostics'
  | 'storage';

interface SettingsSidebarProps {
  open: boolean;
  width: number;
  isResizing: boolean;
  activeTab: CodexSettingsTab;
  onSelectTab: (tab: CodexSettingsTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  userDisplayName: string;
  userInitials: string;
  enabledSkillsCount: number;
  archivedThreadsCount?: number;
  agentTeamEnabled?: boolean;
}

interface NavItemDef {
  id: CodexSettingsTab;
  label: string;
  keywords: string;
  icon: React.FC<{ size?: number; strokeWidth?: number }>;
  badge?: string;
}

export const SettingsSidebar: React.FC<SettingsSidebarProps> = ({
  open,
  width,
  isResizing,
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  userDisplayName,
  userInitials,
  enabledSkillsCount,
  archivedThreadsCount = 0,
  agentTeamEnabled = false,
}) => {
  const q = searchQuery.trim().toLowerCase();

  const sections: Array<{ title: string; items: NavItemDef[] }> = [
    {
      title: '账户',
      items: [
        {
          id: 'account',
          label: '账户',
          keywords: '账户 姓名 头像 工作区 sigma cli codex antigravity pi claude 版本 协议',
          icon: UserCircle2,
        },
        {
          id: 'usage',
          label: '使用情况和统计',
          keywords: '使用 统计 token 费用 项目 对话 计费',
          icon: Gauge,
        },
      ],
    },
    {
      title: '应用',
      items: [
        {
          id: 'general',
          label: '常规',
          keywords: '常规 默认 权限 自动压缩 重试 输入框 排队 发送 语音',
          icon: Settings,
        },
        {
          id: 'appearance',
          label: '外观',
          keywords: '外观 主题 深色 浅色 对比度 字体 字号 配色 背景 强调色 对话宽度 屏幕阅读器 appearance theme dark light font',
          icon: Sun,
        },
        {
          id: 'agent-team',
          label: '智能体团队',
          keywords: '智能体 团队 多模型 协作 subagent scout planner worker reviewer',
          icon: Users,
          badge: agentTeamEnabled ? '已开启' : undefined,
        },
        {
          id: 'skills',
          label: '插件与技能',
          keywords: 'plugins 插件库 mcp 安装 skill skills 技能 rules 规则 扩展 开关 隔离',
          icon: Blocks,
          badge: enabledSkillsCount > 0 ? String(enabledSkillsCount) : undefined,
        },
        {
          id: 'config',
          label: '配置',
          keywords: '配置 路径 本地模型 自动识别 发现模型 公司服务器 局域网 端口 Ollama LM Studio llama.cpp vLLM KoboldCpp Xinference SGLang system prompt mcp extensions agents',
          icon: SlidersHorizontal,
        },
        {
          id: 'personalization',
          label: '个性化',
          keywords: '个性化 系统提示词 回复 风格 习惯 记忆 memory 自动压缩 增强压缩 上下文 分段摘要',
          icon: Palette,
        },
        {
          id: 'browser',
          label: '浏览器',
          keywords: '浏览器 browser 链接 内置 外部 下载 历史 子代理 规则 web',
          icon: Globe,
        },
        {
          id: 'shortcuts',
          label: '键盘快捷键',
          keywords: '快捷键 键盘 shortcut ctrl',
          icon: Keyboard,
        },
      ],
    },
    {
      title: '数据与隐私',
      items: [
        {
          id: 'diagnostics',
          label: '诊断日志',
          keywords: '日志 log 诊断 反馈 报错 检测 导出 故障',
          icon: FileText,
        },
        {
          id: 'import',
          label: '导入',
          keywords: '导入 扫描 skill 本地',
          icon: Download,
        },
        {
          id: 'archived',
          label: '已归档的聊天',
          keywords: '归档 聊天 会话 恢复 取消归档 archive thread',
          icon: Archive,
          badge: archivedThreadsCount > 0 ? String(archivedThreadsCount) : undefined,
        },
        {
          id: 'storage',
          label: '设备存储',
          keywords: '存储 目录 会话 文件 数据',
          icon: HardDrive,
        },
      ],
    },
  ];

  const filterItem = (item: NavItemDef) => {
    if (!q) return true;
    return item.label.toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q);
  };

  return (
    <aside
      className={`sidebar settings-sidebar ${open ? '' : 'collapsed'} ${isResizing ? 'resizing' : ''}`}
      style={open ? { width } : undefined}
    >
      <div className="settings-sidebar-title">设置</div>

      <div className="settings-search-pill">
        <Search size={14} strokeWidth={1.8} color="#8b92a1" />
        <input
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="搜索"
        />
        {searchQuery && (
          <button
            className="icon-btn-sm"
            style={{ width: 18, height: 18 }}
            onClick={() => onSearchChange('')}
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div className="sidebar-scroll" style={{ paddingTop: 4 }}>
        {!q && (
          <div className="settings-nav-section">
            <div className="settings-nav-group-label">个人资料</div>
            <button
              className={`settings-profile-row ${activeTab === 'account' ? 'active' : ''}`}
              onClick={() => onSelectTab('account')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <span className="settings-profile-avatar">{userInitials || 'Σ'}</span>
                <span className="settings-profile-name">{userDisplayName || 'Workspace'}</span>
              </div>
              <ArrowUpRight size={13} color="#9ca3af" />
            </button>
          </div>
        )}

        {sections.map((section) => {
          const visible = section.items.filter(filterItem);
          if (visible.length === 0) return null;
          return (
            <div className="settings-nav-section" key={section.title}>
              <div className="settings-nav-group-label">{section.title}</div>
              <div className="settings-nav-list">
                {visible.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      className={`settings-nav-item ${isActive ? 'active' : ''}`}
                      onClick={() => onSelectTab(item.id)}
                    >
                      <Icon size={15} strokeWidth={1.75} />
                      <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                      {item.badge && <span className="settings-nav-badge">{item.badge}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
