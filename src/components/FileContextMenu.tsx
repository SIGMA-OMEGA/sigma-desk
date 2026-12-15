import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { classifyFileKind, type FileVisualKind } from '../file-deliverables';

export interface FileContextMenuTarget {
  filePath: string;
  fileName?: string;
  line?: number;
}

export interface FileContextMenuApi {
  openFileMenu: (
    event: React.MouseEvent,
    target: FileContextMenuTarget,
    options?: { anchorEl?: HTMLElement | null; alignRight?: boolean }
  ) => void;
  showPathTooltip: (anchorEl: HTMLElement, filePath: string) => void;
  hidePathTooltip: (anchorEl?: HTMLElement) => void;
  openLocalFile: (filePath: string, line?: number) => void;
}

const FileMenuContext = createContext<FileContextMenuApi | null>(null);

export function useFileContextMenu(): FileContextMenuApi | null {
  return useContext(FileMenuContext);
}

/** Authentic color-coded file-type glyph used in DeliverableFileCard & context menus */
export const FileTypeGlyph: React.FC<{ kind: FileVisualKind; size?: number }> = ({ kind, size = 22 }) => {
  switch (kind) {
    case 'excel':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3.5" stroke="#16a34a" strokeWidth="1.9" fill="rgba(22, 163, 74, 0.08)" />
          <path d="M9.5 3.5V20.5" stroke="#16a34a" strokeWidth="1.7" />
          <path d="M3.5 9.5H20.5" stroke="#16a34a" strokeWidth="1.7" />
          <path d="M3.5 15H20.5" stroke="#16a34a" strokeWidth="1.7" />
          <rect x="2.2" y="8.2" width="8.6" height="8.6" rx="2" fill="#16a34a" />
          <path d="M4.8 10.6L8.2 14.4M8.2 10.6L4.8 14.4" stroke="#ffffff" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      );
    case 'powerpoint':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12.5" cy="12" r="8.8" stroke="#e1412b" strokeWidth="1.9" fill="rgba(225, 65, 43, 0.08)" />
          <path d="M12.5 3.2V12H21.3" stroke="#e1412b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="2.2" y="8.2" width="8.6" height="8.6" rx="2" fill="#e1412b" />
          <path d="M5.1 14.6V10.4H6.9C7.8 10.4 8.3 10.9 8.3 11.7C8.3 12.5 7.8 13 6.9 13H5.1" stroke="#ffffff" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'word':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M14 2.8H6.8C5.8 2.8 5 3.6 5 4.6V19.4C5 20.4 5.8 21.2 6.8 21.2H17.2C18.2 21.2 19 20.4 19 19.4V7.8L14 2.8Z" stroke="#2563eb" strokeWidth="1.8" fill="rgba(37, 99, 235, 0.08)" strokeLinejoin="round" />
          <path d="M14 2.8V7.8H19" stroke="#2563eb" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M8.5 12.2H15.5M8.5 15.6H15.5M8.5 18.4H12.5" stroke="#2563eb" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      );
    case 'pdf':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M14 2.8H6.8C5.8 2.8 5 3.6 5 4.6V19.4C5 20.4 5.8 21.2 6.8 21.2H17.2C18.2 21.2 19 20.4 19 19.4V7.8L14 2.8Z" stroke="#dc2626" strokeWidth="1.8" fill="rgba(220, 38, 38, 0.08)" strokeLinejoin="round" />
          <path d="M14 2.8V7.8H19" stroke="#dc2626" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="6.8" y="12.2" width="10.4" height="5.4" rx="1.6" fill="#dc2626" />
          <text x="12" y="16.2" textAnchor="middle" fill="#ffffff" fontSize="5.4" fontWeight="700" fontFamily="system-ui, sans-serif">PDF</text>
        </svg>
      );
    case 'archive':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3.5 7.2C3.5 5.9 4.5 4.8 5.8 4.8H9.8L11.8 7H18.2C19.5 7 20.5 8.1 20.5 9.4V17.4C20.5 18.7 19.5 19.8 18.2 19.8H5.8C4.5 19.8 3.5 18.7 3.5 17.4V7.2Z" stroke="#0284c7" strokeWidth="1.85" fill="rgba(2, 132, 199, 0.1)" strokeLinejoin="round" />
          <path d="M12 10.5V16.5M10.5 12H13.5M10.5 14.5H13.5" stroke="#0284c7" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'image':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.2" y="3.8" width="17.6" height="16.4" rx="3" stroke="#0284c7" strokeWidth="1.85" fill="rgba(2, 132, 199, 0.08)" />
          <circle cx="8.8" cy="9" r="1.6" fill="#0284c7" />
          <path d="M4.2 18L9.6 12.8L13.5 16.5L16.2 13.8L19.8 17.4" stroke="#0284c7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M14 2.8H6.8C5.8 2.8 5 3.6 5 4.6V19.4C5 20.4 5.8 21.2 6.8 21.2H17.2C18.2 21.2 19 20.4 19 19.4V7.8L14 2.8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M14 2.8V7.8H19" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
  }
};

