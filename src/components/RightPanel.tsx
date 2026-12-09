import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  File,
  FileText,
  Folder,
  GitBranch,
  GitFork,
  Globe,
  Image as ImageIcon,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  TerminalSquare,
  X,
} from 'lucide-react';
import { dragImage, imageFileName, type LightboxImageItem } from '../image-actions';
import { useImageContextMenu } from './ImageContextMenu';
import { CodexTooltip } from './CodexTooltip';
import { PanelToggleIcon } from './PanelToggleIcon';
import type {
  GitChangedFile,
  PiRuntimeStatus,
  ProjectItem,
  RightPanelTab,
  WorkspaceNode,
} from '../types/pi';

export interface RightPanelHandle {
  openImage: (image: LightboxImageItem) => void;
  openUrl: (url: string, title?: string) => void;
  openLocalFile: (filePath: string) => void;
}

interface RightPanelProps {
  ref?: React.Ref<RightPanelHandle>;
  open: boolean;
  sideChat?: React.ReactNode;
  width: number;
  isResizing?: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  activeTab: RightPanelTab;
  onChangeTab: (tab: RightPanelTab) => void;
  onClose: () => void;
  project: ProjectItem | null;
  threadId: string | null;
  pendingGitProjects: ReadonlySet<string>;
  onToggleProjectGit: (projectId: string, enabled: boolean) => void;
  isGitRepo: boolean;
  gitBranch: string;
  gitFiles: GitChangedFile[];
  turnFiles: GitChangedFile[];
  turnReviewId?: string;
  historicalTurnReview: boolean;
  reviewSource: 'turn' | 'git';
  onChangeReviewSource: (source: 'turn' | 'git') => void;
  selectedDiffFile: string | null;
  gitReviewRequest: number;
  onSelectDiffFile: (file: string | null) => void;
  onRefreshGit: () => void;
  onInsertMention: (relativePath: string) => void;
  onFork: (entryId: string) => void;
  status: PiRuntimeStatus | null;
}

type BrowserTabKind = 'newtab' | 'web' | 'file' | 'image' | 'terminal' | 'note' | 'changes' | 'files' | 'tree';

interface BrowserTab {
  id: string;
  kind: BrowserTabKind;
  title: string;
  url?: string;
  filePath?: string;
  fileFullPath?: string;
  fileContent?: string;
  noteContent?: string;
  image?: LightboxImageItem;
}

function createNewTab(kind: BrowserTabKind = 'newtab', extra?: Partial<BrowserTab>): BrowserTab {
  const defaultTitles: Record<BrowserTabKind, string> = {
    newtab: '新标签页',
    web: '网页',
    file: '文件',
    image: '图像',
    terminal: '终端',
    note: '新建页面',
    changes: '变更审阅',
    files: '工作区文件',
    tree: '会话分支',
  };
  return {
    id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    title: extra?.title || defaultTitles[kind],
    ...extra,
  };
}

function flattenFiles(nodes: WorkspaceNode[]): WorkspaceNode[] {
  const result: WorkspaceNode[] = [];
  const walk = (list: WorkspaceNode[]) => {
    for (const node of list) {
      if (node.isDirectory) {
        if (node.children) walk(node.children);
      } else {
        result.push(node);
      }
    }
  };
  walk(nodes);
  return result;
}

function looksLikeUrl(input: string): string | null {
  const s = input.trim();
  if (!s || /\s/.test(s)) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/.*)?$/i.test(s)) {
    return `http://${s}`;
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/.*)?$/.test(s)) {
    return `https://${s}`;
  }
  return null;
}

interface WebviewTabPaneProps {
  panelId: string;
  url: string;
  onUpdateTab: (patch: Partial<BrowserTab>) => void;
}

