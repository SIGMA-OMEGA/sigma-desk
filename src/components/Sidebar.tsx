import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Filter,
  Search,
  SquarePen,
  Folder,
  FolderPlus,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Check,
  GitFork,
  GitBranch,
  ArrowUpRight,
  Archive,
} from 'lucide-react';
import type { ActiveNavSection, ProjectItem, ThreadItem } from '../types/pi';
import { SidebarThreadTitle } from './SidebarThreadTitle';

interface SidebarProps {
  open: boolean;
  width: number;
  isResizing: boolean;
  projects: ProjectItem[];
  threads: ThreadItem[];
  activeThreadId: string | null;
  isDraftNewChat?: boolean;
  draftProjectId?: string | null;
  activeSection: ActiveNavSection;
  streamingThreadIds: Set<string>;
  enabledPluginCount: number;
  renameRequest?: { threadId: string; nonce: number } | null;
  onSelectThread: (threadId: string) => void;
  onNewChat: () => void;
  onCreateThread: (projectId?: string) => void;
  onAddProject: () => void;
  onDropFolders: (folderPaths: string[]) => Promise<void>;
  onTogglePinProject: (projectId: string, pinned: boolean) => void;
  pendingGitProjects: ReadonlySet<string>;
  onToggleProjectGit: (projectId: string, enabled: boolean) => void;
  onCreateProjectSubfolder: (projectId: string) => void;
  onChangeProjectFolder: (projectId: string) => void;
  onRemoveProject: (projectId: string) => void;
  onTogglePinThread: (threadId: string, pinned: boolean) => void;
  onRenameThread: (threadId: string, title: string) => void;
  onForkThread: (threadId: string) => void;
  onRemoveThread: (threadId: string) => void;
  onOpenSkills: () => void;
  onOpenSettings: () => void;
  onNotify: (msg: string) => void;
}

type ContextMenuState =
  | { kind: 'thread'; thread: ThreadItem; project: ProjectItem; x: number; y: number }
  | { kind: 'project'; project: ProjectItem; x: number; y: number };

const ExplorerAppIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M3 6.5C3 5.4 3.9 4.5 5 4.5H9.6L11.4 6.5H19C20.1 6.5 21 7.4 21 8.5V17.5C21 18.6 20.1 19.5 19 19.5H5C3.9 19.5 3 18.6 3 17.5V6.5Z"
      fill="#F5B942"
    />
    <path
      d="M3 9.5H21V17.5C21 18.6 20.1 19.5 19 19.5H5C3.9 19.5 3 18.6 3 17.5V9.5Z"
      fill="#FCD34D"
    />
    <rect x="8" y="13.5" width="8" height="3" rx="1.2" fill="#2563EB" />
  </svg>
);

const VsCodeAppIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M17.5 2.5L21.5 4.4V19.6L17.5 21.5L10.3 14.9L5.4 18.6L3.2 17.5V6.5L5.4 5.4L10.3 9.1L17.5 2.5Z"
      fill="#007ACC"
    />
    <path d="M17.5 6.8L12.7 12L17.5 17.2V6.8Z" fill="#FFFFFF" />
    <path d="M5.4 8.6L8.4 12L5.4 15.4V8.6Z" fill="#FFFFFF" />
  </svg>
);

const GitBashAppIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect
      x="12"
      y="2"
      width="14.14"
      height="14.14"
      rx="2.6"
      transform="rotate(45 12 2)"
      fill="#F05033"
    />
    <circle cx="10.2" cy="9.2" r="1.4" fill="#FFFFFF" />
    <circle cx="14.6" cy="13.2" r="1.4" fill="#FFFFFF" />
    <circle cx="10.2" cy="15.2" r="1.4" fill="#FFFFFF" />
    <path
      d="M10.2 10.6V13.8M11.3 10.1L13.6 12.2"
      stroke="#FFFFFF"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  width,
  isResizing,
  projects,
  threads,
  activeThreadId,
  isDraftNewChat = false,
  draftProjectId = null,
  activeSection,
  streamingThreadIds,
  enabledPluginCount,
  renameRequest = null,
  onSelectThread,
  onNewChat,
  onCreateThread,
  onAddProject,
  onDropFolders,
  onTogglePinProject,
  pendingGitProjects,
  onToggleProjectGit,
  onCreateProjectSubfolder,
  onChangeProjectFolder,
  onRemoveProject,
  onTogglePinThread,
  onRenameThread,
  onForkThread,
  onRemoveThread,
  onOpenSkills,
  onNotify,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyActiveFilter, setOnlyActiveFilter] = useState(false);
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState(false);
  const [projectSort, setProjectSort] = useState<'recent' | 'name'>('recent');
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [isDraggingFolder, setIsDraggingFolder] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedLimits, setExpandedLimits] = useState<Record<string, boolean>>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [openInSubmenuOpen, setOpenInSubmenuOpen] = useState(false);
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
        setOpenInSubmenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setOpenInSubmenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!renameRequest) return;
    const target = threads.find((t) => t.id === renameRequest.threadId);
    if (!target) return;
    setCollapsedProjects((prev) => ({ ...prev, [target.projectId]: false }));
    setExpandedLimits((prev) => ({ ...prev, [target.projectId]: true }));
    setRenamingThreadId(target.id);
    setRenameDraft(target.title);
  }, [renameRequest, threads]);

  useEffect(() => {
    if (renamingThreadId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingThreadId]);

  const startRenameThread = (thread: ThreadItem) => {
    setContextMenu(null);
    setOpenInSubmenuOpen(false);
    setRenamingThreadId(thread.id);
    setRenameDraft(thread.title);
  };

  const commitRenameThread = (thread: ThreadItem) => {
    const trimmed = renameDraft.trim();
    setRenamingThreadId(null);
    if (trimmed && trimmed !== thread.title) {
      onRenameThread(thread.id, trimmed);
    }
  };

  const closeContextMenu = () => {
    setContextMenu(null);
    setOpenInSubmenuOpen(false);
  };

  const handleOpenInApp = async (appKind: 'explorer' | 'vscode' | 'git-bash', targetPath: string) => {
    closeContextMenu();
    if (!targetPath) return;
    if (appKind === 'explorer') {
      await window.piDesktop?.openInExplorer(targetPath);
    } else if (appKind === 'vscode') {
      const ok = await window.piDesktop?.openInVsCode(targetPath);
      if (ok === false) onNotify('未检测到 VS Code（code 命令不可用）');
    } else if (appKind === 'git-bash') {
      const ok = await window.piDesktop?.openInGitBash(targetPath);
      if (ok === false) onNotify('未检测到 Git Bash，请确认已安装 Git for Windows');
    }
  };

  const filteredThreadsByProject = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, ThreadItem[]>();
    for (const p of projects) map.set(p.id, []);
    for (const t of threads) {
      if (onlyActiveFilter && !streamingThreadIds.has(t.id) && t.id !== activeThreadId) continue;
      if (q && !t.title.toLowerCase().includes(q)) {
        const proj = projects.find((p) => p.id === t.projectId);
        if (!proj || !proj.name.toLowerCase().includes(q)) continue;
      }
      const list = map.get(t.projectId);
      if (list) list.push(t);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return b.updatedAt - a.updatedAt;
      });
    }
    return map;
  }, [projects, threads, searchQuery, onlyActiveFilter, streamingThreadIds, activeThreadId]);

  const sortedProjects = useMemo(() => {
    const copy = [...projects];
    if (projectSort === 'name') {
      copy.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    } else {
      copy.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return copy;
  }, [projects, projectSort]);

  const pinnedProjects = useMemo(
    () => sortedProjects.filter((p) => p.pinned),
    [sortedProjects]
  );
  const unpinnedProjects = useMemo(
    () => sortedProjects.filter((p) => !p.pinned),
    [sortedProjects]
  );

  const handleProjectAreaDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer?.types?.includes('Files')) {
      setIsDraggingFolder(true);
    }
  };

  const handleProjectAreaDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };

  const handleProjectAreaDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFolder(false);
    }
  };

  const handleProjectAreaDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingFolder(false);

    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;

    const rawPaths = files
      .map((f) => window.piDesktop?.getPathForFile(f) || '')
      .filter(Boolean);
    if (rawPaths.length === 0) return;

    const res = await window.piDesktop?.resolveDroppedFolders(rawPaths);
    if (!res || res.folders.length === 0) {
      onNotify('请拖入文件夹添加到项目列表（暂不支持单独拖入文件）');
      return;
    }
    await onDropFolders(res.folders);
  };

  const toggleProjectCollapse = (id: string) => {
    setCollapsedProjects((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderProjectGroup = (project: ProjectItem) => {
    const projThreads = filteredThreadsByProject.get(project.id) ?? [];
    const isCollapsed = Boolean(collapsedProjects[project.id]);
    const isSelectedProject =
      activeSection === 'chat' && isDraftNewChat && draftProjectId === project.id;
    const showAll = Boolean(expandedLimits[project.id]) || Boolean(searchQuery.trim());
    const visibleThreads = showAll ? projThreads : projThreads.slice(0, 5);
    const hiddenCount = projThreads.length - visibleThreads.length;

    return (
      <div className="project-group" key={project.id}>
        <div
          className={`project-row ${isSelectedProject ? 'active' : ''}`}
          onClick={() => {
            if (projThreads.length === 0) {
              setCollapsedProjects((prev) => ({ ...prev, [project.id]: false }));
              onCreateThread(project.id);
            } else {
              toggleProjectCollapse(project.id);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpenInSubmenuOpen(false);
            setContextMenu({
              kind: 'project',
              project,
              x: e.clientX,
              y: e.clientY,
            });
          }}
          title={project.path}
        >
          <div className="project-row-left">
            {isCollapsed && projThreads.length > 0 ? (
              <ChevronRight size={13} className="text-muted" style={{ flexShrink: 0, color: '#8b92a1' }} />
            ) : (
              <Folder size={14} strokeWidth={1.8} style={{ flexShrink: 0, color: '#5c6370' }} />
            )}
            <span className="project-name">{project.name}</span>
          </div>

          <div className="project-row-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-btn-sm"
              style={{ width: 22, height: 22 }}
              onClick={() => onCreateThread(project.id)}
              title="在此项目中新建对话"
            >
              <Plus size={13} />
            </button>
            <button
              className="icon-btn-sm"
              style={{ width: 22, height: 22 }}
              onClick={() => onTogglePinProject(project.id, !project.pinned)}
              title={project.pinned ? '取消置顶' : '置顶项目'}
            >
              {project.pinned ? <PinOff size={12} /> : <Pin size={12} />}
            </button>
            <button
              className="icon-btn-sm"
              style={{ width: 22, height: 22 }}
              onClick={() => onRemoveProject(project.id)}
              title="从列表中移除项目"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {!isCollapsed && projThreads.length === 0 && isSelectedProject && (
          <div className="sidebar-empty-thread-hint">暂无聊天</div>
        )}

        {!isCollapsed && projThreads.length > 0 && (
          <div className="thread-list">
            {visibleThreads.map((t) => {
              const isActive = activeSection === 'chat' && !isDraftNewChat && activeThreadId === t.id;
              const isRunning = streamingThreadIds.has(t.id);
              const isRenaming = renamingThreadId === t.id;
              const isContextTarget =
                contextMenu?.kind === 'thread' && contextMenu.thread.id === t.id;
              return (
                <div
                  key={t.id}
                  className={`thread-row ${isActive ? 'active' : ''} ${isContextTarget ? 'context-open' : ''}`}
                  onClick={() => {
                    if (!isRenaming) onSelectThread(t.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenInSubmenuOpen(false);
                    setContextMenu({
                      kind: 'thread',
                      thread: t,
                      project,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                >
                  {isRunning && <span className="thread-status-dot" />}
                  {t.pinned && !isRenaming && (
                    <Pin size={11} strokeWidth={1.9} className="thread-pinned-icon" />
                  )}
                  {isRenaming ? (
                    <input
                      ref={renameInputRef}
                      className="thread-rename-input"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={() => commitRenameThread(t)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitRenameThread(t);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setRenamingThreadId(null);
                        }
                      }}
                    />
                  ) : (
                    <>
                      <SidebarThreadTitle
                        thread={t}
                        projectName={project.name}
                        disabled={!open || isResizing || Boolean(contextMenu)}
                      />
                      {t.engine && t.engine !== 'pi' && (
                        <span className={`thread-engine-tag engine-${t.engine}`}>
                          {t.engine === 'agy'
                            ? 'AGY'
                            : t.engine === 'codex'
                              ? 'Codex'
                              : t.engine.slice(0, 8)}
                        </span>
                      )}
                      <button
                        className="thread-row-delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveThread(t.id);
                        }}
                        title="归档会话"
                      >
                        <Archive size={12} />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {hiddenCount > 0 && (
              <button
                className="expand-more-btn"
                onClick={() =>
                  setExpandedLimits((prev) => ({ ...prev, [project.id]: true }))
                }
              >
                展开显示（还有 {hiddenCount} 条）
              </button>
            )}
            {showAll && projThreads.length > 5 && !searchQuery.trim() && (
              <button
                className="expand-more-btn"
                onClick={() =>
                  setExpandedLimits((prev) => ({ ...prev, [project.id]: false }))
                }
              >
                收起列表
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`sidebar ${open ? '' : 'collapsed'} ${isResizing ? 'resizing' : ''}`}
      style={open ? { width } : undefined}
    >
      <div className="sidebar-brand-row">
        <div className="sidebar-brand-title" aria-label="Sigma Desk">
          <span className="brand-sigma-mark" aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
              <rect
                x="1.75"
                y="1.75"
                width="20.5"
                height="20.5"
                rx="6.2"
                stroke="#cbd5e1"
                strokeWidth="1.25"
              />
              <path
                d="M16.6 8.2V6.8H7.8L13.2 12L7.8 17.2H16.6V15.8"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="brand-wordmark" aria-hidden="true">
            <span className="brand-wordmark-primary">Sigma</span>
            <span className="brand-wordmark-secondary">Desk</span>
          </span>
        </div>
        <div className="sidebar-header-actions">
          <button
            className={`icon-btn-sm ${onlyActiveFilter ? 'active' : ''}`}
            onClick={() => setOnlyActiveFilter((v) => !v)}
            title="仅显示活跃/运行中的对话"
          >
            <Filter size={14} strokeWidth={1.8} />
          </button>
          <button
            className={`icon-btn-sm ${searchOpen ? 'active' : ''}`}
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            title="搜索项目与对话"
          >
            <Search size={14} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {searchOpen && (
        <div className="sidebar-search-box">
          <Search size={13} color="#8b92a1" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索对话或项目…"
          />
          {searchQuery && (
            <button
              className="icon-btn-sm"
              style={{ width: 18, height: 18 }}
              onClick={() => setSearchQuery('')}
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}

      <div className="sidebar-quick-actions">
        <button
          className={`sidebar-action-item ${activeSection === 'chat' && isDraftNewChat ? 'active' : ''}`}
          onClick={onNewChat}
        >
          <SquarePen size={15} strokeWidth={1.8} color="#4b5563" />
          <span>新聊天</span>
        </button>
      </div>

      <div
        className={`sidebar-scroll sidebar-project-droparea ${isDraggingFolder ? 'drag-over' : ''}`}
        onScroll={() => {
          if (contextMenu) closeContextMenu();
        }}
        onDragEnter={handleProjectAreaDragEnter}
        onDragOver={handleProjectAreaDragOver}
        onDragLeave={handleProjectAreaDragLeave}
        onDrop={handleProjectAreaDrop}
      >
        {isDraggingFolder && (
          <div className="sidebar-drop-banner">
            <FolderPlus size={15} color="#2563eb" />
            <span>松开鼠标，将文件夹添加到项目列表</span>
          </div>
        )}

        {pinnedProjects.length > 0 && (
          <>
            <div className="sidebar-section-label">
              <span>置顶</span>
            </div>
            {pinnedProjects.map(renderProjectGroup)}
          </>
        )}

        <div className="sidebar-section-label codex-projects-head" ref={sortMenuRef}>
          <button
            type="button"
            className="sidebar-projects-toggle"
            onClick={() => setProjectsSectionCollapsed((v) => !v)}
          >
            <span>项目</span>
            {projectsSectionCollapsed ? (
              <ChevronRight size={13} strokeWidth={1.8} />
            ) : (
              <ChevronDown size={13} strokeWidth={1.8} />
            )}
          </button>

          <div className="sidebar-projects-actions">
            <button
              type="button"
              className={`icon-btn-sm ${sortMenuOpen ? 'active' : ''}`}
              style={{ width: 24, height: 24 }}
              onClick={() => setSortMenuOpen((v) => !v)}
              title="筛选与排序项目"
            >
              <SlidersHorizontal size={13} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="icon-btn-sm"
              style={{ width: 24, height: 24 }}
              onClick={onAddProject}
              title="创建项目"
            >
              <Plus size={14} strokeWidth={1.9} />
            </button>
          </div>

          {sortMenuOpen && (
            <div className="titlebar-menu-dropdown" style={{ right: 4, left: 'auto', top: 30, minWidth: 164 }}>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setProjectSort('recent');
                  setSortMenuOpen(false);
                }}
              >
                <span>按最近活跃排序</span>
                {projectSort === 'recent' && <Check size={13} color="#2563eb" />}
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setProjectSort('name');
                  setSortMenuOpen(false);
                }}
              >
                <span>按名称排序</span>
                {projectSort === 'name' && <Check size={13} color="#2563eb" />}
              </button>
              <div className="menu-divider" />
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setOnlyActiveFilter((v) => !v);
                  setSortMenuOpen(false);
                }}
              >
                <span>仅显示活跃对话</span>
                {onlyActiveFilter && <Check size={13} color="#2563eb" />}
              </button>
            </div>
          )}
        </div>

        {!projectsSectionCollapsed &&
          (projects.length === 0 ? (
            <div
              style={{
                padding: '16px 10px',
                color: '#8b92a1',
                fontSize: 12.5,
                lineHeight: 1.6,
              }}
            >
              还没有项目。点击右上角 <b>+</b> 创建项目，或直接将本地文件夹拖放到此处。
            </div>
          ) : (
            unpinnedProjects.map(renderProjectGroup)
          ))}
      </div>

      {contextMenu &&
        createPortal(
          (() => {
            const menuWidth = 236;
            const menuHeight = contextMenu.kind === 'thread' ? 236 : 256;
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
            const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
            const left = Math.min(Math.max(8, contextMenu.x), Math.max(8, vw - menuWidth - 8));
            const top = Math.min(Math.max(8, contextMenu.y), Math.max(8, vh - menuHeight - 8));
            const openSubmenuLeft = left + menuWidth + 196 > vw;
            const openSubmenuUp = top + menuHeight + 40 > vh;

            const renderOpenInSubmenu = (targetPath: string) => (
              <div
                className="sidebar-context-submenu-wrap"
                onMouseEnter={() => setOpenInSubmenuOpen(true)}
                onMouseLeave={() => setOpenInSubmenuOpen(false)}
              >
                <button
                  type="button"
                  className={`sidebar-context-item ${openInSubmenuOpen ? 'hovered' : ''}`}
                  onClick={() => setOpenInSubmenuOpen((v) => !v)}
                >
                  <span className="sidebar-context-item-left">
                    <ArrowUpRight size={15} strokeWidth={1.75} />
                    <span>在应用中打开</span>
                  </span>
                  <ChevronRight size={14} strokeWidth={1.75} className="sidebar-context-chevron" />
                </button>

                {openInSubmenuOpen && (
                  <div
                    className={`sidebar-context-submenu ${openSubmenuLeft ? 'flip-left' : ''} ${openSubmenuUp ? 'flip-up' : ''}`}
                  >
                    <button
                      type="button"
                      className="sidebar-context-item"
                      onClick={() => handleOpenInApp('explorer', targetPath)}
                    >
                      <span className="sidebar-context-item-left">
                        <ExplorerAppIcon />
                        <span>文件资源管理器</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sidebar-context-item"
                      onClick={() => handleOpenInApp('vscode', targetPath)}
                    >
                      <span className="sidebar-context-item-left">
                        <VsCodeAppIcon />
                        <span>VS Code</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sidebar-context-item"
                      onClick={() => handleOpenInApp('git-bash', targetPath)}
                    >
                      <span className="sidebar-context-item-left">
                        <GitBashAppIcon />
                        <span>Git Bash</span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );

            return (
              <div
                ref={contextMenuRef}
                className="sidebar-context-menu"
                style={{ left, top, width: menuWidth }}
                onContextMenu={(e) => e.preventDefault()}
              >
                {contextMenu.kind === 'thread' ? (
                  <>
                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const target = contextMenu.thread;
                        closeContextMenu();
                        onTogglePinThread(target.id, !target.pinned);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        {contextMenu.thread.pinned ? (
                          <PinOff size={15} strokeWidth={1.75} />
                        ) : (
                          <Pin size={15} strokeWidth={1.75} />
                        )}
                        <span>{contextMenu.thread.pinned ? '取消置顶' : '置顶会话'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => startRenameThread(contextMenu.thread)}
                    >
                      <span className="sidebar-context-item-left">
                        <SquarePen size={15} strokeWidth={1.75} />
                        <span>重命名</span>
                      </span>
                      <span className="sidebar-context-shortcut">Ctrl + Alt + G</span>
                    </button>

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.thread.id;
                        closeContextMenu();
                        onForkThread(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <GitFork size={15} strokeWidth={1.75} />
                        <span>分叉会话</span>
                      </span>
                      <span className="sidebar-context-shortcut">Ctrl + Alt + F</span>
                    </button>

                    <div className="sidebar-context-divider" />

                    {renderOpenInSubmenu(contextMenu.project.path)}

                    <div className="sidebar-context-divider" />

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.thread.id;
                        closeContextMenu();
                        onRemoveThread(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Archive size={15} strokeWidth={1.75} />
                        <span>归档会话</span>
                      </span>
                      <span className="sidebar-context-shortcut">Ctrl + Shift + A</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.project.id;
                        closeContextMenu();
                        onCreateThread(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Plus size={15} strokeWidth={1.75} />
                        <span>新建对话</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const target = contextMenu.project;
                        closeContextMenu();
                        onTogglePinProject(target.id, !target.pinned);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        {contextMenu.project.pinned ? (
                          <PinOff size={15} strokeWidth={1.75} />
                        ) : (
                          <Pin size={15} strokeWidth={1.75} />
                        )}
                        <span>{contextMenu.project.pinned ? '取消置顶' : '置顶项目'}</span>
                      </span>
                    </button>

                    <div className="sidebar-context-divider" />

                    {(() => {
                      const baseName = contextMenu.project.path
                        .replace(/[\\/]+$/, '')
                        .split(/[\\/]/)
                        .pop();
                      const trimmedName = (contextMenu.project.name || '').trim();
                      const needsSubfolder =
                        Boolean(trimmedName) &&
                        Boolean(baseName) &&
                        trimmedName.toLowerCase() !== baseName!.toLowerCase();
                      if (!needsSubfolder) return null;
                      return (
                        <button
                          type="button"
                          className="sidebar-context-item"
                          onMouseEnter={() => setOpenInSubmenuOpen(false)}
                          onClick={() => {
                            const id = contextMenu.project.id;
                            closeContextMenu();
                            onCreateProjectSubfolder(id);
                          }}
                        >
                          <span className="sidebar-context-item-left">
                            <FolderPlus size={15} strokeWidth={1.75} />
                            <span>新建同名文件夹并切换</span>
                          </span>
                        </button>
                      );
                    })()}

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.project.id;
                        closeContextMenu();
                        onChangeProjectFolder(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Folder size={15} strokeWidth={1.75} />
                        <span>更改项目目录...</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="sidebar-context-item"
                      disabled={pendingGitProjects.has(contextMenu.project.id)}
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const project = contextMenu.project;
                        closeContextMenu();
                        onToggleProjectGit(project.id, !project.gitEnabled);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <GitBranch size={15} strokeWidth={1.75} />
                        <span>{pendingGitProjects.has(contextMenu.project.id) ? '正在设置 Git…' : contextMenu.project.gitEnabled ? '停用 Git' : '启用 Git'}</span>
                      </span>
                    </button>

                    {renderOpenInSubmenu(contextMenu.project.path)}

                    <div className="sidebar-context-divider" />

                    <button
                      type="button"
                      className="sidebar-context-item danger"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.project.id;
                        closeContextMenu();
                        onRemoveProject(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Trash2 size={15} strokeWidth={1.75} />
                        <span>移除项目</span>
                      </span>
                    </button>
                  </>
                )}
              </div>
            );
          })(),
          document.body
        )}
    </aside>
  );
};