/** Small default-app & Windows Explorer glyphs matching Codex menu screenshots 3 & 4 */
const DefaultAppMiniIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="file-menu-app-icon">
    <rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="#eab308" fillOpacity="0.22" stroke="#ca8a04" strokeWidth="1.6" />
    <path d="M3 9H21" stroke="#ca8a04" strokeWidth="1.5" />
    <rect x="6" y="11.5" width="5" height="4.5" rx="1" fill="#2563eb" />
    <rect x="13" y="11.5" width="5" height="2" rx="0.8" fill="#64748b" />
    <rect x="13" y="14.5" width="3.5" height="1.6" rx="0.8" fill="#94a3b8" />
  </svg>
);

const ExplorerMiniIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="file-menu-app-icon">
    <path d="M3 6.8C3 5.7 3.9 4.8 5 4.8H9.4L11.2 6.8H19C20.1 6.8 21 7.7 21 8.8V17.6C21 18.7 20.1 19.6 19 19.6H5C3.9 19.6 3 18.7 3 17.6V6.8Z" fill="#f5b942" />
    <path d="M3 10H21V17.6C21 18.7 20.1 19.6 19 19.6H5C3.9 19.6 3 18.7 3 17.6V10Z" fill="#fcd34d" />
    <rect x="8" y="17" width="8" height="2.6" rx="1" fill="#2563eb" />
  </svg>
);

const VsCodeMiniIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="file-menu-app-icon">
    <path d="M17.5 3.5L21 5.2V18.8L17.5 20.5L9.5 13.8L5.2 17.2L3 15.8V8.2L5.2 6.8L9.5 10.2L17.5 3.5Z" fill="#007acc" />
  </svg>
);

interface FileMenuState {
  x: number;
  y: number;
  alignRight?: boolean;
  target: FileContextMenuTarget;
}

interface PathTooltipState {
  filePath: string;
  anchorEl: HTMLElement;
  left: number;
  top: number;
}

interface FileContextMenuProps {
  children: React.ReactNode;
  onOpenFileInPanel?: (filePath: string, line?: number) => Promise<boolean>;
  onNotify: (message: string) => void;
}

