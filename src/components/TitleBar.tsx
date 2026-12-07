import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Square,
  Copy,
  X,
} from 'lucide-react';
import { CodexTooltip } from './CodexTooltip';
import { PanelToggleIcon } from './PanelToggleIcon';

interface TitleBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onNewChat: () => void;
  onAddProject: () => void;
  onOpenSkills: () => void;
  onOpenSettings: () => void;
  onToggleRightPanel: () => void;
}

type MenuKey = 'file' | 'edit' | 'view' | 'help' | null;

export const TitleBar: React.FC<TitleBarProps> = ({
  sidebarOpen,
  onToggleSidebar,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onNewChat,
  onAddProject,
  onOpenSkills,
  onOpenSettings,
  onToggleRightPanel,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.piDesktop?.windowIsMaximized().then(setIsMaximized).catch(() => {});
    const off = window.piDesktop?.onWindowMaximizedChange(setIsMaximized);
    return () => off?.();
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, []);

  const runAndClose = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  return (
    <header className="titlebar drag-region">
      <div className="titlebar-left no-drag">
        <CodexTooltip
          label={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
          shortcut="Ctrl+Shift+S"
          placement="bottom"
        >
          <button
            className="titlebar-icon-btn"
            onClick={onToggleSidebar}
          >
            <PanelToggleIcon side="left" open={sidebarOpen} size={16} />
          </button>
        </CodexTooltip>

        <CodexTooltip label="后退" placement="bottom" disabled={!canGoBack}>
          <button
            className="titlebar-icon-btn"
            onClick={onGoBack}
            disabled={!canGoBack}
          >
            <ChevronLeft size={15} strokeWidth={1.8} />
          </button>
        </CodexTooltip>
        <CodexTooltip label="前进" placement="bottom" disabled={!canGoForward}>
          <button
            className="titlebar-icon-btn"
            onClick={onGoForward}
            disabled={!canGoForward}
          >
            <ChevronRight size={15} strokeWidth={1.8} />
          </button>
        </CodexTooltip>

        <div className="titlebar-menu-group" ref={menuRef}>
          <button
            className={`titlebar-menu-btn ${openMenu === 'file' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
          >
            文件
          </button>
          <button
            className={`titlebar-menu-btn ${openMenu === 'edit' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
          >
            编辑
          </button>
          <button
            className={`titlebar-menu-btn ${openMenu === 'view' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'view' ? null : 'view')}
          >
            视图
          </button>
          <button
            className={`titlebar-menu-btn ${openMenu === 'help' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'help' ? null : 'help')}
          >
            帮助
          </button>

          {openMenu === 'file' && (
            <div className="titlebar-menu-dropdown">
              <button className="menu-item" onClick={() => runAndClose(onNewChat)}>
                <span>新建聊天</span>
                <span className="menu-item-shortcut">Ctrl+N</span>
              </button>
              <button className="menu-item" onClick={() => runAndClose(onAddProject)}>
                <span>添加本地项目文件夹…</span>
                <span className="menu-item-shortcut">Ctrl+O</span>
              </button>
              <div className="menu-divider" />
              <button className="menu-item" onClick={() => runAndClose(onOpenSkills)}>
                <span>插件与技能</span>
              </button>
              <button className="menu-item" onClick={() => runAndClose(onOpenSettings)}>
                <span>设置</span>
                <span className="menu-item-shortcut">Ctrl+,</span>
              </button>
              <div className="menu-divider" />
              <button
                className="menu-item"
                onClick={() => runAndClose(() => window.piDesktop?.windowClose())}
              >
                <span>退出</span>
              </button>
            </div>
          )}

          {openMenu === 'edit' && (
            <div className="titlebar-menu-dropdown" style={{ left: 42 }}>
              <button
                className="menu-item"
                onClick={() => runAndClose(() => document.execCommand('copy'))}
              >
                <span>复制</span>
                <span className="menu-item-shortcut">Ctrl+C</span>
              </button>
              <button
                className="menu-item"
                onClick={() => runAndClose(() => document.execCommand('paste'))}
              >
                <span>粘贴</span>
                <span className="menu-item-shortcut">Ctrl+V</span>
              </button>
              <button
                className="menu-item"
                onClick={() => runAndClose(() => document.execCommand('selectAll'))}
              >
                <span>全选</span>
                <span className="menu-item-shortcut">Ctrl+A</span>
              </button>
            </div>
          )}

          {openMenu === 'view' && (
            <div className="titlebar-menu-dropdown" style={{ left: 84 }}>
              <button className="menu-item" onClick={() => runAndClose(onToggleSidebar)}>
                <span>显示/隐藏侧边栏</span>
                <span className="menu-item-shortcut">Ctrl+Shift+S</span>
              </button>
              <button className="menu-item" onClick={() => runAndClose(onToggleRightPanel)}>
                <span>显示/隐藏右侧工作区面板</span>
                <span className="menu-item-shortcut">Ctrl+Shift+E</span>
              </button>
            </div>
          )}

          {openMenu === 'help' && (
            <div className="titlebar-menu-dropdown" style={{ left: 126 }}>
              <button className="menu-item" onClick={() => runAndClose(() => void window.piDesktop?.checkForUpdates().catch(console.error))}>
                <span>检查更新</span>
              </button>
              <div className="menu-divider" />
              <button className="menu-item" onClick={() => runAndClose(onOpenSettings)}>
                <span>CLI 运行时状态与配置</span>
              </button>
              <button className="menu-item" onClick={() => runAndClose(onOpenSkills)}>
                <span>打开插件与技能管理</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="win-controls no-drag">
        <button
          className="win-btn"
          onClick={() => window.piDesktop?.windowMinimize()}
          title="最小化"
        >
          <Minus size={14} strokeWidth={1.7} />
        </button>
        <button
          className="win-btn"
          onClick={() => window.piDesktop?.windowToggleMaximize()}
          title={isMaximized ? '还原' : '最大化'}
        >
          {isMaximized ? <Copy size={12} strokeWidth={1.7} /> : <Square size={12} strokeWidth={1.7} />}
        </button>
        <button
          className="win-btn close"
          onClick={() => window.piDesktop?.windowClose()}
          title="关闭"
        >
          <X size={14} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
};
