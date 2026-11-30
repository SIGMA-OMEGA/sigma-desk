import React from 'react';
import { Blocks, Box, Scale, Sparkles } from 'lucide-react';
import type { InstalledPlugin } from '../types/pi';
import { PluginBrandIcon } from './PluginBrandIcons';
import type { ExtensionTab } from './PluginsView';

interface ExtensionsSidebarProps {
  open: boolean;
  width: number;
  isResizing: boolean;
  activeTab: ExtensionTab;
  onSelectTab: (tab: ExtensionTab) => void;
  plugins: InstalledPlugin[];
  enabledSkillsCount: number;
  enabledRulesCount: number;
  selectedPluginId?: string | null;
  onSelectInstalledPlugin: (pluginId: string) => void;
}

export function PluginMiniIcon({ id, size = 16 }: { id: string; size?: number }) {
  return (
    <span className="ext-mini-icon brand" aria-hidden="true">
      <PluginBrandIcon id={id} size={size} />
    </span>
  );
}

export const ExtensionsSidebar: React.FC<ExtensionsSidebarProps> = ({
  open,
  width,
  isResizing,
  activeTab,
  onSelectTab,
  plugins,
  enabledSkillsCount,
  enabledRulesCount,
  selectedPluginId,
  onSelectInstalledPlugin,
}) => {
  return (
    <aside
      className={`sidebar extensions-sidebar ${open ? '' : 'collapsed'} ${isResizing ? 'resizing' : ''}`}
      style={open ? { width } : undefined}
    >
      <div className="settings-sidebar-title">自定义</div>

      <nav className="extensions-sidebar-nav" aria-label="插件、技能与规则导航">
        <button
          type="button"
          className={`settings-nav-item ${activeTab === 'plugins' ? 'active' : ''}`}
          onClick={() => onSelectTab('plugins')}
        >
          <Blocks size={15} strokeWidth={1.75} />
          <span className="settings-nav-label">插件</span>
          {plugins.length > 0 && <span className="settings-nav-badge">{plugins.length}</span>}
        </button>

        <button
          type="button"
          className={`settings-nav-item ${activeTab === 'skills' ? 'active' : ''}`}
          onClick={() => onSelectTab('skills')}
        >
          <Box size={15} strokeWidth={1.75} />
          <span className="settings-nav-label">技能</span>
          {enabledSkillsCount > 0 && (
            <span className="settings-nav-badge">{enabledSkillsCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`settings-nav-item ${activeTab === 'rules' ? 'active' : ''}`}
          onClick={() => onSelectTab('rules')}
        >
          <Scale size={15} strokeWidth={1.75} />
          <span className="settings-nav-label">规则</span>
          {enabledRulesCount > 0 && (
            <span className="settings-nav-badge">{enabledRulesCount}</span>
          )}
        </button>
      </nav>

      <div className="extensions-sidebar-installed">
        <div className="settings-group-title">已安装插件</div>
        {plugins.length === 0 ? (
          <div className="extensions-sidebar-empty">
            <Sparkles size={13} strokeWidth={1.75} />
            <span>从右侧插件库一键安装</span>
          </div>
        ) : (
          <div className="extensions-sidebar-list">
            {plugins.map((plugin) => (
              <button
                key={plugin.id}
                type="button"
                className={`extensions-sidebar-plugin-item ${selectedPluginId === plugin.id ? 'active' : ''} ${plugin.enabled ? '' : 'disabled'}`}
                onClick={() => onSelectInstalledPlugin(plugin.id)}
                title={`${plugin.name} · ${plugin.enabled ? '已启用' : '已停用'}`}
              >
                <PluginMiniIcon id={plugin.id} size={15} />
                <span className="extensions-sidebar-plugin-name">{plugin.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