export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  children,
  onOpenFileInPanel,
  onNotify,
}) => {
  const [menu, setMenu] = useState<FileMenuState | null>(null);
  const [openWithOpen, setOpenWithOpen] = useState(false);
  const [submenuSide, setSubmenuSide] = useState<'right' | 'left'>('right');
  const [tooltip, setTooltip] = useState<PathTooltipState | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipTimerRef = useRef<number | undefined>(undefined);
  const tooltipAnchorRef = useRef<HTMLElement | null>(null);
  const submenuCloseTimerRef = useRef<number | undefined>(undefined);

  const clearTooltipTimer = useCallback(() => {
    if (tooltipTimerRef.current !== undefined) {
      window.clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = undefined;
    }
  }, []);

  const hidePathTooltip = useCallback(
    (anchorEl?: HTMLElement) => {
      if (anchorEl && tooltipAnchorRef.current && tooltipAnchorRef.current !== anchorEl) return;
      clearTooltipTimer();
      tooltipAnchorRef.current = null;
      setTooltip(null);
    },
    [clearTooltipTimer]
  );

  const showPathTooltip = useCallback(
    (anchorEl: HTMLElement, filePath: string) => {
      if (!filePath || !anchorEl.isConnected) return;
      clearTooltipTimer();
      tooltipAnchorRef.current = anchorEl;
      tooltipTimerRef.current = window.setTimeout(() => {
        if (!anchorEl.isConnected || tooltipAnchorRef.current !== anchorEl) return;
        const rect = anchorEl.getBoundingClientRect();
        const gap = anchorEl.classList.contains('md-file-link') ? 2 : 6;
        setTooltip({
          filePath,
          anchorEl,
          left: rect.left + rect.width / 2,
          top: rect.top - gap,
        });
      }, 140);
    },
    [clearTooltipTimer]
  );

  const openLocalFile = useCallback(
    (filePath: string, line?: number) => {
      const meta = classifyFileKind(filePath);
      if (meta.previewableInPanel && onOpenFileInPanel && meta.kind !== 'image') {
        void onOpenFileInPanel(filePath, line).then((opened) => {
          if (!opened) onNotify('无法预览源文件，请确认它在本机的当前项目中');
        }).catch(() => onNotify('无法预览源文件，请确认它在本机的当前项目中'));
        return;
      }
      void window.piDesktop?.openInExplorer(filePath).then((ok) => {
        if (ok === false) onNotify('找不到该文件，可能已被移动或删除');
      });
    },
    [onNotify, onOpenFileInPanel]
  );

  const openFileMenu = useCallback<FileContextMenuApi['openFileMenu']>(
    (event, target, options) => {
      event.preventDefault();
      event.stopPropagation();
      hidePathTooltip();
      setOpenWithOpen(false);
      if (options?.anchorEl) {
        const rect = options.anchorEl.getBoundingClientRect();
        setMenu({
          x: options.alignRight ? rect.right : rect.left,
          y: rect.bottom + 6,
          alignRight: options.alignRight,
          target,
        });
        return;
      }
      const fromKeyboard = !event.clientX && !event.clientY;
      const anchor = event.currentTarget as HTMLElement;
      const rect = anchor.getBoundingClientRect();
      setMenu({
        x: fromKeyboard ? rect.left : event.clientX,
        y: fromKeyboard ? rect.bottom + 4 : event.clientY,
        target,
      });
    },
    [hidePathTooltip]
  );

  // Position main context menu inside viewport
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const popup = menuRef.current;
    const margin = 10;
    const w = popup.offsetWidth;
    const h = popup.offsetHeight;
    let left = menu.alignRight ? menu.x - w : menu.x;
    let top = menu.y;
    if (left + w > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - w - margin);
    }
    if (left < margin) left = margin;
    if (top + h > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - h - margin);
    }
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
    setSubmenuSide(left + w + 190 > window.innerWidth - margin ? 'left' : 'right');
  }, [menu]);

  // Clamp path tooltip inside viewport (flip below if near top)
  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return;
    const el = tooltipRef.current;
    const anchorRect = tooltip.anchorEl.getBoundingClientRect();
    const gap = tooltip.anchorEl.classList.contains('md-file-link') ? 2 : 6;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const margin = 10;
    let left = anchorRect.left + anchorRect.width / 2 - w / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
    let top = anchorRect.top - h - gap;
    if (top < margin) {
      top = Math.min(window.innerHeight - h - margin, anchorRect.bottom + gap);
    }
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [tooltip]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = () => {
      setMenu(null);
      setOpenWithOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node;
      if (menuRef.current?.contains(node) || submenuRef.current?.contains(node)) return;
      dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [menu]);

  useEffect(() => {
    if (!tooltip) return;
    const dismiss = () => hidePathTooltip();
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [tooltip, hidePathTooltip]);

  useEffect(
    () => () => {
      clearTooltipTimer();
      if (submenuCloseTimerRef.current !== undefined) {
        window.clearTimeout(submenuCloseTimerRef.current);
      }
    },
    [clearTooltipTimer]
  );

  const closeMenu = () => {
    setMenu(null);
    setOpenWithOpen(false);
  };

  const runOpenDefault = async (filePath: string) => {
    closeMenu();
    const ok = await window.piDesktop?.openInExplorer(filePath);
    if (ok === false) onNotify('找不到该文件，可能已被移动或删除');
  };

  const runOpenFile = ({ filePath, line }: FileContextMenuTarget) => {
    closeMenu();
    openLocalFile(filePath, line);
  };

  const runShowInExplorer = async (filePath: string) => {
    closeMenu();
    const ok = await window.piDesktop?.showInFolder(filePath);
    if (ok === false) onNotify('找不到该文件，无法在资源管理器中定位');
  };

  const runOpenInVsCode = async (filePath: string) => {
    closeMenu();
    const ok = await window.piDesktop?.openInVsCode(filePath);
    if (ok === false) onNotify('未能启动 VS Code，请确认已安装 code 命令');
  };

  const runOpenWithDialog = async (filePath: string) => {
    closeMenu();
    const ok = await window.piDesktop?.openWithDialog(filePath);
    if (ok === false) onNotify('无法打开系统选择应用对话框');
  };

  const runSaveAs = async (filePath: string) => {
    closeMenu();
    const res = await window.piDesktop?.saveFileAs(filePath);
    if (res?.cancelled) return;
    if (res?.ok && res.savedPath) {
      onNotify(`已另存为 ${res.savedPath}`);
    } else {
      onNotify(res?.error || '另存为失败');
    }
  };

  const runCopyPath = async (filePath: string) => {
    closeMenu();
    try {
      await navigator.clipboard.writeText(filePath);
      onNotify('已复制文件路径');
    } catch {
      onNotify('复制文件路径失败');
    }
  };

  const runCopyFileContent = async (filePath: string) => {
    closeMenu();
    const res = await window.piDesktop?.copyFileContent(filePath);
    if (res?.ok) {
      if (res.kind === 'image') onNotify('已复制图像到剪贴板');
      else if (res.kind === 'file') onNotify('已复制文件到剪贴板（可直接粘贴）');
      else if (res.kind === 'text') onNotify('已复制文件内容');
      else onNotify('已复制文件路径');
    } else {
      onNotify(res?.error || '复制文件内容失败');
    }
  };

  const scheduleSubmenuClose = () => {
    if (submenuCloseTimerRef.current !== undefined) {
      window.clearTimeout(submenuCloseTimerRef.current);
    }
    submenuCloseTimerRef.current = window.setTimeout(() => {
      setOpenWithOpen(false);
    }, 160);
  };

  const cancelSubmenuClose = () => {
    if (submenuCloseTimerRef.current !== undefined) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = undefined;
    }
  };

  const api = React.useMemo<FileContextMenuApi>(
    () => ({
      openFileMenu,
      showPathTooltip,
      hidePathTooltip,
      openLocalFile,
    }),
    [openFileMenu, showPathTooltip, hidePathTooltip, openLocalFile]
  );

  return (
    <FileMenuContext.Provider value={api}>
      {children}

      {tooltip &&
        !menu &&
        createPortal(
          <div ref={tooltipRef} className="file-path-tooltip" role="tooltip">
            {tooltip.filePath}
          </div>,
          document.body
        )}

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="file-context-menu"
            role="menu"
            aria-label="文件操作菜单"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => runOpenFile(menu.target)}
            >
              <span className="file-context-menu-icon-slot" />
              <span className="file-context-menu-label">打开文件</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => void runOpenDefault(menu.target.filePath)}
            >
              <span className="file-context-menu-icon-slot">
                <DefaultAppMiniIcon />
              </span>
              <span className="file-context-menu-label">在默认应用中打开</span>
            </button>

            <div
              className="file-context-submenu-wrap"
              onMouseEnter={() => {
                cancelSubmenuClose();
                setOpenWithOpen(true);
              }}
              onMouseLeave={scheduleSubmenuClose}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openWithOpen}
                className={`file-context-menu-item${openWithOpen ? ' is-open' : ''}`}
                onClick={() => setOpenWithOpen((v) => !v)}
              >
                <span className="file-context-menu-icon-slot" />
                <span className="file-context-menu-label">打开方式</span>
                <ChevronRight size={14} className="file-context-menu-chevron" />
              </button>

              {openWithOpen && (
                <div
                  ref={submenuRef}
                  className={`file-context-submenu side-${submenuSide}`}
                  role="menu"
                  aria-label="打开方式"
                  onMouseEnter={cancelSubmenuClose}
                  onMouseLeave={scheduleSubmenuClose}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="file-context-menu-item"
                    onClick={() => void runOpenDefault(menu.target.filePath)}
                  >
                    <span className="file-context-menu-icon-slot">
                      <DefaultAppMiniIcon />
                    </span>
                    <span className="file-context-menu-label">默认应用</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="file-context-menu-item"
                    onClick={() => void runShowInExplorer(menu.target.filePath)}
                  >
                    <span className="file-context-menu-icon-slot">
                      <ExplorerMiniIcon />
                    </span>
                    <span className="file-context-menu-label">文件资源管理器</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="file-context-menu-item"
                    onClick={() => void runOpenInVsCode(menu.target.filePath)}
                  >
                    <span className="file-context-menu-icon-slot">
                      <VsCodeMiniIcon />
                    </span>
                    <span className="file-context-menu-label">VS Code</span>
                  </button>
                  <div className="file-context-menu-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="file-context-menu-item"
                    onClick={() => void runOpenWithDialog(menu.target.filePath)}
                  >
                    <span className="file-context-menu-icon-slot" />
                    <span className="file-context-menu-label">选择其他应用…</span>
                  </button>
                </div>
              )}
            </div>

            <div className="file-context-menu-divider" />

            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => void runSaveAs(menu.target.filePath)}
            >
              <span className="file-context-menu-icon-slot" />
              <span className="file-context-menu-label">另存为...</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => void runCopyPath(menu.target.filePath)}
            >
              <span className="file-context-menu-icon-slot" />
              <span className="file-context-menu-label">复制路径</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => void runCopyFileContent(menu.target.filePath)}
            >
              <span className="file-context-menu-icon-slot" />
              <span className="file-context-menu-label">复制文件内容</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="file-context-menu-item"
              onMouseEnter={() => setOpenWithOpen(false)}
              onClick={() => void runShowInExplorer(menu.target.filePath)}
            >
              <span className="file-context-menu-icon-slot" />
              <span className="file-context-menu-label">在资源管理器中打开</span>
            </button>
          </div>,
          document.body
        )}
    </FileMenuContext.Provider>
  );
};