const WebviewTabPane: React.FC<WebviewTabPaneProps> = ({ panelId, url, onUpdateTab }) => {
  const webviewRef = useRef<any>(null);
  const initialUrl = useRef(url);
  const [addressDraft, setAddressDraft] = useState(url);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setAddressDraft(url);
  }, [url]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;

    const register = () => {
      const id = wv.getWebContentsId?.();
      if (id) void window.piDesktop?.registerBrowserGuest?.(id, panelId).catch(() => {});
    };
    wv.addEventListener('dom-ready', register);
    return () => wv.removeEventListener('dom-ready', register);
  }, [panelId]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;

    const onTitle = (e: any) => {
      if (e?.title) onUpdateTab({ title: String(e.title) });
    };
    const onNavigate = (e: any) => {
      if (e?.url && e.isMainFrame !== false) {
        setAddressDraft(String(e.url));
        onUpdateTab({ url: String(e.url) });
      }
    };
    const onStart = () => setLoading(true);
    const onStop = () => setLoading(false);

    wv.addEventListener('page-title-updated', onTitle);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);

    return () => {
      wv.removeEventListener('page-title-updated', onTitle);
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
    };
  }, [onUpdateTab]);

  const navigateTo = (raw: string) => {
    const parsed = looksLikeUrl(raw);
    const target = parsed ?? `https://www.bing.com/search?q=${encodeURIComponent(raw.trim())}`;
    const hostTitle = target.replace(/^https?:\/\//i, '').split('/')[0] || '网页';
    setAddressDraft(target);
    onUpdateTab({ url: target, title: hostTitle });
    void window.piDesktop?.recordBrowserHistory?.({ url: target, title: hostTitle }).catch(() => {});
    try {
      webviewRef.current?.loadURL?.(target);
    } catch {
      // ignore before dom-ready
    }
  };

  return (
    <div className="browser-web-pane">
      <div className="browser-nav-bar">
        <button
          type="button"
          className="icon-btn-sm"
          onClick={() => webviewRef.current?.canGoBack?.() && webviewRef.current.goBack()}
          title="后退"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="icon-btn-sm"
          onClick={() => webviewRef.current?.canGoForward?.() && webviewRef.current.goForward()}
          title="前进"
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="icon-btn-sm"
          onClick={() => (loading ? webviewRef.current?.stop?.() : webviewRef.current?.reload?.())}
          title={loading ? '停止加载' : '刷新'}
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
        </button>

        <input
          className="browser-url-input"
          value={addressDraft}
          onChange={(e) => setAddressDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && addressDraft.trim()) {
              navigateTo(addressDraft);
            }
          }}
          placeholder="输入 URL 或搜索…"
        />

        <button
          type="button"
          className="icon-btn-sm"
          onClick={() => window.piDesktop?.openExternalUrl(addressDraft || url)}
          title="在外部浏览器中打开"
        >
          <ExternalLink size={13} />
        </button>
      </div>

      <div className="browser-webview-host">
        {React.createElement('webview', {
          ref: webviewRef,
          src: initialUrl.current,
          className: 'browser-webview',
          allowpopups: 'true',
        })}
      </div>
    </div>
  );
};

