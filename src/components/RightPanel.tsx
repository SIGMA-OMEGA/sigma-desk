import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  Columns2,
  Diff,
  ExternalLink,
  Eye,
  File,
  FileSearch,
  FileText,
  Folder,
  GitBranch,
  GitFork,
  Globe,
  Image as ImageIcon,
  MessageSquare,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  TerminalSquare,
  WrapText,
  X,
} from 'lucide-react';
import { dragImage, imageFileName, type LightboxImageItem } from '../image-actions';
import { useImageContextMenu } from './ImageContextMenu';
import { CodexTooltip } from './CodexTooltip';
import { PanelToggleIcon } from './PanelToggleIcon';
import { UnifiedDiffView } from './UnifiedDiffView';
import type { WorkspaceProfile } from '../workspace-profile';
import { LineCounts, summarizeLineCounts } from './ChangedFilesCard';
import { ReviewFileIcon } from './ReviewFileIcon';
import { useFileContextMenu } from './FileContextMenu';
import { mapGitStatusToChangeStatus, normalizeLocalFilePath } from '../file-deliverables';
import { buildGitApplyCommand, splitUnifiedDiffByFile } from '../unified-diff';
import type { DiffReviewComment } from '../diff-comments';
import type {
  GitChangedFile,
  PiRuntimeStatus,
  ProjectItem,
  RightPanelTab,
  TurnChangesRecord,
  WorkspaceNode,
} from '../types/pi';

export interface RightPanelHandle {
  openImage: (image: LightboxImageItem) => void;
  openUrl: (url: string, title?: string) => void;
  openLocalFile: (filePath: string, line?: number) => Promise<boolean>;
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
  turnReviews?: TurnChangesRecord[];
  turnReviewId?: string;
  historicalTurnReview: boolean;
  reviewSource: 'turn' | 'git';
  onChangeReviewSource: (source: 'turn' | 'git') => void;
  onSelectTurnReview?: (recordId: string) => void;
  selectedDiffFile: string | null;
  selectedDiffLine?: number;
  gitReviewRequest: number;
  onSelectDiffFile: (file: string | null) => void;
  onRefreshGit: () => void;
  onInsertMention: (relativePath: string) => void;
  onFork: (entryId: string) => void;
  status: PiRuntimeStatus | null;
  commentAuthor: WorkspaceProfile;
  diffComments?: DiffReviewComment[];
  onAddDiffComment?: (draft: Omit<DiffReviewComment, 'id' | 'createdAt'>) => void;
  onUpdateDiffComment?: (commentId: string, body: string) => void;
  onDeleteDiffComment?: (commentId: string) => void;
  onClearDiffComments?: () => void;
  onSendDiffComments?: (comments?: DiffReviewComment[]) => void;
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
  fileLine?: number;
  fileTruncated?: boolean;
  noteContent?: string;
  image?: LightboxImageItem;
}

/** Small open-file-with-plus glyph matching Codex Images 2–4 */
const CodexOpenFileGlyph: React.FC = () => (
  <svg width="14.5" height="14.5" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect x="2.2" y="3.2" width="11.2" height="9.4" rx="2.1" stroke="currentColor" strokeWidth="1.35" />
    <path d="M13.5 11.2V15.6M11.3 13.4H15.7" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
  </svg>
);

