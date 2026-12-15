import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Filter,
  Search,
  SquarePen,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreVertical,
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
  MessageCircle,
} from 'lucide-react';
import {
  STANDALONE_CONVERSATIONS_PROJECT_ID,
  type ActiveNavSection,
  type ProjectItem,
  type ThreadItem,
} from '../types/pi';
import { SidebarThreadTitle } from './SidebarThreadTitle';
import { CodexTooltip } from './CodexTooltip';
import { LiveDotsIcon } from './LiveDotsIcon';

const STANDALONE_CONVERSATIONS_PROJECT: ProjectItem = {
  id: STANDALONE_CONVERSATIONS_PROJECT_ID,
  name: '对话',
  path: '',
  pinned: false,
  gitEnabled: false,
  createdAt: 0,
  updatedAt: 0,
  skillOverrides: {},
};

function formatCompactRelativeTime(timestamp: number, now: number): string {
  if (!timestamp) return '';
  const sec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (sec < 60) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.floor(day / 365)}y`;
}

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
  completedThreadIds?: ReadonlySet<string>;
  missingProjectIds?: ReadonlySet<string>;
  enabledPluginCount: number;
  renameRequest?: { threadId: string; nonce: number } | null;
  searchRequested: boolean;
  onSearchRequestHandled: () => void;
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
  onArchiveThread: (threadId: string) => void;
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
  completedThreadIds,
  missingProjectIds,
  enabledPluginCount,
  renameRequest = null,
  searchRequested,
  onSearchRequestHandled,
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
  onArchiveThread,
  onRemoveThread,
  onOpenSkills,
  onNotify,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !searchRequested) return;
    if (!searchOpen) {
      setSearchOpen(true);
      return;
    }
    searchInputRef.current?.focus();
    onSearchRequestHandled();
  }, [open, searchRequested, searchOpen, onSearchRequestHandled]);

  const [onlyActiveFilter, setOnlyActiveFilter] = useState(false);
  const [pinnedSectionCollapsed, setPinnedSectionCollapsed] = useState(false);
  const [conversationsCollapsed, setConversationsCollapsed] = useState(false);
  const [conversationsExpanded, setConversationsExpanded] = useState(false);
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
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
    const timer = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!renameRequest) return;
    const target = threads.find((t) => t.id === renameRequest.threadId);
    if (!target) return;
    if (target.pinned) {
      setPinnedSectionCollapsed(false);
    } else if (target.projectId === STANDALONE_CONVERSATIONS_PROJECT_ID) {
      setConversationsCollapsed(false);
      setConversationsExpanded(true);
    } else {
      setCollapsedProjects((prev) => ({ ...prev, [target.projectId]: false }));
      setExpandedLimits((prev) => ({ ...prev, [target.projectId]: true }));
    }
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

  const projectById = useMemo(() => {
    const map = new Map<string, ProjectItem>();
    map.set(STANDALONE_CONVERSATIONS_PROJECT_ID, STANDALONE_CONVERSATIONS_PROJECT);
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const { pinnedThreadEntries, standaloneThreads, filteredThreadsByProject } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, ThreadItem[]>();
    const pinnedEntries: Array<{ thread: ThreadItem; project: ProjectItem }> = [];
    const standalone: ThreadItem[] = [];
    for (const p of projects) map.set(p.id, []);
    for (const t of threads) {
      if (t.archived) continue;
      if (
        onlyActiveFilter &&
        !streamingThreadIds.has(t.id) &&
        !completedThreadIds?.has(t.id) &&
        t.id !== activeThreadId
      ) {
        continue;
      }
      const proj = projectById.get(t.projectId);
      if (!proj) continue;
      if (q && !t.title.toLowerCase().includes(q) && !proj.name.toLowerCase().includes(q)) {
        continue;
      }
      if (t.pinned) {
        pinnedEntries.push({ thread: t, project: proj });
      } else if (t.projectId === STANDALONE_CONVERSATIONS_PROJECT_ID) {
        standalone.push(t);
      } else {
        map.get(t.projectId)?.push(t);
      }
    }
    pinnedEntries.sort(
      (a, b) => (b.thread.pinnedAt ?? b.thread.updatedAt) - (a.thread.pinnedAt ?? a.thread.updatedAt),
    );
    standalone.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const [, list] of map) {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return {
      pinnedThreadEntries: pinnedEntries,
      standaloneThreads: standalone,
      filteredThreadsByProject: map,
    };
  }, [
    projects,
    projectById,
    threads,
    searchQuery,
    onlyActiveFilter,
    streamingThreadIds,
    completedThreadIds,
    activeThreadId,
  ]);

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

  const renderThreadRow = (
    t: ThreadItem,
    project: ProjectItem,
    options: { inPinnedSection?: boolean; containerCollapsed?: boolean } = {},
  ) => {
    const { inPinnedSection = false, containerCollapsed = false } = options;
    const isActive = activeSection === 'chat' && !isDraftNewChat && activeThreadId === t.id;
    const isRunning = streamingThreadIds.has(t.id);
    const isCompleted = !isRunning && !isActive && Boolean(completedThreadIds?.has(t.id));
    const isRenaming = renamingThreadId === t.id;
    const isContextTarget = contextMenu?.kind === 'thread' && contextMenu.thread.id === t.id;
    return (
      <div
        key={t.id}
        className={`thread-row ${inPinnedSection ? 'pinned-section-row' : ''} ${
          isActive ? 'active' : ''
        } ${isRunning ? 'is-running' : ''} ${isCompleted ? 'is-completed' : ''} ${
          isContextTarget ? 'context-open' : ''
        }`}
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
        {inPinnedSection ? (
          <MessageCircle size={14} strokeWidth={1.75} className="pinned-thread-bubble-icon" />
        ) : null}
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
              isStandalone={project.id === STANDALONE_CONVERSATIONS_PROJECT_ID}
              disabled={!open || containerCollapsed || isResizing || Boolean(contextMenu)}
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
            {isRunning ? (
              <span className="thread-row-running" aria-label="运行中" title="运行中">
                <LiveDotsIcon size={14} />
              </span>
            ) : isCompleted ? (
              <CodexTooltip label="运行已完成" placement="top">
                <span className="thread-row-completed" aria-label="运行已完成">
                  <span className="thread-row-completed-dot" />
                </span>
              </CodexTooltip>
            ) : (
              <span className="thread-row-time" aria-hidden="true">
                {formatCompactRelativeTime(t.updatedAt, nowTick)}
              </span>
            )}
            <div className="thread-row-actions">
              <CodexTooltip label={t.pinned ? '取消置顶' : '置顶聊天'} placement="top">
                <button
                  type="button"
                  className={`thread-row-action-btn thread-pin-btn ${t.pinned ? 'is-pinned' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePinThread(t.id, !t.pinned);
                  }}
                >
                  <Pin
                    size={13}
                    strokeWidth={1.8}
                    fill={t.pinned ? 'currentColor' : 'none'}
                    className="thread-pin-icon"
                  />
                </button>
              </CodexTooltip>
              <CodexTooltip label="归档聊天" placement="top">
                <button
                  type="button"
                  className="thread-row-action-btn thread-archive-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onArchiveThread(t.id);
                  }}
                >
                  <Archive size={13} strokeWidth={1.75} />
                </button>
              </CodexTooltip>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderProjectGroup = (project: ProjectItem) => {
    const projThreads = filteredThreadsByProject.get(project.id) ?? [];
    const isCollapsed = Boolean(collapsedProjects[project.id]);
    const isMissing = Boolean(missingProjectIds?.has(project.id));
    const isSelectedProject =
      activeSection === 'chat' && isDraftNewChat && draftProjectId === project.id;
    const showAll = Boolean(expandedLimits[project.id]) || Boolean(searchQuery.trim());
    const visibleThreads = showAll ? projThreads : projThreads.slice(0, 5);
    const hiddenCount = projThreads.length - visibleThreads.length;

    const isProjectMenuOpen =
      contextMenu?.kind === 'project' && contextMenu.project.id === project.id;

    return (
      <div className={`project-group ${isMissing ? 'is-missing' : ''}`} key={project.id}>
        <div
          className={`project-row ${isSelectedProject ? 'active' : ''} ${
            isProjectMenuOpen ? 'menu-open' : ''
          } ${isMissing ? 'is-missing' : ''}`}
          onClick={() => {
            if (projThreads.length === 0) {
              if (isMissing) {
                onNotify('该项目的本地文件夹已被删除或移动，可点击右侧「…」更改目录或移除项目');
                return;
              }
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
          title={isMissing ? undefined : project.path}
        >
          <CodexTooltip
            label={`本地文件夹已删除或移动：${project.path}`}
            placement="right"
            disabled={!isMissing}
          >
            <div className="project-row-left">
              {!isCollapsed && projThreads.length > 0 ? (
                <FolderOpen
                  size={14}
                  strokeWidth={1.75}
                  className="project-folder-icon is-open"
                />
              ) : (
                <Folder
                  size={14}
                  strokeWidth={1.75}
                  className="project-folder-icon"
                />
              )}
              <span className="project-name">{project.name}</span>
            </div>
          </CodexTooltip>

          <div className="project-row-actions" onClick={(e) => e.stopPropagation()}>
            <CodexTooltip label="更多操作" placement="bottom" disabled={isProjectMenuOpen}>
              <button
                type="button"
                className={`icon-btn-sm project-action-btn ${isProjectMenuOpen ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isProjectMenuOpen) {
                    setContextMenu(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  setOpenInSubmenuOpen(false);
                  setContextMenu({
                    kind: 'project',
                    project,
                    x: rect.left,
                    y: rect.bottom + 4,
                  });
                }}
              >
                <MoreVertical size={13} strokeWidth={1.9} />
              </button>
            </CodexTooltip>
            <CodexTooltip
              label={isMissing ? '本地文件夹已删除，无法新建对话' : '新建对话'}
              placement="bottom"
            >
              <button
                type="button"
                className="icon-btn-sm project-action-btn"
                disabled={isMissing}
                onClick={() => onCreateThread(project.id)}
              >
                <Plus size={14} strokeWidth={1.9} />
              </button>
            </CodexTooltip>
          </div>
        </div>

        <div className={`project-threads-collapse ${isCollapsed ? 'is-collapsed' : ''}`}>
          <div className="project-threads-collapse-inner">
            {projThreads.length === 0 && isSelectedProject && (
              <div className="sidebar-empty-thread-hint">暂无聊天</div>
            )}

            {projThreads.length > 0 && (
              <div className="thread-list">
                {visibleThreads.map((t) =>
                  renderThreadRow(t, project, { containerCollapsed: isCollapsed }),
                )}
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
        </div>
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
          <CodexTooltip label={onlyActiveFilter ? '取消活跃对话筛选' : '仅显示活跃对话'} placement="bottom">
            <button
              type="button"
              className={`icon-btn-sm ${onlyActiveFilter ? 'active' : ''}`}
              onClick={() => setOnlyActiveFilter((v) => !v)}
              aria-label="仅显示活跃对话"
              aria-pressed={onlyActiveFilter}
            >
              <Filter size={14} strokeWidth={1.8} />
            </button>
          </CodexTooltip>
          <CodexTooltip label="搜索" shortcut="Ctrl+K" placement="bottom">
            <button
              type="button"
              className={`icon-btn-sm ${searchOpen ? 'active' : ''}`}
              onClick={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setSearchQuery('');
              }}
              aria-label="搜索项目与对话"
              aria-expanded={searchOpen}
              aria-keyshortcuts="Control+K Meta+K"
            >
              <Search size={14} strokeWidth={1.8} />
            </button>
          </CodexTooltip>
        </div>
      </div>

      {searchOpen && (
        <div className="sidebar-search-box">
          <Search size={13} color="#8b92a1" />
          <input
            ref={searchInputRef}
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

        {(pinnedThreadEntries.length > 0 || pinnedProjects.length > 0) && (
          <div className="sidebar-pinned-section">
            <div className="sidebar-section-label sidebar-pinned-head">
              <button
                type="button"
                className={`sidebar-projects-toggle sidebar-pinned-toggle ${
                  pinnedSectionCollapsed ? 'is-collapsed' : ''
                }`}
                onClick={() => setPinnedSectionCollapsed((v) => !v)}
              >
                <span>置顶</span>
                <ChevronDown size={13} strokeWidth={1.8} className="sidebar-pinned-chevron" />
              </button>
            </div>
            <div
              className={`project-threads-collapse ${pinnedSectionCollapsed ? 'is-collapsed' : ''}`}
            >
              <div className="project-threads-collapse-inner">
                {pinnedThreadEntries.length > 0 && (
                  <div className="pinned-thread-list">
                    {pinnedThreadEntries.map(({ thread, project }) =>
                      renderThreadRow(thread, project, {
                        inPinnedSection: true,
                        containerCollapsed: pinnedSectionCollapsed,
                      }),
                    )}
                  </div>
                )}
                {pinnedProjects.map(renderProjectGroup)}
              </div>
            </div>
          </div>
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
            <CodexTooltip label="筛选与排序项目" placement="top" disabled={sortMenuOpen}>
              <button
                type="button"
                className={`icon-btn-sm ${sortMenuOpen ? 'active' : ''}`}
                style={{ width: 24, height: 24 }}
                onClick={() => setSortMenuOpen((v) => !v)}
                aria-expanded={sortMenuOpen}
              >
                <SlidersHorizontal size={13} strokeWidth={1.8} />
              </button>
            </CodexTooltip>
            <CodexTooltip label="新建项目" placement="top">
              <button
                type="button"
                className="icon-btn-sm"
                style={{ width: 24, height: 24 }}
                onClick={onAddProject}
              >
                <Plus size={14} strokeWidth={1.9} />
              </button>
            </CodexTooltip>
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

        {(() => {
          const showAllConversations = conversationsExpanded || Boolean(searchQuery.trim());
          const visibleStandalone = showAllConversations
            ? standaloneThreads
            : standaloneThreads.slice(0, 5);
          const hiddenStandalone = standaloneThreads.length - visibleStandalone.length;
          const isStandaloneDraft =
            activeSection === 'chat' &&
            isDraftNewChat &&
            draftProjectId === STANDALONE_CONVERSATIONS_PROJECT_ID;
          return (
            <div className="sidebar-conversations-section">
              <div className="sidebar-section-label sidebar-conversations-head">
                <button
                  type="button"
                  className={`sidebar-projects-toggle sidebar-conversations-toggle ${
                    conversationsCollapsed ? 'is-collapsed' : ''
                  }`}
                  onClick={() => setConversationsCollapsed((v) => !v)}
                >
                  <span>对话</span>
                  <ChevronDown
                    size={13}
                    strokeWidth={1.8}
                    className="sidebar-section-chevron"
                  />
                </button>
                <div className="sidebar-projects-actions">
                  <CodexTooltip label="新建独立对话" placement="bottom">
                    <button
                      type="button"
                      className="icon-btn-sm"
                      style={{ width: 24, height: 24 }}
                      onClick={() => onCreateThread(STANDALONE_CONVERSATIONS_PROJECT_ID)}
                    >
                      <Plus size={14} strokeWidth={1.9} />
                    </button>
                  </CodexTooltip>
                </div>
              </div>
              <div
                className={`project-threads-collapse ${
                  conversationsCollapsed ? 'is-collapsed' : ''
                }`}
              >
                <div className="project-threads-collapse-inner">
                  {standaloneThreads.length === 0 ? (
                    isStandaloneDraft ? (
                      <div className="sidebar-empty-thread-hint" style={{ paddingLeft: 10 }}>
                        暂无独立对话
                      </div>
                    ) : null
                  ) : (
                    <div className="standalone-thread-list">
                      {visibleStandalone.map((t) =>
                        renderThreadRow(t, STANDALONE_CONVERSATIONS_PROJECT, {
                          containerCollapsed: conversationsCollapsed,
                        }),
                      )}
                      {hiddenStandalone > 0 && (
                        <button
                          type="button"
                          className="expand-more-btn"
                          onClick={() => setConversationsExpanded(true)}
                        >
                          展开显示（还有 {hiddenStandalone} 条）
                        </button>
                      )}
                      {showAllConversations &&
                        standaloneThreads.length > 5 &&
                        !searchQuery.trim() && (
                          <button
                            type="button"
                            className="expand-more-btn"
                            onClick={() => setConversationsExpanded(false)}
                          >
                            收起列表
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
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

                    {contextMenu.project.path ? (
                      <>
                        <div className="sidebar-context-divider" />
                        {renderOpenInSubmenu(contextMenu.project.path)}
                      </>
                    ) : null}

                    <div className="sidebar-context-divider" />

                    <button
                      type="button"
                      className="sidebar-context-item"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.thread.id;
                        closeContextMenu();
                        onArchiveThread(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Archive size={15} strokeWidth={1.75} />
                        <span>归档聊天</span>
                      </span>
                      <span className="sidebar-context-shortcut">Ctrl + Shift + A</span>
                    </button>

                    <button
                      type="button"
                      className="sidebar-context-item danger"
                      onMouseEnter={() => setOpenInSubmenuOpen(false)}
                      onClick={() => {
                        const id = contextMenu.thread.id;
                        closeContextMenu();
                        onRemoveThread(id);
                      }}
                    >
                      <span className="sidebar-context-item-left">
                        <Trash2 size={15} strokeWidth={1.75} />
                        <span>永久删除</span>
                      </span>
                    </button>
                  </>
                ) : (() => {
                  const projectIsMissing = Boolean(missingProjectIds?.has(contextMenu.project.id));
                  return (
                  <>
                    {projectIsMissing && (
                      <div className="sidebar-context-missing-note">
                        本地文件夹已删除或移动
                      </div>
                    )}
                    <button
                      type="button"
                      className="sidebar-context-item"
                      disabled={projectIsMissing}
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

                    {!projectIsMissing && (() => {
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

                    {!projectIsMissing && (
                      <>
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
                      </>
                    )}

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
                  );
                })()}
              </div>
            );
          })(),
          document.body
        )}
    </aside>
  );
};