export const RightPanel: React.FC<RightPanelProps> = ({
  ref,
  open,
  sideChat,
  width,
  isResizing = false,
  expanded,
  onToggleExpand,
  activeTab,
  onChangeTab,
  onClose,
  project,
  threadId,
  pendingGitProjects,
  onToggleProjectGit,
  isGitRepo,
  gitBranch,
  gitFiles,
  turnFiles,
  turnReviewId,
  historicalTurnReview,
  reviewSource,
  onChangeReviewSource,
  selectedDiffFile,
  gitReviewRequest,
  onSelectDiffFile,
  onRefreshGit,
  onInsertMention,
  onFork,
  status,
}) => {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [createNewTab('newtab')]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const openImageMenu = useImageContextMenu();
  useImperativeHandle(ref, () => ({
    openImage(image) {
      const tab = createNewTab('image', { image, title: imageFileName(image) });
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.id);
    },
    openUrl(url, title) {
      const hostTitle = title || url.replace(/^https?:\/\//i, '').split('/')[0] || '网页';
      const tab = createNewTab('web', { url, title: hostTitle });
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.id);
      void window.piDesktop?.recordBrowserHistory?.({ url, title: hostTitle }).catch(() => {});
    },
    openLocalFile(filePath) {
      const fileName = filePath.split(/[\\/]/).pop() || filePath;
      void window.piDesktop
        ?.readWorkspaceFile(filePath)
        .then((res) => {
          if (res && typeof res.content === 'string') {
            const tab = createNewTab('file', {
              title: fileName,
              filePath: fileName,
              fileFullPath: filePath,
              fileContent: res.content,
            });
            setTabs((prev) => [...prev, tab]);
            setActiveTabId(tab.id);
          } else {
            void window.piDesktop?.openInExplorer(filePath);
          }
        })
        .catch(() => {
          void window.piDesktop?.openInExplorer(filePath);
        });
    },
  }), []);
  const [searchInput, setSearchInput] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [diffText, setDiffText] = useState('');
  const [treeNodes, setTreeNodes] = useState<WorkspaceNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [forkPoints, setForkPoints] = useState<Array<{ entryId: string; text: string }>>([]);
  const [bashInput, setBashInput] = useState('');
  const [bashExcludeCtx, setBashExcludeCtx] = useState(true);
  const [bashRunning, setBashRunning] = useState(false);
  const [bashOutput, setBashOutput] = useState('');

  const moreMenuRef = useRef<HTMLDivElement>(null);

  const currentTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  useEffect(() => window.piDesktop?.onActivateBrowserGuest?.(setActiveTabId), []);

  // Sync external RightPanelTab requests (e.g. clicking a diff pill or Git icon in chat)
  useEffect(() => {
    if (!open) return;
    if (activeTab === 'newtab') return;

    const targetKind: BrowserTabKind =
      activeTab === 'bash' ? 'terminal' : (activeTab as BrowserTabKind);

    setTabs((prev) => {
      const existing = prev.find((t) => t.kind === targetKind);
      if (existing) {
        setActiveTabId(existing.id);
        return prev;
      }
      const cur = prev.find((t) => t.id === activeTabId);
      if (cur && cur.kind === 'newtab') {
        const replaced = { ...createNewTab(targetKind), id: cur.id };
        return prev.map((t) => (t.id === cur.id ? replaced : t));
      }
      const created = createNewTab(targetKind);
      setActiveTabId(created.id);
      return [...prev, created];
    });
  }, [open, activeTab, gitReviewRequest]);

  // Close `...` menu on outside click
  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, []);

  // Load workspace files for instant search & file tree
  useEffect(() => {
    if (!open || !project) {
      setTreeNodes([]);
      return;
    }
    window.piDesktop
      ?.listWorkspaceFiles(project.path)
      .then(setTreeNodes)
      .catch(() => setTreeNodes([]));
  }, [open, project?.path]);

  const effectiveReviewSource: 'turn' | 'git' =
    reviewSource === 'turn' && (turnReviewId || turnFiles.length > 0)
      ? 'turn'
      : reviewSource === 'git' && (isGitRepo || gitFiles.length > 0)
        ? 'git'
        : turnFiles.length > 0
          ? 'turn'
          : isGitRepo
            ? 'git'
            : 'turn';

  const displayedReviewFiles = effectiveReviewSource === 'turn' ? turnFiles : gitFiles;
  const totalReviewBadgeCount = turnFiles.length > 0 ? turnFiles.length : gitFiles.length;

  useEffect(() => {
    if (!open || !project || currentTab?.kind !== 'changes') return;
    let cancelled = false;
    setDiffText('');
    if (effectiveReviewSource === 'turn') {
      if (!threadId || turnFiles.length === 0) return;
      window.piDesktop
        ?.getTurnDiff(threadId, selectedDiffFile ?? undefined, turnReviewId)
        .then((d) => {
          if (!cancelled) setDiffText(d || '');
        })
        .catch(() => {});
    } else {
      window.piDesktop
        ?.getGitDiff(project.id, selectedDiffFile ?? undefined)
        .then((d) => {
          if (!cancelled) setDiffText(d || '');
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [
    open,
    currentTab?.kind,
    project?.id,
    project?.path,
    threadId,
    effectiveReviewSource,
    selectedDiffFile,
    gitFiles,
    turnFiles,
    turnReviewId,
    gitReviewRequest,
  ]);

  useEffect(() => {
    if (!open || !project || currentTab?.kind !== 'tree' || !threadId) return;
    window.piDesktop
      ?.rpcCommand(threadId, { type: 'get_fork_messages' })
      .then((res) => setForkPoints(res?.messages ?? []))
      .catch(() => setForkPoints([]));
  }, [open, currentTab?.kind, project?.path, threadId]);

  const flatWorkspaceFiles = useMemo(() => flattenFiles(treeNodes), [treeNodes]);

  const matchingFiles = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q || looksLikeUrl(q)) return [];
    return flatWorkspaceFiles
      .filter(
        (f) =>
          f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [flatWorkspaceFiles, searchInput]);

  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    const timer = window.setTimeout(() => {
      setRendered(false);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!rendered) return null;
  const currentImage = currentTab.kind === 'image' ? currentTab.image : undefined;

  const updateCurrentTab = (patch: Partial<BrowserTab>) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === currentTab.id ? { ...t, ...patch } : t))
    );
  };

  const addNewBlankTab = () => {
    const next = createNewTab('newtab');
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    setSearchInput('');
    onChangeTab('newtab');
  };

  const closeTab = (tabId: string) => {
    setTabs((prev) => {
      if (prev.length === 1) {
        if (prev[0].kind === 'newtab') {
          onClose();
          return prev;
        }
        const reset = createNewTab('newtab');
        setActiveTabId(reset.id);
        onChangeTab('newtab');
        return [reset];
      }
      const idx = prev.findIndex((t) => t.id === tabId);
      const nextList = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
        setActiveTabId(fallback.id);
      }
      return nextList;
    });
  };

  const openKindInCurrentTab = (kind: BrowserTabKind, extra?: Partial<BrowserTab>) => {
    const template = createNewTab(kind, extra);
    updateCurrentTab({
      kind: template.kind,
      title: template.title,
      url: template.url,
      filePath: template.filePath,
      fileFullPath: template.fileFullPath,
      fileContent: template.fileContent,
      noteContent: template.noteContent ?? '',
      image: template.image,
    });
    if (kind === 'changes' || kind === 'files' || kind === 'tree') {
      onChangeTab(kind);
    } else if (kind === 'terminal') {
      onChangeTab('bash');
    } else {
      onChangeTab('newtab');
    }
    setMoreMenuOpen(false);
  };

  const handleOpenWorkspaceFile = async (node: WorkspaceNode) => {
    try {
      const res = await window.piDesktop?.readWorkspaceFile(node.path);
      if (res) {
        openKindInCurrentTab('file', {
          title: node.name,
          filePath: node.relativePath,
          fileFullPath: node.path,
          fileContent: res.content,
        });
        setSearchInput('');
      }
    } catch {
      // ignore binary/unreadable
    }
  };

  const handleOmniSubmit = () => {
    const q = searchInput.trim();
    if (!q) return;
    const directUrl = looksLikeUrl(q);
    if (directUrl) {
      const host = directUrl.replace(/^https?:\/\//i, '').split('/')[0] || '网页';
      openKindInCurrentTab('web', { title: host, url: directUrl });
      setSearchInput('');
      return;
    }
    if (matchingFiles.length > 0) {
      handleOpenWorkspaceFile(matchingFiles[0]);
      return;
    }
    const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(q)}`;
    openKindInCurrentTab('web', { title: q, url: searchUrl });
    setSearchInput('');
  };

  const handleRunBash = async () => {
    if (!threadId || !bashInput.trim() || bashRunning) return;
    setBashRunning(true);
    setBashOutput('');
    try {
      const res = await window.piDesktop?.rpcCommand(
        threadId,
        {
          type: 'bash',
          command: bashInput.trim(),
          excludeFromContext: bashExcludeCtx,
        },
        120_000
      );
      setBashOutput(res?.output || `(exit ${res?.exitCode ?? 0})`);
    } catch (err: any) {
      setBashOutput(`错误: ${err?.message || String(err)}`);
    } finally {
      setBashRunning(false);
    }
  };

  const renderTabIcon = (kind: BrowserTabKind) => {
    switch (kind) {
      case 'newtab':
        return <Plus size={13} strokeWidth={1.8} />;
      case 'web':
        return <Globe size={13} strokeWidth={1.8} />;
      case 'terminal':
        return <TerminalSquare size={13} strokeWidth={1.8} />;
      case 'note':
        return <FileText size={13} strokeWidth={1.8} />;
      case 'changes':
        return <GitBranch size={13} strokeWidth={1.8} />;
      case 'files':
        return <Folder size={13} strokeWidth={1.8} />;
      case 'tree':
        return <GitFork size={13} strokeWidth={1.8} />;
      case 'file':
        return <File size={13} strokeWidth={1.8} />;
      case 'image':
        return <ImageIcon size={13} strokeWidth={1.8} />;
    }
  };

  const renderTree = (nodes: WorkspaceNode[], depth = 0) =>
    nodes.map((node) => {
      const isOpen = Boolean(expandedDirs[node.path]);
      return (
        <div key={node.path}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '4px 8px',
              paddingLeft: 8 + depth * 14,
              borderRadius: 6,
              cursor: 'pointer',
              fontSize: 12.5,
              color: '#374151',
            }}
            onClick={() => {
              if (node.isDirectory) {
                setExpandedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
              } else {
                handleOpenWorkspaceFile(node);
              }
            }}
            onDoubleClick={() => {
              if (!node.isDirectory) onInsertMention(node.relativePath);
            }}
            title={node.isDirectory ? node.relativePath : '单击在新标签页预览，双击引用到输入框'}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              {node.isDirectory ? (
                <>
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <Folder size={13} color="#64748b" />
                </>
              ) : (
                <File size={13} color="#8b92a1" style={{ marginLeft: 14 }} />
              )}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {node.name}
              </span>
            </div>
          </div>
          {node.isDirectory && isOpen && node.children && renderTree(node.children, depth + 1)}
        </div>
      );
    });

const FullViewIcon: React.FC<{ active?: boolean }> = ({ active }) =>
  active ? (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 3.5V6.5H12.5" />
      <path d="M6.5 12.5V9.5H3.5" />
    </svg>
  ) : (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 3.5H12.5V6.5" />
      <path d="M6.5 12.5H3.5V9.5" />
    </svg>
  );

  const panelStyle: React.CSSProperties | undefined = !visible
    ? undefined
    : expanded
      ? { width: '100%', maxWidth: '100%' }
      : { width };

  return (
    <aside
      className={`right-drawer codex-browser-drawer ${expanded ? 'expanded full-view' : ''} ${
        visible ? '' : 'collapsed'
      } ${isResizing ? 'resizing' : ''} ${sideChat ? 'has-side-chat' : ''}`}
      style={panelStyle}
    >
      {/* Browser-style Top Tab Bar (Codex Screenshot 5) */}
      <div className="browser-tabbar">
        <div className="browser-tabs-strip">
          {tabs.map((tab) => {
            const isActive = tab.id === currentTab.id;
            return (
              <div
                key={tab.id}
                className={`browser-tab-pill ${isActive ? 'active' : ''}`}
                onClick={() => setActiveTabId(tab.id)}
                title={tab.url || tab.filePath || tab.title}
              >
                <span className="browser-tab-icon">{renderTabIcon(tab.kind)}</span>
                <span className="browser-tab-title">{tab.title}</span>
                <button
                  type="button"
                  className="browser-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  title="关闭标签页"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}

          {(tabs.length > 1 || currentTab.kind !== 'newtab') && (
            <button
              type="button"
              className="icon-btn-sm"
              style={{ width: 26, height: 26 }}
              onClick={addNewBlankTab}
              title="新建标签页"
            >
              <Plus size={14} />
            </button>
          )}
        </div>

        <div className="browser-tabbar-actions">
          <div className="codex-tooltip-wrap">
            <button
              type="button"
              className={`browser-circle-btn ${expanded ? 'active' : ''}`}
              onClick={onToggleExpand}
              aria-label={expanded ? '退出完整视图' : '进入完整视图'}
            >
              <FullViewIcon active={expanded} />
            </button>
            <div className="codex-dark-tooltip">
              <span>{expanded ? '退出完整视图' : '进入完整视图'}</span>
              <kbd>Ctrl+Shift+F</kbd>
            </div>
          </div>

          <CodexTooltip label="收起右侧面板" shortcut="Ctrl+Shift+E" placement="bottom">
            <button
              type="button"
              className="browser-circle-btn active"
              onClick={onClose}
            >
              <PanelToggleIcon side="right" open={visible} size={15} />
            </button>
          </CodexTooltip>
        </div>
      </div>

      {/* Active Tab Content */}
      <div className="browser-tab-body">
        {currentImage && (
          <div className="browser-image-pane">
            <img
              src={currentImage.src}
              alt={currentImage.alt || currentTab.title}
              tabIndex={0}
              draggable
              onContextMenu={(event) => openImageMenu?.(event, currentImage)}
              onDragStart={(event) => dragImage(event, currentImage)}
            />
          </div>
        )}
        {currentTab.kind === 'newtab' && (
          <div className="browser-newtab-view">
            <div className="browser-newtab-inner">
              <div className="browser-omni-wrap">
                <div className="browser-omni-pill">
                  <Search size={15} strokeWidth={1.8} color="#9ca3af" style={{ flexShrink: 0 }} />
                  <input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleOmniSubmit();
                    }}
                    placeholder="搜索文件或输入 URL"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      className="icon-btn-sm"
                      style={{ width: 20, height: 20 }}
                      onClick={() => setSearchInput('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {searchInput.trim() && (
                  <div className="browser-omni-dropdown">
                    {looksLikeUrl(searchInput) ? (
                      <button
                        type="button"
                        className="menu-item"
                        onClick={handleOmniSubmit}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <Globe size={14} color="#2563eb" style={{ flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            打开网页：{looksLikeUrl(searchInput)}
                          </span>
                        </span>
                      </button>
                    ) : (
                      <>
                        {matchingFiles.map((f) => (
                          <button
                            type="button"
                            key={f.path}
                            className="menu-item"
                            onClick={() => handleOpenWorkspaceFile(f)}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <File size={13} color="#64748b" style={{ flexShrink: 0 }} />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {f.relativePath}
                              </span>
                            </span>
                          </button>
                        ))}
                        <button
                          type="button"
                          className="menu-item"
                          onClick={() => {
                            const q = searchInput.trim();
                            openKindInCurrentTab('web', {
                              title: q,
                              url: `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
                            });
                            setSearchInput('');
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <Search size={13} color="#2563eb" />
                            <span>在浏览器中搜索「{searchInput.trim()}」</span>
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="browser-section-head" ref={moreMenuRef}>
                <span>打开</span>
                <button
                  type="button"
                  className="icon-btn-sm"
                  style={{ width: 24, height: 24 }}
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  title="更多工作区视图"
                >
                  <MoreHorizontal size={15} />
                </button>

                {moreMenuOpen && (
                  <div className="titlebar-menu-dropdown" style={{ right: 0, left: 'auto', top: 28 }}>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => openKindInCurrentTab('files')}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Folder size={13} /> 项目文件目录
                      </span>
                    </button>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => openKindInCurrentTab('changes')}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <GitBranch size={13} /> 变更审阅与 Diff
                      </span>
                    </button>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => openKindInCurrentTab('tree')}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <GitFork size={13} /> 会话分支树 (Fork)
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <div className="browser-quick-grid">
                <button
                  type="button"
                  className="browser-quick-card"
                  onClick={() => openKindInCurrentTab('terminal')}
                >
                  <TerminalSquare size={17} strokeWidth={1.7} color="#374151" />
                  <span>终端</span>
                </button>

                <button
                  type="button"
                  className="browser-quick-card"
                  onClick={() => openKindInCurrentTab('note', { title: '新建页面', noteContent: '' })}
                >
                  <FileText size={17} strokeWidth={1.7} color="#374151" />
                  <span>新建页面</span>
                </button>

                <button
                  type="button"
                  className="browser-quick-card"
                  onClick={() => openKindInCurrentTab('changes')}
                >
                  <GitBranch size={17} strokeWidth={1.7} color="#374151" />
                  <span>
                    变更审阅{totalReviewBadgeCount > 0 ? ` (${totalReviewBadgeCount})` : ''}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {tabs.filter((tab) => tab.kind === 'web' && tab.url).map((tab) => (
          <div key={tab.id} className="browser-agent-guest" hidden={tab.id !== currentTab.id}>
            <WebviewTabPane
              panelId={tab.id}
              url={tab.url!}
              onUpdateTab={(patch) => setTabs((previous) => previous.map((item) => item.id === tab.id ? { ...item, ...patch } : item))}
            />
          </div>
        ))}

        {currentTab.kind === 'note' && (
          <div className="browser-pane-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <input
                className="input-field"
                style={{ fontWeight: 600, fontSize: 14, border: 'none', padding: '4px 2px', background: 'transparent' }}
                value={currentTab.title}
                onChange={(e) => updateCurrentTab({ title: e.target.value })}
                placeholder="无标题页面"
              />
              {currentTab.noteContent?.trim() && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => onInsertMention(currentTab.noteContent!.trim())}
                  title="插入内容到对话输入框"
                >
                  <Send size={12} />
                  <span>引用到对话</span>
                </button>
              )}
            </div>
            <textarea
              className="browser-note-textarea"
              value={currentTab.noteContent ?? ''}
              onChange={(e) => updateCurrentTab({ noteContent: e.target.value })}
              placeholder="在这里记录草稿、需求说明或 Markdown 笔记…"
            />
          </div>
        )}

        {currentTab.kind === 'file' && (
          <div className="browser-pane-scroll">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 10,
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  fontWeight: 600,
                  wordBreak: 'break-all',
                }}
              >
                {currentTab.filePath}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                {currentTab.filePath && (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '3px 9px', fontSize: 11.5 }}
                    onClick={() => onInsertMention(currentTab.filePath!)}
                  >
                    引用路径
                  </button>
                )}
                {currentTab.fileFullPath && (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '3px 9px', fontSize: 11.5 }}
                    onClick={() => window.piDesktop?.openInExplorer(currentTab.fileFullPath!)}
                  >
                    打开位置
                  </button>
                )}
              </div>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 12,
                borderRadius: 10,
                border: '1px solid var(--border-card)',
                background: 'var(--bg-subtle)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11.8,
                lineHeight: 1.55,
                overflowX: 'auto',
                userSelect: 'text',
              }}
            >
              {currentTab.fileContent ?? ''}
            </pre>
          </div>
        )}

        {currentTab.kind === 'changes' && (
          <div className="browser-pane-scroll">
            {!project ? (
              <div style={{ color: '#8b92a1', fontSize: 12.5, padding: 8 }}>请先选择一个项目</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="workspace-git-setting">
                  <span>{project.gitEnabled ? 'Git 已启用' : 'Git 已停用'}</span>
                  <button
                    type="button"
                    className="workspace-git-toggle"
                    disabled={pendingGitProjects.has(project.id)}
                    onClick={() => onToggleProjectGit(project.id, !project.gitEnabled)}
                  >
                    {pendingGitProjects.has(project.id) ? '正在设置…' : project.gitEnabled ? '停用 Git' : '启用 Git'}
                  </button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  {turnFiles.length > 0 && isGitRepo ? (
                    <div className="changes-source-switch" role="tablist" aria-label="切换变更来源">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveReviewSource === 'turn'}
                        className={`changes-source-btn ${effectiveReviewSource === 'turn' ? 'active' : ''}`}
                        onClick={() => onChangeReviewSource('turn')}
                      >
                        {historicalTurnReview ? '历史轮次变更' : '本轮变更'} ({turnFiles.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveReviewSource === 'git'}
                        className={`changes-source-btn ${effectiveReviewSource === 'git' ? 'active' : ''}`}
                        onClick={() => onChangeReviewSource('git')}
                      >
                        Git 工作区 ({gitFiles.length})
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#5c6370' }}>
                      <GitBranch size={13} />
                      <span>
                        {effectiveReviewSource === 'turn'
                          ? historicalTurnReview
                            ? '历史轮次变更'
                            : isGitRepo ? `本轮变更 · ${gitBranch}` : '本轮变更'
                          : gitBranch || '非 Git 仓库'}
                      </span>
                    </div>
                  )}
                  <button className="icon-btn-sm" onClick={onRefreshGit} title="刷新变更状态">
                    <RefreshCw size={13} />
                  </button>
                </div>

                {displayedReviewFiles.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: '#8b92a1', padding: '14px 4px', lineHeight: 1.55 }}>
                    {effectiveReviewSource === 'turn'
                      ? turnReviewId ? '这轮的变更记录已不可用。' : '本轮暂无文件变更。发起对话修改文件后，将自动对比基线并在此显示 Diff。'
                      : '当前工作区没有未提交的修改。'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <button
                      className={`thread-row ${selectedDiffFile === null ? 'active' : ''}`}
                      style={{
                        border: 'none',
                        background: selectedDiffFile === null ? 'var(--bg-active)' : 'transparent',
                        textAlign: 'left',
                      }}
                      onClick={() => onSelectDiffFile(null)}
                    >
                      <span className="thread-title">全部变更 ({displayedReviewFiles.length})</span>
                    </button>
                    {displayedReviewFiles.map((f) => (
                      <button
                        key={f.path}
                        className={`thread-row ${selectedDiffFile === f.path ? 'active' : ''}`}
                        style={{
                          border: 'none',
                          background: selectedDiffFile === f.path ? 'var(--bg-active)' : 'transparent',
                          textAlign: 'left',
                        }}
                        onClick={() => onSelectDiffFile(f.path)}
                      >
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                            fontWeight: 700,
                            color:
                              f.status === '??' || f.status === 'A'
                                ? '#16a34a'
                                : f.status === 'D'
                                  ? '#dc2626'
                                  : '#d97706',
                          }}
                        >
                          {f.status}
                        </span>
                        <span className="thread-title" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                          {f.path}
                        </span>
                        {f.added !== undefined && f.removed !== undefined && (
                          <span className="changed-file-counts" style={{ fontSize: 11.5 }}>
                            <span className="changed-file-added">+{f.added}</span>
                            <span className="changed-file-removed">−{f.removed}</span>
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {diffText && (() => {
                  const allLines = diffText.split('\n');
                  const visibleLines = allLines.slice(0, 1500);
                  return (
                    <div
                      style={{
                        border: '1px solid var(--border-card)',
                        borderRadius: 10,
                        background: 'var(--bg-elevated)',
                        overflowX: 'auto',
                        padding: '8px 0',
                      }}
                    >
                      {visibleLines.map((line, i) => {
                        const cls =
                          line.startsWith('+++') || line.startsWith('---')
                            ? 'file-head'
                            : line.startsWith('+')
                              ? 'add'
                              : line.startsWith('-')
                                ? 'del'
                                : line.startsWith('@@')
                                  ? 'hunk'
                                  : '';
                        return (
                          <div key={i} className={`diff-line ${cls}`}>
                            {line || ' '}
                          </div>
                        );
                      })}
                      {allLines.length > visibleLines.length && (
                        <div style={{ padding: '8px 10px 2px', fontSize: 11.5, color: '#8b92a1' }}>
                          已显示前 {visibleLines.length} 行（共 {allLines.length} 行），点选单个文件可聚焦查看。
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {currentTab.kind === 'files' && (
          <div className="browser-pane-scroll">
            {!project ? (
              <div style={{ color: '#8b92a1', fontSize: 12.5, padding: 8 }}>请先选择一个项目</div>
            ) : (
              <div>{renderTree(treeNodes)}</div>
            )}
          </div>
        )}

        {currentTab.kind === 'tree' && (
          <div className="browser-pane-scroll">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, color: '#8b92a1', lineHeight: 1.5 }}>
                Pi 原生支持会话分叉（Fork）：点击任意历史提问，即可从该节点分叉出新分支，保留之前上下文。
              </div>
              {forkPoints.length === 0 ? (
                <div style={{ fontSize: 12.5, color: '#8b92a1', padding: '12px 2px' }}>
                  当前会话还没有可分叉的历史节点。
                </div>
              ) : (
                forkPoints.map((fp, idx) => (
                  <div
                    key={fp.entryId}
                    style={{
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-card)',
                      borderRadius: 10,
                      padding: '9px 11px',
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 2 }}>
                        节点 #{idx + 1}
                      </div>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: 'var(--text-primary)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {fp.text}
                      </div>
                    </div>
                    <button
                      className="btn"
                      style={{ padding: '4px 8px', fontSize: 11.5, flexShrink: 0 }}
                      onClick={() => onFork(fp.entryId)}
                    >
                      <GitFork size={12} />
                      <span>分叉</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {currentTab.kind === 'terminal' && (
          <div className="browser-pane-scroll">
            {!project ? (
              <div style={{ color: '#8b92a1', fontSize: 12.5, padding: 8 }}>请先选择一个项目</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 12, color: '#5c6370' }}>
                  在 <code>{project.name}</code> 中执行命令（通过 Pi RPC bash 通道）：
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input-field"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                    placeholder="例如: git status 或 npm test"
                    value={bashInput}
                    onChange={(e) => setBashInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRunBash();
                    }}
                  />
                  <button
                    className="btn btn-primary"
                    disabled={bashRunning || !bashInput.trim()}
                    onClick={handleRunBash}
                  >
                    <Play size={13} />
                  </button>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#5c6370' }}>
                  <input
                    type="checkbox"
                    checked={bashExcludeCtx}
                    onChange={(e) => setBashExcludeCtx(e.target.checked)}
                  />
                  <span>不把输出注入 AI 对话上下文</span>
                </label>
                {bashOutput && (
                  <pre
                    style={{
                      margin: 0,
                      padding: 10,
                      borderRadius: 9,
                      border: '1px solid var(--border-card)',
                      background: 'var(--bg-subtle)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11.5,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      userSelect: 'text',
                    }}
                  >
                    {bashOutput}
                  </pre>
                )}

                {status && status.stderrTail.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: '#8b92a1', marginBottom: 4 }}>
                      CLI 运行时诊断日志 (stderr)
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        padding: 8,
                        borderRadius: 8,
                        background: 'var(--bg-subtle)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        whiteSpace: 'pre-wrap',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {status.stderrTail.join('\n')}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {sideChat}
    </aside>
  );
};
