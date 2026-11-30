import React from 'react';
import {
  Home,
  FolderOpen,
  CalendarClock,
  Blocks,
  GitBranch,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import type { ActiveNavSection, RightPanelTab } from '../types/pi';

interface IconRailProps {
  activeSection: ActiveNavSection;
  onSelectSection: (section: ActiveNavSection) => void;
  rightPanelOpen: boolean;
  rightPanelTab: RightPanelTab;
  onOpenRightTab: (tab: RightPanelTab) => void;
  enabledPluginCount: number;
}

export const IconRail: React.FC<IconRailProps> = ({
  activeSection,
  onSelectSection,
  rightPanelOpen,
  rightPanelTab,
  onOpenRightTab,
  enabledPluginCount,
}) => {
  return (
    <aside className="icon-rail">
      <div className="rail-group">
        <button
          className={`rail-btn ${activeSection === 'chat' ? 'active' : ''}`}
          onClick={() => onSelectSection('chat')}
          title="项目与对话"
        >
          <Home size={17} strokeWidth={1.85} />
        </button>

        <button
          className={`rail-btn ${activeSection === 'chat' && rightPanelOpen && rightPanelTab === 'newtab' ? 'active' : ''}`}
          onClick={() => {
            onSelectSection('chat');
            onOpenRightTab('newtab');
          }}
          title="工作区浏览器面板"
        >
          <FolderOpen size={17} strokeWidth={1.75} />
        </button>

        <button
          className={`rail-btn ${activeSection === 'automations' ? 'active' : ''}`}
          onClick={() => onSelectSection('automations')}
          title="自动化指令与模板"
        >
          <CalendarClock size={17} strokeWidth={1.75} />
        </button>

        <button
          className={`rail-btn ${activeSection === 'plugins' ? 'active' : ''}`}
          onClick={() => onSelectSection('plugins')}
          title="插件、技能与规则"
          aria-label="插件、技能与规则"
        >
          <Blocks size={17} strokeWidth={1.75} />
        </button>

        <button
          className={`rail-btn ${activeSection === 'chat' && rightPanelOpen && rightPanelTab === 'changes' ? 'active' : ''}`}
          onClick={() => {
            onSelectSection('chat');
            onOpenRightTab('changes');
          }}
          title="Git 变更与会话分支树"
        >
          <GitBranch size={17} strokeWidth={1.75} />
        </button>

        <button
          className={`rail-btn ${activeSection === 'settings' ? 'active' : ''}`}
          onClick={() => onSelectSection('settings')}
          title="设置"
        >
          <SlidersHorizontal size={17} strokeWidth={1.75} />
        </button>
      </div>

      <div className="rail-group">
        <button
          className={`rail-settings ${activeSection === 'settings' ? 'active' : ''}`}
          onClick={() => onSelectSection('settings')}
          title="设置"
          aria-label="设置"
          aria-current={activeSection === 'settings' ? 'page' : undefined}
        >
          <Settings size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
};
