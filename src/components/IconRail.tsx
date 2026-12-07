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
import { CodexTooltip } from './CodexTooltip';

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
}) => {
  return (
    <aside className="icon-rail">
      <div className="rail-group">
        <CodexTooltip label="项目与对话" placement="right">
          <button
            className={`rail-btn ${activeSection === 'chat' ? 'active' : ''}`}
            onClick={() => onSelectSection('chat')}
          >
            <Home size={17} strokeWidth={1.85} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="工作区浏览器" placement="right">
          <button
            className={`rail-btn ${activeSection === 'chat' && rightPanelOpen && rightPanelTab === 'newtab' ? 'active' : ''}`}
            onClick={() => {
              onSelectSection('chat');
              onOpenRightTab('newtab');
            }}
          >
            <FolderOpen size={17} strokeWidth={1.75} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="自动化" placement="right">
          <button
            className={`rail-btn ${activeSection === 'automations' ? 'active' : ''}`}
            onClick={() => onSelectSection('automations')}
          >
            <CalendarClock size={17} strokeWidth={1.75} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="插件、技能与规则" placement="right">
          <button
            className={`rail-btn ${activeSection === 'plugins' ? 'active' : ''}`}
            onClick={() => onSelectSection('plugins')}
          >
            <Blocks size={17} strokeWidth={1.75} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="变更与分支" placement="right">
          <button
            className={`rail-btn ${activeSection === 'chat' && rightPanelOpen && rightPanelTab === 'changes' ? 'active' : ''}`}
            onClick={() => {
              onSelectSection('chat');
              onOpenRightTab('changes');
            }}
          >
            <GitBranch size={17} strokeWidth={1.75} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="偏好设置" placement="right">
          <button
            className={`rail-btn ${activeSection === 'settings' ? 'active' : ''}`}
            onClick={() => onSelectSection('settings')}
          >
            <SlidersHorizontal size={17} strokeWidth={1.75} />
          </button>
        </CodexTooltip>
      </div>

      <div className="rail-group">
        <CodexTooltip label="设置" placement="right">
          <button
            className={`rail-settings ${activeSection === 'settings' ? 'active' : ''}`}
            onClick={() => onSelectSection('settings')}
            aria-current={activeSection === 'settings' ? 'page' : undefined}
          >
            <Settings size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </CodexTooltip>
      </div>
    </aside>
  );
};