function formatTurnTimeShort(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
  turnReviews = [],
  turnReviewId,
  historicalTurnReview,
  reviewSource,
  onChangeReviewSource,
  onSelectTurnReview,
  selectedDiffFile,
  selectedDiffLine,
  gitReviewRequest,
  onSelectDiffFile,
  onRefreshGit,
  onInsertMention,
  onFork,
  status,
  commentAuthor,
  diffComments = [],
  onAddDiffComment,
  onUpdateDiffComment,
  onDeleteDiffComment,
  onClearDiffComments,
  onSendDiffComments,
}) => {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [createNewTab('newtab')]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const openImageMenu = useImageContextMenu();
  const fileMenu = useFileContextMenu();
  const projectPathRef = useRef(project?.path);
  projectPathRef.current = project?.path;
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
    async openLocalFile(filePath, line) {
      const preview = await window.piDesktop?.readWorkspaceFile(filePath, projectPathRef.current);
      if (typeof preview?.content !== 'string') return false;
      const effectivePath = preview.resolvedPath || filePath;
      const fileName = effectivePath.split(/[\\/]/).pop() || effectivePath;
      const tab = createNewTab('file', {
        title: fileName,
        filePath: fileName,
        fileFullPath: effectivePath,
        fileContent: preview.content,
        fileLine: line,
        fileTruncated: preview.truncated,
      });
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.id);
      return true;
    },
  }), []);
  const [searchInput, setSearchInput] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [diffsByFile, setDiffsByFile] = useState<Record<string, string>>({});
  const [combinedDiffText, setCombinedDiffText] = useState('');
  const [loadingFiles, setLoadingFiles] = useState<Record<string, boolean>>({});
  const [expandedDiffFiles, setExpandedDiffFiles] = useState<Record<string, boolean>>({});
  const [diffStatus, setDiffStatus] = useState<'loading' | 'ready' | 'error'>('ready');
  const [reviewMenu, setReviewMenu] = useState<'scope' | 'settings' | 'jump' | null>(null);
  const [showFileSidebar, setShowFileSidebar] = useState(false);
  const [sidebarGroupOpen, setSidebarGroupOpen] = useState(true);
  const [fileFilterQuery, setFileFilterQuery] = useState('');
  const [jumpQuery, setJumpQuery] = useState('');
  const [jumpHighlightIdx, setJumpHighlightIdx] = useState(0);
  const [activeDiffFilePath, setActiveDiffFilePath] = useState<string | null>(null);
  const [diffWordWrap, setDiffWordWrap] = useState(true);
  const [diffViewMode, setDiffViewMode] = useState<'unified' | 'split'>('unified');
  const [diffWordDiff, setDiffWordDiff] = useState(true);
  const [diffIgnoreWhitespace, setDiffIgnoreWhitespace] = useState(false);
  const [diffHideImports, setDiffHideImports] = useState(false);
  const [copiedGitApply, setCopiedGitApply] = useState(false);
  const fileSectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const jumpInputRef = useRef<HTMLInputElement>(null);
  const [treeNodes, setTreeNodes] = useState<WorkspaceNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [forkPoints, setForkPoints] = useState<Array<{ entryId: string; text: string }>>([]);
  const [bashInput, setBashInput] = useState('');
  const [bashExcludeCtx, setBashExcludeCtx] = useState(true);
  const [bashRunning, setBashRunning] = useState(false);
  const [bashOutput, setBashOutput] = useState('');

  const moreMenuRef = useRef<HTMLDivElement>(null);
  const reviewToolbarRef = useRef<HTMLDivElement>(null);

  const currentTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );
  const sourceLineRef = useRef<HTMLSpanElement>(null);
  const previewLines = useMemo(() => currentTab.fileLine !== undefined
    ? (currentTab.fileContent ?? '').split(/\r\n?|\n/)
    : undefined, [currentTab.fileLine, currentTab.fileContent]);

  useEffect(() => {
    if (!open || sideChat || currentTab.kind !== 'file' || currentTab.fileLine === undefined) return;
    const frame = window.requestAnimationFrame(() => {
      sourceLineRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, sideChat, currentTab.id, currentTab.fileLine, currentTab.kind]);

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
  const turnScopeLabel = (() => {
    if (effectiveReviewSource === 'git') return 'Git 工作区';
    if (!historicalTurnReview || turnReviews.length <= 1) return '上一轮';
    const idx = turnReviews.findIndex((r) => r.id === turnReviewId);
    return idx >= 0 ? `第 ${idx + 1} 轮` : '历史轮次';
  })();
  const reviewTotals = summarizeLineCounts(displayedReviewFiles);

  const duplicateBasenames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of displayedReviewFiles) {
      const base = f.path.split(/[\\/]/).pop() || f.path;
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [name, c] of counts) {
      if (c > 1) dups.add(name);
    }
    return dups;
  }, [displayedReviewFiles]);

  const allExpanded =
    displayedReviewFiles.length > 0 &&
    displayedReviewFiles.every((f) => Boolean(expandedDiffFiles[f.path]));

  const jumpMatches = useMemo(() => {
    const q = jumpQuery.trim().toLowerCase();
    if (!q) return displayedReviewFiles;
    return displayedReviewFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [displayedReviewFiles, jumpQuery]);

  const sidebarFilteredFiles = useMemo(() => {
    const q = fileFilterQuery.trim().toLowerCase();
    if (!q) return displayedReviewFiles;
    return displayedReviewFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [displayedReviewFiles, fileFilterQuery]);

  const jumpToReviewFile = (filePath: string) => {
    setActiveDiffFilePath(filePath);
    setExpandedDiffFiles((prev) => ({ ...prev, [filePath]: true }));
    setReviewMenu(null);
    window.requestAnimationFrame(() => {
      fileSectionRefs.current[filePath]?.scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      });
    });
  };

  useEffect(() => {
    if (reviewMenu === 'jump') {
      setJumpQuery('');
      setJumpHighlightIdx(0);
      window.requestAnimationFrame(() => jumpInputRef.current?.focus());
    }
  }, [reviewMenu]);

  useEffect(() => {
    setReviewMenu(null);
  }, [open, currentTab.kind, gitReviewRequest]);

  useEffect(() => {
    if (!reviewMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!reviewToolbarRef.current?.contains(event.target as Node)) setReviewMenu(null);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      reviewToolbarRef.current?.querySelector<HTMLButtonElement>('[data-review-trigger][aria-expanded="true"]')?.focus();
      setReviewMenu(null);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', dismissWithEscape);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', dismissWithEscape);
    };
  }, [reviewMenu]);

  // Set smart default expansion state whenever the displayed scope or selected file changes
  useEffect(() => {
    if (!open || currentTab?.kind !== 'changes') return;
    if (displayedReviewFiles.length === 0) {
      setExpandedDiffFiles({});
      return;
    }
    if (selectedDiffFile && displayedReviewFiles.some((f) => f.path === selectedDiffFile)) {
      setActiveDiffFilePath(selectedDiffFile);
      setExpandedDiffFiles({ [selectedDiffFile]: true });
      if (selectedDiffLine === undefined) {
        const frame = window.requestAnimationFrame(() => {
          fileSectionRefs.current[selectedDiffFile]?.scrollIntoView({
            block: 'start',
            behavior: 'smooth',
          });
        });
        return () => window.cancelAnimationFrame(frame);
      }
      return;
    }
    setActiveDiffFilePath(displayedReviewFiles[0]?.path ?? null);
    // Default like Codex Image 2: expand up to 4 files inline (or first 2 when many files)
    const initial: Record<string, boolean> = {};
    const autoCount = displayedReviewFiles.length <= 4 ? displayedReviewFiles.length : 2;
    for (let i = 0; i < autoCount; i++) {
      initial[displayedReviewFiles[i].path] = true;
    }
    setExpandedDiffFiles(initial);
  }, [
    open,
    currentTab?.kind,
    effectiveReviewSource,
    turnReviewId,
    selectedDiffFile,
    selectedDiffLine,
    gitReviewRequest,
    displayedReviewFiles,
  ]);

  // Fetch combined diff for the active scope and split per file
  useEffect(() => {
    if (!open || !project || currentTab?.kind !== 'changes') return;
    let cancelled = false;
    setDiffsByFile({});
    setCombinedDiffText('');
    setLoadingFiles({});
    if (effectiveReviewSource === 'turn' && (!threadId || turnFiles.length === 0)) {
      setDiffStatus('ready');
      return;
    }
    if (effectiveReviewSource === 'git' && gitFiles.length === 0) {
      setDiffStatus('ready');
      return;
    }
    const request = effectiveReviewSource === 'turn'
      ? window.piDesktop?.getTurnDiff(threadId!, undefined, turnReviewId)
      : window.piDesktop?.getGitDiff(project.id, undefined);
    if (!request) {
      setDiffStatus('error');
      return;
    }
    setDiffStatus('loading');
    void request.then((combined) => {
      if (cancelled) return;
      setCombinedDiffText(combined || '');
      const byFile: Record<string, string> = {};
      if (combined) {
        const split = splitUnifiedDiffByFile(combined);
        for (const [k, v] of split.entries()) {
          byFile[k] = v;
        }
        if (split.size === 0 && displayedReviewFiles.length === 1) {
          byFile[displayedReviewFiles[0].path] = combined;
        }
      }
      setDiffsByFile(byFile);
      setDiffStatus('ready');
    }).catch(() => {
      if (!cancelled) setDiffStatus('error');
    });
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
    gitFiles,
    turnFiles,
    turnReviewId,
    gitReviewRequest,
  ]);

  // Lazily fetch individual file diff if expanded and missing from combined output (e.g. untracked git file)
  useEffect(() => {
    if (!open || !project || currentTab?.kind !== 'changes' || diffStatus === 'loading') return;
    const missingPaths = displayedReviewFiles
      .map((f) => f.path)
      .filter((p) => expandedDiffFiles[p] && !Object.hasOwn(diffsByFile, p) && !loadingFiles[p]);
    if (missingPaths.length === 0) return;

    let cancelled = false;
    setLoadingFiles((prev) => {
      const next = { ...prev };
      for (const p of missingPaths) next[p] = true;
      return next;
    });

    for (const filePath of missingPaths) {
      const req = effectiveReviewSource === 'turn'
        ? threadId ? window.piDesktop?.getTurnDiff(threadId, filePath, turnReviewId) : undefined
        : window.piDesktop?.getGitDiff(project.id, filePath);
      if (!req) continue;
      void req
        .then((raw) => {
          if (cancelled) return;
          setDiffsByFile((prev) => ({ ...prev, [filePath]: raw || '' }));
        })
        .catch(() => {
          if (cancelled) return;
          setDiffsByFile((prev) => ({ ...prev, [filePath]: '' }));
        })
        .finally(() => {
          if (cancelled) return;
          setLoadingFiles((prev) => {
            const next = { ...prev };
            delete next[filePath];
            return next;
          });
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    open,
    project,
    currentTab?.kind,
    diffStatus,
    expandedDiffFiles,
    diffsByFile,
    loadingFiles,
    displayedReviewFiles,
    effectiveReviewSource,
    threadId,
    turnReviewId,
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
      fileLine: template.fileLine,
      fileTruncated: template.fileTruncated,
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
            {expanded ? (
              <button
                type="button"
                className="browser-exit-full-btn"
                onClick={onToggleExpand}
                aria-label="退出全屏视图"
              >
                <FullViewIcon active />
                <span>退出全屏视图</span>
              </button>
            ) : (
              <button
                type="button"
                className="browser-circle-btn"
                onClick={onToggleExpand}
                aria-label="进入完整视图"
              >
                <FullViewIcon active={false} />
              </button>
            )}
            <div className="codex-dark-tooltip">
              <span>{expanded ? '退出全屏视图' : '进入完整视图'}</span>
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
                {currentTab.filePath}{currentTab.fileLine !== undefined && ` · 第 ${currentTab.fileLine} 行`}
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
            {currentTab.fileLine !== undefined && previewLines && currentTab.fileLine > previewLines.length && (
              <p className="source-preview-note" role="status">
                {currentTab.fileTruncated ? '目标行超出预览范围，可用默认应用打开完整文件。' : '当前文件没有这一行，源码可能已经变化。'}
              </p>
            )}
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
              {previewLines && currentTab.fileLine !== undefined && currentTab.fileLine <= previewLines.length ? (
                <>
                  {currentTab.fileLine > 1 && `${previewLines.slice(0, currentTab.fileLine - 1).join('\n')}\n`}
                  <span ref={sourceLineRef} className="source-preview-highlight">{previewLines[currentTab.fileLine - 1] || '\u00a0'}</span>
                  {currentTab.fileLine < previewLines.length && `\n${previewLines.slice(currentTab.fileLine).join('\n')}`}
                </>
              ) : currentTab.fileContent ?? ''}
            </pre>
          </div>
        )}

        {currentTab.kind === 'changes' && (
          <div className="browser-pane-scroll changes-pane codex-changes-pane">
            {!project ? (
              <p className="changes-empty">请先选择一个项目</p>
            ) : (
              <>
                <div className="codex-changes-toolbar" ref={reviewToolbarRef}>
                  <button
                    type="button"
                    className="codex-changes-scope-pill"
                    data-review-trigger
                    aria-expanded={reviewMenu === 'scope'}
                    onClick={() => setReviewMenu((m) => (m === 'scope' ? null : 'scope'))}
                  >
                    <span className="codex-changes-scope-text">{turnScopeLabel}</span>
                    <ChevronDown size={13} strokeWidth={1.9} className="codex-changes-scope-caret" aria-hidden="true" />
                    {reviewTotals.counted > 0 && (
                      <span className="codex-changes-pill-counts">
                        <span className="codex-stat-add">+{reviewTotals.added}</span>
                        <span className="codex-stat-del">-{reviewTotals.removed}</span>
                      </span>
                    )}
                  </button>

                  <div className="codex-changes-toolbar-right">
                    <div className="codex-changes-pill-group">
                      <CodexTooltip label="差异选项" placement="bottom">
                        <button
                          type="button"
                          className="codex-changes-group-btn"
                          aria-label="差异选项"
                          data-review-trigger
                          aria-expanded={reviewMenu === 'settings'}
                          onClick={() => setReviewMenu((m) => (m === 'settings' ? null : 'settings'))}
                        >
                          <MoreHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
                        </button>
                      </CodexTooltip>
                      <CodexTooltip label="跳转到文件" placement="bottom">
                        <button
                          type="button"
                          className={`codex-changes-group-btn${reviewMenu === 'jump' ? ' is-active' : ''}`}
                          aria-label="跳转到文件"
                          data-review-trigger
                          aria-expanded={reviewMenu === 'jump'}
                          disabled={displayedReviewFiles.length === 0}
                          onClick={() => setReviewMenu((m) => (m === 'jump' ? null : 'jump'))}
                        >
                          <FileSearch size={14.5} strokeWidth={1.85} aria-hidden="true" />
                        </button>
                      </CodexTooltip>
                    </div>

                    <CodexTooltip label={showFileSidebar ? '隐藏文件' : '显示文件'} placement="bottom">
                      <button
                        type="button"
                        className={`codex-changes-circle-btn${showFileSidebar ? ' is-active' : ''}`}
                        aria-label={showFileSidebar ? '隐藏文件' : '显示文件'}
                        aria-pressed={showFileSidebar}
                        onClick={() => setShowFileSidebar((v) => !v)}
                      >
                        <Folder size={14.5} strokeWidth={1.85} aria-hidden="true" />
                      </button>
                    </CodexTooltip>
                  </div>

                  {reviewMenu === 'scope' && (
                    <div className="changes-popover codex-scope-popover" aria-label="切换变更范围" role="group">
                      {turnReviews.length > 0 && (
                        <>
                          {[...turnReviews].reverse().map((rec, revIdx) => {
                            const ord = turnReviews.length - revIdx;
                            const isLatest = revIdx === 0;
                            const label = isLatest ? '上一轮' : `第 ${ord} 轮`;
                            const timeStr = formatTurnTimeShort(rec.assistantAt ?? rec.capturedAt);
                            const counts = summarizeLineCounts(rec.files);
                            const active = effectiveReviewSource === 'turn' && rec.id === turnReviewId;
                            return (
                              <button
                                type="button"
                                key={rec.id}
                                className="changes-popover-row"
                                aria-current={active ? 'true' : undefined}
                                onClick={() => {
                                  setReviewMenu(null);
                                  onSelectTurnReview?.(rec.id);
                                }}
                              >
                                <span className="codex-popover-check">
                                  {active && <Check size={13.5} aria-hidden="true" />}
                                </span>
                                <span className="changes-popover-label">
                                  {label}
                                  {timeStr && <span className="codex-popover-sub"> · {timeStr}</span>}
                                </span>
                                {counts.counted > 0 ? (
                                  <LineCounts added={counts.added} removed={counts.removed} />
                                ) : (
                                  <span className="codex-popover-sub">{rec.files.length} 个文件</span>
                                )}
                              </button>
                            );
                          })}
                        </>
                      )}
                      {isGitRepo && (
                        <button
                          type="button"
                          className="changes-popover-row"
                          aria-current={effectiveReviewSource === 'git' ? 'true' : undefined}
                          onClick={() => {
                            setReviewMenu(null);
                            onChangeReviewSource('git');
                          }}
                        >
                          <span className="codex-popover-check">
                            {effectiveReviewSource === 'git' && <Check size={13.5} aria-hidden="true" />}
                          </span>
                          <span className="changes-popover-label">
                            Git 工作区{gitBranch ? ` (${gitBranch})` : ''}
                          </span>
                          {(() => {
                            const c = summarizeLineCounts(gitFiles);
                            return c.counted > 0 ? (
                              <LineCounts added={c.added} removed={c.removed} />
                            ) : (
                              <span className="codex-popover-sub">{gitFiles.length} 个文件</span>
                            );
                          })()}
                        </button>
                      )}
                      {turnReviews.length === 0 && !isGitRepo && (
                        <div className="codex-popover-empty">暂无历史变更轮次</div>
                      )}
                    </div>
                  )}

                  {reviewMenu === 'jump' && (
                    <div className="changes-popover codex-jump-popover" aria-label="跳转到文件" role="dialog">
                      <div className="codex-jump-input-row">
                        <Search size={14} className="codex-jump-search-ico" aria-hidden="true" />
                        <input
                          ref={jumpInputRef}
                          type="text"
                          className="codex-jump-input"
                          value={jumpQuery}
                          onChange={(e) => {
                            setJumpQuery(e.target.value);
                            setJumpHighlightIdx(0);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setJumpHighlightIdx((idx) =>
                                jumpMatches.length > 0 ? (idx + 1) % jumpMatches.length : 0
                              );
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setJumpHighlightIdx((idx) =>
                                jumpMatches.length > 0
                                  ? (idx - 1 + jumpMatches.length) % jumpMatches.length
                                  : 0
                              );
                            } else if (e.key === 'Enter' && jumpMatches.length > 0) {
                              e.preventDefault();
                              const targetFile = jumpMatches[Math.min(jumpHighlightIdx, jumpMatches.length - 1)];
                              if (targetFile) jumpToReviewFile(targetFile.path);
                            }
                          }}
                          placeholder="跳转到文件"
                        />
                      </div>
                      <div className="codex-jump-list" role="listbox">
                        {jumpMatches.length === 0 ? (
                          <div className="codex-popover-empty">未找到匹配文件</div>
                        ) : (
                          jumpMatches.map((f, idx) => {
                            const baseName = f.path.split(/[\\/]/).pop() || f.path;
                            const dirName = duplicateBasenames.has(baseName)
                              ? f.path.slice(0, Math.max(0, f.path.length - baseName.length)).replace(/[\\/]$/, '')
                              : '';
                            const isActive = idx === jumpHighlightIdx;
                            return (
                              <button
                                key={f.path}
                                type="button"
                                role="option"
                                aria-selected={isActive}
                                className={`codex-jump-item${isActive ? ' is-active' : ''}`}
                                onMouseEnter={() => setJumpHighlightIdx(idx)}
                                onClick={() => jumpToReviewFile(f.path)}
                              >
                                <span className="codex-jump-item-name">{baseName}</span>
                                {dirName && <span className="codex-popover-sub">{dirName}</span>}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {reviewMenu === 'settings' && (
                    <div className="changes-popover codex-settings-popover" aria-label="差异选项" role="group">
                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => {
                          setReviewMenu(null);
                          onRefreshGit();
                        }}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span className="changes-popover-label">刷新</span>
                      </button>

                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => setDiffWordWrap((v) => !v)}
                      >
                        <WrapText size={14} aria-hidden="true" />
                        <span className="changes-popover-label">自动换行</span>
                        {diffWordWrap && <Check size={14} className="codex-menu-trailing-check" aria-hidden="true" />}
                      </button>

                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => {
                          setDiffViewMode((m) => (m === 'unified' ? 'split' : 'unified'));
                          setReviewMenu(null);
                        }}
                      >
                        <Columns2 size={14} aria-hidden="true" />
                        <span className="changes-popover-label">
                          {diffViewMode === 'unified' ? '切换到拆分差异视图' : '切换到统一差异视图'}
                        </span>
                      </button>

                      {displayedReviewFiles.length > 0 && (
                        <button
                          type="button"
                          className="changes-popover-row"
                          onClick={() => {
                            setReviewMenu(null);
                            if (allExpanded) {
                              setExpandedDiffFiles({});
                            } else {
                              const next: Record<string, boolean> = {};
                              for (const f of displayedReviewFiles) next[f.path] = true;
                              setExpandedDiffFiles(next);
                            }
                          }}
                        >
                          {allExpanded ? (
                            <ChevronsDownUp size={14} aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown size={14} aria-hidden="true" />
                          )}
                          <span className="changes-popover-label">
                            {allExpanded ? '折叠全部差异' : '展开全部差异'}
                          </span>
                        </button>
                      )}

                      <div className="codex-menu-divider" role="separator" />

                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => setDiffWordDiff((v) => !v)}
                      >
                        <Diff size={14} aria-hidden="true" />
                        <span className="changes-popover-label">词级差异</span>
                        {diffWordDiff && <Check size={14} className="codex-menu-trailing-check" aria-hidden="true" />}
                      </button>

                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => setDiffIgnoreWhitespace((v) => !v)}
                      >
                        <Eye size={14} aria-hidden="true" />
                        <span className="changes-popover-label">隐藏空白字符</span>
                        {diffIgnoreWhitespace && <Check size={14} className="codex-menu-trailing-check" aria-hidden="true" />}
                      </button>

                      <button
                        type="button"
                        className="changes-popover-row"
                        onClick={() => setDiffHideImports((v) => !v)}
                      >
                        <Box size={14} aria-hidden="true" />
                        <span className="changes-popover-label">隐藏导入内容</span>
                        {diffHideImports && <Check size={14} className="codex-menu-trailing-check" aria-hidden="true" />}
                      </button>

                      <div className="codex-menu-divider" role="separator" />

                      <button
                        type="button"
                        className="changes-popover-row"
                        disabled={!combinedDiffText.trim() && Object.keys(diffsByFile).length === 0}
                        onClick={() => {
                          const patch =
                            combinedDiffText.trim() ||
                            Object.values(diffsByFile).filter(Boolean).join('\n\n');
                          const cmd = buildGitApplyCommand(patch);
                          if (cmd) {
                            void navigator.clipboard?.writeText(cmd).catch(() => {});
                            setCopiedGitApply(true);
                            window.setTimeout(() => setCopiedGitApply(false), 1600);
                          }
                          setReviewMenu(null);
                        }}
                      >
                        {copiedGitApply ? (
                          <Check size={14} color="#16a34a" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy size={14} aria-hidden="true" />
                        )}
                        <span className="changes-popover-label">
                          {copiedGitApply ? '已复制 git apply 命令' : '复制 git apply 命令'}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="changes-popover-row"
                        disabled={pendingGitProjects.has(project.id)}
                        onClick={() => {
                          setReviewMenu(null);
                          onToggleProjectGit(project.id, !project.gitEnabled);
                        }}
                      >
                        <GitBranch size={14} aria-hidden="true" />
                        <span className="changes-popover-label">
                          {pendingGitProjects.has(project.id)
                            ? '正在设置…'
                            : project.gitEnabled
                              ? '停用项目 Git'
                              : '启用项目 Git'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {diffComments.length > 0 && (
                  <div className="codex-changes-comment-bar" role="status">
                    <span className="codex-changes-comment-bar-left">
                      <MessageSquare size={13} strokeWidth={1.9} aria-hidden="true" />
                      <span>已标注 {diffComments.length} 条本地评论</span>
                    </span>
                    <div className="codex-changes-comment-bar-actions">
                      {onClearDiffComments && (
                        <button
                          type="button"
                          className="codex-diff-comment-mini-btn"
                          onClick={onClearDiffComments}
                        >
                          清空
                        </button>
                      )}
                      {onSendDiffComments && (
                        <button
                          type="button"
                          className="codex-diff-comment-mini-btn is-send"
                          onClick={() => onSendDiffComments()}
                        >
                          <Send size={11.5} aria-hidden="true" />
                          <span>发送给助手</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {displayedReviewFiles.length === 0 ? (
                  <p className="changes-empty">
                    {effectiveReviewSource === 'turn'
                      ? turnReviewId
                        ? '这轮的变更记录已不可用。'
                        : '本轮暂无文件变更。'
                      : '工作区没有未提交的修改。'}
                  </p>
                ) : (
                  <div className={`codex-changes-body-split${showFileSidebar ? ' has-sidebar' : ''}`}>
                    <div className="codex-changes-main">
                      <div className="codex-changes-list" role="list" aria-label="变更文件列表">
                        {displayedReviewFiles.map((file) => {
                          const isExpanded = Boolean(expandedDiffFiles[file.path]);
                          const baseName = file.path.split(/[\\/]/).pop() || file.path;
                          const dirName = file.path.slice(0, -baseName.length);
                          const changeStatus = mapGitStatusToChangeStatus(file.status);
                          const isDeleted = changeStatus === 'deleted';
                          const fullPath = normalizeLocalFilePath(file.path, project.path);
                          const fileDiff = diffsByFile[file.path] ?? '';
                          const fileComments = diffComments.filter((c) => c.filePath === file.path);
                          const fileIsLoading =
                            (diffStatus === 'loading' && !Object.hasOwn(diffsByFile, file.path)) ||
                            Boolean(loadingFiles[file.path]);
                          const hasCounts = file.added !== undefined && file.removed !== undefined;

                          return (
                            <section
                              key={file.path}
                              ref={(el) => {
                                fileSectionRefs.current[file.path] = el;
                              }}
                              className={`codex-change-file-section${isExpanded ? ' is-expanded' : ''}`}
                              role="listitem"
                            >
                              <div
                                className="codex-change-file-header"
                                onContextMenu={(e) => {
                                  if (fullPath) {
                                    fileMenu?.openFileMenu(e, { filePath: fullPath, fileName: baseName });
                                  }
                                }}
                              >
                                <button
                                  type="button"
                                  className="codex-change-file-toggle"
                                  aria-expanded={isExpanded}
                                  onClick={() => {
                                    setActiveDiffFilePath(file.path);
                                    setExpandedDiffFiles((prev) => ({
                                      ...prev,
                                      [file.path]: !prev[file.path],
                                    }));
                                  }}
                                >
                                  <ReviewFileIcon filePath={file.path} />
                                  <span className="codex-change-file-path">
                                    {dirName && <span className="codex-change-file-dir">{dirName}</span>}
                                    <span className={`codex-change-file-name${isDeleted ? ' is-deleted' : ''}`}>{baseName}</span>
                                  </span>
                                  {isExpanded && (
                                    <ChevronDown
                                      size={13.5}
                                      strokeWidth={1.85}
                                      className="codex-change-file-caret"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>

                                <div className="codex-change-file-right">
                                  {fileComments.length > 0 && (
                                    <span className="codex-file-comment-badge" title={`${fileComments.length} 条本地评论`}>
                                      <MessageSquare size={11} strokeWidth={2.1} aria-hidden="true" />
                                      <span>{fileComments.length}</span>
                                    </span>
                                  )}
                                  {hasCounts ? (
                                    <span className="codex-change-stats">
                                      <span className="codex-stat-add">+{file.added}</span>
                                      <span className="codex-stat-del">-{file.removed}</span>
                                    </span>
                                  ) : (
                                    <span className={`codex-change-badge is-${changeStatus}`}>
                                      {changeStatus === 'added'
                                        ? '新增'
                                        : changeStatus === 'deleted'
                                          ? '已删除'
                                          : '已修改'}
                                    </span>
                                  )}

                                  {!isDeleted && fullPath && (
                                    <CodexTooltip label="打开文件预览" placement="top">
                                      <button
                                        type="button"
                                        className="codex-change-row-btn"
                                        aria-label={`打开 ${baseName}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          fileMenu?.hidePathTooltip();
                                          fileMenu?.openLocalFile(
                                            fullPath,
                                            selectedDiffFile === file.path ? selectedDiffLine : undefined
                                          );
                                        }}
                                      >
                                        <CodexOpenFileGlyph />
                                      </button>
                                    </CodexTooltip>
                                  )}

                                  {fullPath && (
                                    <button
                                      type="button"
                                      className="codex-change-row-btn"
                                      aria-label={`更多操作：${baseName}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        fileMenu?.openFileMenu(
                                          e,
                                          { filePath: fullPath, fileName: baseName },
                                          { anchorEl: e.currentTarget, alignRight: true }
                                        );
                                      }}
                                    >
                                      <MoreHorizontal size={14.5} strokeWidth={1.85} aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="codex-change-file-body">
                                  {fileIsLoading ? (
                                    <p className="changes-empty" role="status">正在读取差异…</p>
                                  ) : fileDiff ? (
                                    <UnifiedDiffView
                                      text={fileDiff}
                                      filePath={file.path}
                                      line={selectedDiffFile === file.path ? selectedDiffLine : undefined}
                                      deleted={isDeleted}
                                      untracked={effectiveReviewSource === 'git' && file.status === '??'}
                                      wordWrap={diffWordWrap}
                                      viewMode={diffViewMode}
                                      wordDiff={diffWordDiff}
                                      ignoreWhitespace={diffIgnoreWhitespace}
                                      hideImports={diffHideImports}
                                      commentAuthor={commentAuthor}
                                      comments={fileComments}
                                      onAddComment={onAddDiffComment}
                                      onUpdateComment={onUpdateDiffComment}
                                      onDeleteComment={onDeleteDiffComment}
                                      onSendComment={onSendDiffComments ? (c) => onSendDiffComments([c]) : undefined}
                                    />
                                  ) : (
                                    <p className="changes-empty" role="status">
                                      {diffStatus === 'error'
                                        ? '无法读取代码差异。'
                                        : '当前没有可显示的文本差异（可能为二进制文件或仅元信息变更）。'}
                                    </p>
                                  )}
                                </div>
                              )}
                            </section>
                          );
                        })}
                      </div>
                    </div>

                    {showFileSidebar && (
                      <aside className="codex-changes-files-sidebar" aria-label="已更改的文件">
                        <div className="codex-files-filter-wrap">
                          <Search size={13.5} className="codex-files-filter-ico" aria-hidden="true" />
                          <input
                            type="text"
                            className="codex-files-filter-input"
                            value={fileFilterQuery}
                            onChange={(e) => setFileFilterQuery(e.target.value)}
                            placeholder="筛选文件..."
                          />
                          {fileFilterQuery && (
                            <button
                              type="button"
                              className="codex-files-filter-clear"
                              aria-label="清空筛选"
                              onClick={() => setFileFilterQuery('')}
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          className="codex-files-group-header"
                          aria-expanded={sidebarGroupOpen}
                          onClick={() => setSidebarGroupOpen((v) => !v)}
                        >
                          <span className="codex-files-group-left">
                            {sidebarGroupOpen ? (
                              <ChevronDown size={13} strokeWidth={1.85} aria-hidden="true" />
                            ) : (
                              <ChevronRight size={13} strokeWidth={1.85} aria-hidden="true" />
                            )}
                            <span>已更改的文件</span>
                          </span>
                          <span className="codex-files-section-dot" aria-hidden="true" />
                        </button>

                        {sidebarGroupOpen && (
                          <div className="codex-files-tree-list" role="list">
                            {sidebarFilteredFiles.length === 0 ? (
                              <div className="codex-popover-empty">没有匹配的文件</div>
                            ) : (
                              sidebarFilteredFiles.map((file) => {
                                const baseName = file.path.split(/[\\/]/).pop() || file.path;
                                const changeStatus = mapGitStatusToChangeStatus(file.status);
                                const isActive = activeDiffFilePath === file.path;
                                const fileCommentCount = diffComments.filter((c) => c.filePath === file.path).length;
                                const fullPath = normalizeLocalFilePath(file.path, project.path);
                                const hasCounts = file.added !== undefined && file.removed !== undefined;
                                return (
                                  <button
                                    key={file.path}
                                    type="button"
                                    role="listitem"
                                    className={`codex-files-tree-row${isActive ? ' is-active' : ''}`}
                                    title={file.path}
                                    onClick={() => jumpToReviewFile(file.path)}
                                    onContextMenu={(e) => {
                                      if (fullPath) {
                                        fileMenu?.openFileMenu(e, { filePath: fullPath, fileName: baseName });
                                      }
                                    }}
                                  >
                                    <ReviewFileIcon filePath={file.path} />
                                    <span className={`codex-files-tree-name is-${changeStatus}`}>
                                      {baseName}
                                    </span>
                                    {fileCommentCount > 0 && (
                                      <span className="codex-file-comment-badge" title={`${fileCommentCount} 条本地评论`}>
                                        {fileCommentCount}
                                      </span>
                                    )}
                                    {hasCounts && (
                                      <span className="codex-files-tree-stats">
                                        {file.added! > 0 && (
                                          <span className="codex-stat-add">+{file.added}</span>
                                        )}
                                        {file.removed! > 0 && (
                                          <span className="codex-stat-del">-{file.removed}</span>
                                        )}
                                      </span>
                                    )}
                                    <span
                                      className={`codex-file-status-box is-${changeStatus}`}
                                      aria-hidden="true"
                                    >
                                      <span className="codex-file-status-dot" />
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </aside>
                    )}
                  </div>
                )}
              </>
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
