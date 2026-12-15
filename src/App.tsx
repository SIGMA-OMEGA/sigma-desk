import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CornerDownLeft, FileText, X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { IconRail } from './components/IconRail';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { SideChat } from './components/SideChat';
import { RightPanel, type RightPanelHandle } from './components/RightPanel';
import { ImageContextMenu } from './components/ImageContextMenu';
import { FileContextMenu } from './components/FileContextMenu';
import { SettingsSidebar, type CodexSettingsTab } from './components/SettingsSidebar';
import { ExtensionsSidebar } from './components/ExtensionsSidebar';
import { SettingsView } from './components/SettingsView';
import { PluginsView, type ExtensionTab } from './components/PluginsView';
import { AutomationsView } from './components/AutomationsView';
import { CreateProjectModal } from './components/CreateProjectModal';
import { closeStreamWindow, recordStreamDelta, settleTelemetry, startTelemetry } from './thread-telemetry';
import { parseBuiltinSlashCommand, resolveThreadMentionsInPrompt } from './slash-actions';
import { applyCommentaryEvent, compactRunText, flushRunCommentary, isImageViewTool, removeRunCommentaryEcho } from './run-log';
import { nativeSkillInvocation } from './skill-activity';
import { applyToolPlan, CONTINUE_TEXT, extractAssistantReply, extractTextFromContent, extractThinkingFromContent, lastToolBlockIndex, mapPiAgentMessagesToUI, normalizePlanSteps, truncationOf } from './pi-message-map';
import { applyChatPreference, draftThinkingLevels, matchingChatModel, preferredChatEngine, sameChatModel } from './chat-preferences';
import type { ChatPreference, RecentChatPreferences } from './chat-preferences';
import { sendPreparedPrompt } from './chat-startup';
import { applyAppearanceToDocument, normalizeAppearance } from './appearance';
import { workspaceProfile } from './workspace-profile';
import { formatDiffCommentsForPrompt, type DiffReviewComment } from './diff-comments';
import {
  computeMaxSplitWidth,
  FULL_VIEW_DETENT_HOLD_MS,
  MAX_SAVED_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  stepRightPanelResize,
} from './right-panel-resize';
import type { BrowserTabInfo } from '../electron/browser-protocol';
import { STANDALONE_CONVERSATIONS_PROJECT_ID } from './types/pi';
import type {
  ActiveNavSection,
  AgentEngine,
  AppSettings,
  AppStoreData,
  AttachmentItem,
  AutomationItem,
  CodeReviewRefs,
  CodeReviewTarget,
  ExtensionUIDialogRequest,
  GitChangedFile,
  MediaModelKind,
  MediaSendOverride,
  PermissionMode,
  PiModel,
  PiRuntimeStatus,
  ProjectItem,
  RightPanelTab,
  ThreadItem,
  ThreadRuntimeData,
  ToolActivity,
  TurnChangesRecord,
  UIMessage,
  VoiceSettings,
} from './types/pi';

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

function undoFileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return normalized.split('/').pop() || filePath;
}

function renderUndoFileIcon(filePath: string): React.ReactNode {
  const lower = filePath.toLowerCase();
  if (/\.(tsx|jsx)$/.test(lower)) {
    return (
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        className="undo-file-ico is-react"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="2.1" fill="currentColor" />
        <ellipse cx="12" cy="12" rx="9.2" ry="3.8" stroke="currentColor" strokeWidth="1.5" />
        <ellipse
          cx="12"
          cy="12"
          rx="9.2"
          ry="3.8"
          stroke="currentColor"
          strokeWidth="1.5"
          transform="rotate(60 12 12)"
        />
        <ellipse
          cx="12"
          cy="12"
          rx="9.2"
          ry="3.8"
          stroke="currentColor"
          strokeWidth="1.5"
          transform="rotate(120 12 12)"
        />
      </svg>
    );
  }
  if (/\.(ts|mts|cts)$/.test(lower)) {
    return <span className="undo-file-badge is-ts" aria-hidden="true">TS</span>;
  }
  if (/\.(js|mjs|cjs)$/.test(lower)) {
    return <span className="undo-file-badge is-js" aria-hidden="true">JS</span>;
  }
  if (/\.(css|scss|less)$/.test(lower)) {
    return <span className="undo-file-badge is-css" aria-hidden="true">{'{ }'}</span>;
  }
  if (/\.jsonc?$/.test(lower)) {
    return <span className="undo-file-badge is-json" aria-hidden="true">{'{ }'}</span>;
  }
  if (/\.(html|htm|xml|svg)$/.test(lower)) {
    return <span className="undo-file-badge is-html" aria-hidden="true">{'<>'}</span>;
  }
  if (/\.(md|mdx)$/.test(lower)) {
    return <span className="undo-file-badge is-md" aria-hidden="true">M↓</span>;
  }
  if (/\.py$/.test(lower)) {
    return <span className="undo-file-badge is-py" aria-hidden="true">PY</span>;
  }
  return <FileText size={14} strokeWidth={1.75} className="undo-file-ico is-generic" aria-hidden="true" />;
}

interface CachedEngineModels {
  models: PiModel[];
  defaultModel: PiModel | null;
  thinkingLevel?: string;
  thinkingLevels: string[];
  updatedAt: number;
}

interface CodeReviewFlow {
  projectId: string;
  projectPath: string;
  sourceThreadId?: string;
  engine: AgentEngine;
  instructions: string;
  recordId?: string;
  refs: CodeReviewRefs;
  phase: 'scope' | 'base' | 'commit';
  request: ExtensionUIDialogRequest;
}

const reviewScopeLabels = {
  worktree: '审查未提交的变更',
  base: '与基准分支比较',
  commit: '审查指定提交',
  turn: '审查本对话的历史变更',
};

function reviewQuestion(question: string, options: Array<{ label: string; description?: string }>, allowCustom = false): ExtensionUIDialogRequest {
  return {
    id: `desk-review-${crypto.randomUUID()}`,
    method: 'question',
    title: '代码审查',
    questions: [{ id: 'review', question, options, allowCustom, secret: false }],
  };
}

const ENGINE_MODELS_CACHE_KEY = 'pi_desk_engine_models_cache_v1';
const RECENT_CHAT_PREFERENCES_KEY = 'pi_desk_recent_chat_preferences_v1';
const EMPTY_ATTACHMENTS: AttachmentItem[] = [];
const EMPTY_DIFF_COMMENTS: DiffReviewComment[] = [];
const EMPTY_GIT_FILES: GitChangedFile[] = [];
const EMPTY_TURN_CHANGES: TurnChangesRecord[] = [];

function loadRecentChatPreferences(): RecentChatPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(RECENT_CHAT_PREFERENCES_KEY) ?? 'null');
    if (saved?.byEngine && typeof saved.byEngine === 'object') return saved;
  } catch { /* Use the configured defaults if local storage is unavailable. */ }
  return { byEngine: {} };
}

function loadEngineModelsCache(): Record<string, CachedEngineModels> {
  try {
    const raw = window.localStorage.getItem(ENGINE_MODELS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveEngineModelsCache(cache: Record<string, CachedEngineModels>): void {
  try {
    window.localStorage.setItem(ENGINE_MODELS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function createEmptyRuntimeData(): ThreadRuntimeData {
  return {
    messages: [],
    availableModels: [],
    currentModel: null,
    thinkingLevel: 'medium',
    availableThinkingLevels: ['off', 'low', 'medium', 'high'],
    stats: null,
    commands: [],
    isStreaming: false,
    isCompacting: false,
    queuedSteering: [],
    queuedFollowUp: [],
    pendingDialogs: [],
    loaded: false,
  };
}

export const App: React.FC = () => {
  const [store, setStore] = useState<AppStoreData | null>(null);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  useEffect(() => {
    let received = false;
    const off = window.piDesktop?.onUpdateVersion?.(version => {
      received = true;
      setUpdateVersion(version);
    });
    void window.piDesktop?.getUpdateVersion?.().then(version => {
      if (!received) setUpdateVersion(version);
    }).catch(() => {});
    return () => { received = true; off?.(); };
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('pi-desk:sidebar-width'));
    return Number.isFinite(saved) && saved >= 200 && saved <= 480 ? saved : 264;
  });
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('pi-desk:right-width'));
    return Number.isFinite(saved) && saved >= MIN_RIGHT_PANEL_WIDTH && saved <= MAX_SAVED_RIGHT_PANEL_WIDTH
      ? saved
      : 340;
  });
  const [resizingPane, setResizingPane] = useState<'left' | 'right' | null>(null);
  const [rightResizeDetent, setRightResizeDetent] = useState<'expand' | 'restore' | null>(null);
  const mainCanvasRef = useRef<HTMLElement>(null);
  const [activeSection, setActiveSection] = useState<ActiveNavSection>('chat');
  const [extensionsTab, setExtensionsTab] = useState<ExtensionTab>('plugins');
  const [inspectPluginRequest, setInspectPluginRequest] = useState<{
    pluginId: string;
    nonce: number;
  } | null>(null);
  const [settingsTab, setSettingsTab] = useState<CodexSettingsTab>('account');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isDraftNewChat, setIsDraftNewChat] = useState(false);
  const creatingDraftRequest = useRef<symbol | null>(null);
  const startingFirstPrompts = useRef(new Map<string, { cancelled: boolean; media?: true }>());
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null);
  const [draftNewChatText, setDraftNewChatText] = useState('');
  const [draftBrowserTarget, setDraftBrowserTarget] = useState<BrowserTabInfo | null>(null);
  const [draftPermissionMode, setDraftPermissionMode] = useState<PermissionMode>('full');
  const [draftEngine, setDraftEngine] = useState<AgentEngine>('pi');
  const [recentChatPreferences, setRecentChatPreferences] = useState(loadRecentChatPreferences);
  const recentChatPreferencesRef = useRef(recentChatPreferences);
  const rememberChatPreference = (engine: AgentEngine, patch: ChatPreference = {}) => {
    const previous = recentChatPreferencesRef.current;
    const next: RecentChatPreferences = {
      engine,
      byEngine: { ...previous.byEngine, [engine]: { ...previous.byEngine[engine], ...patch } },
    };
    recentChatPreferencesRef.current = next;
    setRecentChatPreferences(next);
    try {
      window.localStorage.setItem(RECENT_CHAT_PREFERENCES_KEY, JSON.stringify(next));
    } catch { /* Keep the selection in memory for this run. */ }
  };
  const [projectPickerOpenSignal, setProjectPickerOpenSignal] = useState(0);
  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);
  const [missingProjectIds, setMissingProjectIds] = useState<Set<string>>(() => new Set());
  const missingProjectIdsRef = useRef<Set<string>>(missingProjectIds);
  missingProjectIdsRef.current = missingProjectIds;

  const refreshMissingProjects = useCallback(async () => {
    try {
      const map = await window.piDesktop?.checkProjectsExistence?.();
      if (!map || typeof map !== 'object') return new Set<string>();
      const next = new Set<string>();
      for (const [id, exists] of Object.entries(map)) {
        if (!exists) next.add(id);
      }
      setMissingProjectIds((prev) => {
        if (prev.size === next.size && [...prev].every((id) => next.has(id))) return prev;
        return next;
      });
      missingProjectIdsRef.current = next;
      return next;
    } catch {
      return missingProjectIdsRef.current;
    }
  }, []);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);

  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('newtab');
  const [rightPanelExpanded, setRightPanelExpanded] = useState(false);
  const [sideChat, setSideChat] = useState<{
    id: number;
    quote: string;
    engine: AgentEngine;
    preference?: ChatPreference;
    threadId?: string;
  } | null>(null);
  const sideChatId = useRef(0);
  const rightPanelRef = useRef<RightPanelHandle>(null);
  const [diffSelection, setDiffSelection] = useState<{ file: string | null; line?: number }>({ file: null });
  const [gitReviewRequest, setGitReviewRequest] = useState(0);
  const [reviewSource, setReviewSource] = useState<'turn' | 'git'>('turn');
  const [reviewSelection, setReviewSelection] = useState<{ threadId: string; recordId: string } | null>(null);
  const [codeReviewFlow, setCodeReviewFlow] = useState<CodeReviewFlow | null>(null);
  const codeReviewRequest = useRef(0);
  const [turnChangesByThread, setTurnChangesByThread] = useState<Record<string, TurnChangesRecord[]>>({});
  const turnChangesRequests = useRef(new Map<string, number>());
  const refreshTurnChanges = useCallback(async (threadId: string) => {
    const requests = turnChangesRequests.current;
    const request = (requests.get(threadId) ?? 0) + 1;
    requests.set(threadId, request);
    try {
      const records = await window.piDesktop?.getTurnChanges(threadId);
      if (records && requests.get(threadId) === request) {
        setTurnChangesByThread((prev) => ({ ...prev, [threadId]: records }));
      }
    } catch { /* Keep the last successful result. */ }
  }, []);

  const [runtimes, setRuntimes] = useState<Record<string, ThreadRuntimeData>>({});
  const [statuses, setStatuses] = useState<Record<string, PiRuntimeStatus>>({});
  const [providerDisplayNames, setProviderDisplayNames] = useState<Record<string, string>>({});
  const [engineModelsCache, setEngineModelsCache] = useState<Record<string, CachedEngineModels>>(
    () => loadEngineModelsCache()
  );
  const draftCache = engineModelsCache[draftEngine];
  const draftPreference = recentChatPreferences.byEngine[draftEngine];
  const draftModel = matchingChatModel(draftCache?.models ?? [], draftPreference?.model)
    ?? draftCache?.defaultModel ?? null;
  const [hydratingThreadIds, setHydratingThreadIds] = useState<Record<string, boolean>>({});
  const storeThreadsRef = useRef<ThreadItem[]>([]);
  useEffect(() => {
    storeThreadsRef.current = store?.threads ?? [];
  }, [store?.threads]);

  const updateEngineModelsCache = useCallback(
    (engineId: string, models: PiModel[], defaultModel: PiModel | null, thinkingLevels?: string[], thinkingLevel?: string) => {
      if (!engineId || models.length === 0) return;
      setEngineModelsCache((prev) => {
        const next: Record<string, CachedEngineModels> = {
          ...prev,
          [engineId]: {
            models,
            defaultModel: defaultModel ?? prev[engineId]?.defaultModel ?? models[0] ?? null,
            thinkingLevel,
            thinkingLevels:
              thinkingLevels && thinkingLevels.length > 0
                ? thinkingLevels
                : prev[engineId]?.thinkingLevels ?? ['off', 'low', 'medium', 'high'],
            updatedAt: Date.now(),
          },
        };
        saveEngineModelsCache(next);
        return next;
      });
    },
    []
  );
  const [gitSnapshot, setGitSnapshot] = useState<{
    projectId: string;
    path: string;
    isGitRepo: boolean;
    branch: string;
    files: GitChangedFile[];
  }>();
  const gitRequestId = useRef(0);
  const [pendingGitProjects, setPendingGitProjects] = useState<Set<string>>(() => new Set());
  const [draftByThread, setDraftByThread] = useState<Record<string, string>>({});
  const [attachmentsByThread, setAttachmentsByThread] = useState<Record<string, AttachmentItem[]>>({});
  const [diffCommentsByThread, setDiffCommentsByThread] = useState<Record<string, DiffReviewComment[]>>({});
  const attachmentDraftKey = isDraftNewChat ? '' : activeThreadId ?? '';
  const currentDiffComments = diffCommentsByThread[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS;
  const handleAddDiffComment = useCallback(
    (draft: Omit<DiffReviewComment, 'id' | 'createdAt'>) => {
      const nextItem: DiffReviewComment = {
        ...draft,
        id: `dc_${crypto.randomUUID()}`,
        createdAt: Date.now(),
      };
      setDiffCommentsByThread((prev) => ({
        ...prev,
        [attachmentDraftKey]: [...(prev[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS), nextItem],
      }));
    },
    [attachmentDraftKey]
  );
  const handleUpdateDiffComment = useCallback(
    (commentId: string, body: string) => {
      const trimmed = body.trim();
      if (!trimmed) return;
      setDiffCommentsByThread((prev) => ({
        ...prev,
        [attachmentDraftKey]: (prev[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS).map((item) =>
          item.id === commentId ? { ...item, body: trimmed } : item
        ),
      }));
    },
    [attachmentDraftKey]
  );
  const handleDeleteDiffComment = useCallback(
    (commentId: string) => {
      setDiffCommentsByThread((prev) => ({
        ...prev,
        [attachmentDraftKey]: (prev[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS).filter(
          (item) => item.id !== commentId
        ),
      }));
    },
    [attachmentDraftKey]
  );
  const handleClearDiffComments = useCallback(() => {
    setDiffCommentsByThread((prev) => ({ ...prev, [attachmentDraftKey]: EMPTY_DIFF_COMMENTS }));
  }, [attachmentDraftKey]);
  const setDraftAttachments = useCallback<React.Dispatch<React.SetStateAction<AttachmentItem[]>>>(
    (update) => setAttachmentsByThread((prev) => ({
      ...prev,
      [attachmentDraftKey]: typeof update === 'function'
        ? update(prev[attachmentDraftKey] ?? EMPTY_ATTACHMENTS)
        : update,
    })),
    [attachmentDraftKey],
  );
  const [renameRequest, setRenameRequest] = useState<{ threadId: string; nonce: number } | null>(
    null
  );
  const [sidebarSearchRequested, setSidebarSearchRequested] = useState(false);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const [undoConfirm, setUndoConfirm] = useState<{
    threadId: string;
    messageIndex: number;
    userMessageIndex: number;
    messageTimestamp: number;
    rawText: string;
    displayText: string;
    images: NonNullable<UIMessage['images']>;
    removedCount: number;
    loading: boolean;
    submitting: boolean;
    reversibleFiles: Array<{
      path: string;
      action: 'restore' | 'delete' | 'recreate';
      added?: number;
      removed?: number;
    }>;
    unreversibleFiles: string[];
    revertFiles: boolean;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const refreshStore = useCallback(async () => {
    const data = await window.piDesktop?.getStore();
    if (data) setStore(data);
    return data;
  }, []);

  const refreshProviderDisplayNames = useCallback(async () => {
    try {
      const res = await window.piDesktop?.readPiConfigFiles();
      const raw = res?.files?.['models.json']?.content;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const map: Record<string, string> = {};
      if (parsed?.providers && typeof parsed.providers === 'object') {
        for (const [pid, cfg] of Object.entries<any>(parsed.providers)) {
          if (cfg && typeof cfg.name === 'string' && cfg.name.trim()) {
            map[pid] = cfg.name.trim();
          }
        }
      }
      setProviderDisplayNames(map);
    } catch {
      // ignore invalid JSON
    }
  }, []);

  // Warm the Pi picker even on a fresh install with no open chat.
  useEffect(() => {
    let current = true;
    const discover = () => {
      window.removeEventListener('focus', discover);
      void window.piDesktop?.discoverLocalModels?.().then(async result => {
        if (!current) return;
        if (result.error) {
          // Pi may have been installed in a separate terminal while Desk was open.
          window.addEventListener('focus', discover);
          return;
        }
        if (!result.found) return;
        await refreshProviderDisplayNames();
        const models = await window.piDesktop?.listAvailableModels();
        if (current && models?.length) updateEngineModelsCache('pi', models, null);
      }).catch(() => {});
    };
    discover();
    return () => { current = false; window.removeEventListener('focus', discover); };
  }, [refreshProviderDisplayNames, updateEngineModelsCache]);

  useEffect(() => {
    refreshProviderDisplayNames();
    refreshStore().then((data) => {
      if (data) {
        setDraftPermissionMode(data.settings.defaultPermissionMode);
        setDraftEngine(preferredChatEngine(recentChatPreferencesRef.current, data.settings));
      }
      if (data && data.threads.length > 0) {
        const sorted = [...data.threads].sort((a, b) => b.updatedAt - a.updatedAt);
        setActiveThreadId(sorted[0].id);
        setNavHistory([sorted[0].id]);
        setNavIndex(0);
      } else {
        setIsDraftNewChat(true);
      }
    });
  }, [refreshStore]);

  // Subscribe to live store updates pushed from Sigma Desk local bridge (e.g. AI saved/scoped a skill or rule)
  useEffect(() => {
    const offStore = window.piDesktop?.onStoreChanged?.(() => {
      void refreshStore();
    });
    return () => {
      offStore?.();
    };
  }, [refreshStore]);

  // Route clicked HTTP(S) links in chat according to Settings → Browser → openLinksIn
  useEffect(() => {
    const onOpenUrl = (ev: Event) => {
      const url = (ev as CustomEvent<{ url?: string }>).detail?.url;
      if (!url || !/^https?:\/\//i.test(url)) return;
      const mode = store?.settings.browser?.openLinksIn ?? 'builtin';
      if (mode === 'builtin') {
        setActiveSection('chat');
        setRightPanelOpen(true);
        setRightPanelTab('newtab');
        rightPanelRef.current?.openUrl(url);
      } else {
        void window.piDesktop?.openExternalUrl(url);
      }
    };
    window.addEventListener('sigma:open-url', onOpenUrl);
    return () => window.removeEventListener('sigma:open-url', onOpenUrl);
  }, [store?.settings.browser?.openLinksIn]);

  // Prevent Electron default window navigation on file/folder drag-and-drop
  useEffect(() => {
    const preventDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventDrop);
    window.addEventListener('drop', preventDrop);
    return () => {
      window.removeEventListener('dragover', preventDrop);
      window.removeEventListener('drop', preventDrop);
    };
  }, []);

  const activeThread = useMemo(
    () => store?.threads.find((t) => t.id === activeThreadId) ?? null,
    [store, activeThreadId]
  );

  const activeProject = useMemo(
    () =>
      activeThread
        ? activeThread.projectId === STANDALONE_CONVERSATIONS_PROJECT_ID
          ? STANDALONE_CONVERSATIONS_PROJECT
          : store?.projects.find((p) => p.id === activeThread.projectId) ?? null
        : store?.projects[0] ?? null,
    [store, activeThread]
  );
  const reviewSourceThread = !isDraftNewChat ? activeThread ?? undefined : undefined;
  const reviewProject = reviewSourceThread
    ? activeProject
    : store?.projects.find((project) => project.id === draftProjectId) ??
      (store?.projects.length === 1 ? store.projects[0] : null);
  const activeCodeReviewFlow =
    reviewProject?.gitEnabled &&
    codeReviewFlow &&
    codeReviewFlow.projectId === reviewProject.id &&
    codeReviewFlow.projectPath === reviewProject.path &&
    codeReviewFlow.sourceThreadId === reviewSourceThread?.id
      ? codeReviewFlow
      : null;
  const reviewContext = JSON.stringify([reviewProject?.id, reviewProject?.path, reviewSourceThread?.id]);
  const reviewContextRef = useRef(reviewContext);
  reviewContextRef.current = reviewContext;

  const profile = workspaceProfile(store?.settings.userDisplayName);
  const enabledSkillsCount = useMemo(() => {
    if (!store) return 0;
    const overrides = activeProject?.skillOverrides ?? {};
    const plugins = (store.plugins ?? []).filter((plugin) => plugin.enabled).flatMap((plugin) => plugin.skills);
    const enabled = [...store.skills, ...plugins].filter((skill) => overrides[skill.id] ?? skill.enabled);
    return new Set(enabled.map((skill) => skill.name.toLowerCase())).size;
  }, [store, activeProject]);
  const enabledPluginCount = store?.plugins?.filter((plugin) => plugin.enabled).length ?? 0;
  const enabledRulesCount = store?.rules?.filter((rule) => rule.enabled).length ?? 0;
  const commandsExtensionVersion = JSON.stringify([
    store?.skills.map((skill) => [skill.id, skill.updatedAt]),
    store?.plugins?.map((plugin) => [plugin.id, plugin.enabled]),
    activeProject?.skillOverrides,
    store?.settings.disableExtensions,
    activeThread?.permissionMode,
    activeThread?.engine,
  ]);
  const activeRuntimeLoaded = activeThreadId ? runtimes[activeThreadId]?.loaded : false;
  const activeRuntimeStreaming = activeThreadId ? runtimes[activeThreadId]?.isStreaming : false;
  const fetchedExtensionCommands = useRef(new Map<string, string>());

  const streamingThreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const [tid, rt] of Object.entries(runtimes)) {
      if (rt.isStreaming) set.add(tid);
    }
    return set;
  }, [runtimes]);

  const [completedThreadIds, setCompletedThreadIds] = useState<Set<string>>(() => new Set());
  const prevStreamingThreadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const prev = prevStreamingThreadIdsRef.current;
    const currentlyViewingId =
      activeSection === 'chat' && !isDraftNewChat ? activeThreadId : null;
    const activeNonArchivedIds = new Set(
      (store?.threads ?? []).filter((t) => !t.archived).map((t) => t.id)
    );

    const newlyFinished: string[] = [];
    for (const tid of prev) {
      if (streamingThreadIds.has(tid)) continue;
      if (tid === currentlyViewingId) continue;
      if (activeNonArchivedIds.size > 0 && !activeNonArchivedIds.has(tid)) continue;
      const rt = runtimes[tid];
      const hasAssistantOutput = Boolean(
        rt?.messages.some((m) => m.role === 'assistant')
      );
      if (hasAssistantOutput) {
        newlyFinished.push(tid);
      }
    }
    prevStreamingThreadIdsRef.current = new Set(streamingThreadIds);

    setCompletedThreadIds((cur) => {
      let changed = false;
      const next = new Set(cur);

      for (const tid of newlyFinished) {
        if (!next.has(tid)) {
          next.add(tid);
          changed = true;
        }
      }
      for (const tid of streamingThreadIds) {
        if (next.delete(tid)) changed = true;
      }
      if (currentlyViewingId && next.delete(currentlyViewingId)) {
        changed = true;
      }
      if (activeNonArchivedIds.size > 0) {
        for (const tid of Array.from(next)) {
          if (!activeNonArchivedIds.has(tid)) {
            next.delete(tid);
            changed = true;
          }
        }
      }
      return changed ? next : cur;
    });
  }, [streamingThreadIds, activeThreadId, activeSection, isDraftNewChat, runtimes, store?.threads]);

  useEffect(() => {
    const appearance = store?.settings.appearance;
    applyAppearanceToDocument(appearance);
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    if (!mq || (appearance?.theme && appearance.theme !== 'system')) return;
    const onSchemeChange = () => applyAppearanceToDocument(appearance);
    mq.addEventListener?.('change', onSchemeChange);
    return () => mq.removeEventListener?.('change', onSchemeChange);
  }, [store?.settings.appearance]);

  const gitState =
    reviewProject?.gitEnabled &&
    gitSnapshot &&
    gitSnapshot.projectId === reviewProject.id &&
    gitSnapshot.path === reviewProject.path
      ? gitSnapshot
      : undefined;
  const refreshGit = useCallback(async () => {
    const requestId = ++gitRequestId.current;
    if (!reviewProject?.gitEnabled) {
      setGitSnapshot(undefined);
      return;
    }
    const { id, path: projectPath } = reviewProject;
    const res = await window.piDesktop?.getGitStatus(id).catch(() => null);
    if (res && requestId === gitRequestId.current) {
      setGitSnapshot({
        projectId: id,
        path: projectPath,
        isGitRepo: Boolean(res.isGitRepo),
        branch: res.branch,
        files: res.files,
      });
    }
  }, [reviewProject?.gitEnabled, reviewProject?.id, reviewProject?.path]);

  const readThreadModelState = useCallback(async (threadId: string, preference?: ChatPreference) => {
    const desktop = window.piDesktop;
    const [initialState, modelsRes, initialLevels] = await Promise.all([
      desktop?.rpcCommand(threadId, { type: 'get_state' }).catch(() => null),
      desktop?.rpcCommand(threadId, { type: 'get_available_models' }).catch(() => null),
      desktop?.rpcCommand(threadId, { type: 'get_available_thinking_levels' }).catch(() => null),
    ]);
    const models: PiModel[] = modelsRes?.models ?? [];
    const levels: string[] | undefined = Array.isArray(initialLevels?.levels) ? initialLevels.levels : undefined;
    if (!preference || !desktop) return { state: initialState, models, levels };
    try {
      const applied = await applyChatPreference(preference, models, initialState, levels,
        (command) => desktop.rpcCommand(threadId, command));
      return { ...applied, models };
    } catch {
      showToast('未能完整应用上次的模型或推理等级，继续使用当前 CLI 设置');
      const [state, refreshedLevels] = await Promise.all([
        desktop.rpcCommand(threadId, { type: 'get_state' }).catch(() => initialState),
        desktop.rpcCommand(threadId, { type: 'get_available_thinking_levels' }).catch(() => null),
      ]);
      return { state, models, levels: Array.isArray(refreshedLevels?.levels) ? refreshedLevels.levels as string[] : undefined };
    }
  }, [showToast]);

  // Hydrate Pi / Codex / ACP session when switching active thread.
  const hydrateThread = useCallback(
    async (threadId: string, forceRestart = false, expectedEngine?: AgentEngine, fresh?: {
      connected?: boolean;
      preference?: ChatPreference;
      modelState?: Awaited<ReturnType<typeof readThreadModelState>>;
    }) => {
      setHydratingThreadIds((prev) => ({ ...prev, [threadId]: true }));
      try {
        const threadRecord = storeThreadsRef.current.find((t) => t.id === threadId);
        const engineId = expectedEngine ?? threadRecord?.engine ?? 'pi';

        // Immediately paint cached messages from the local JSONL session file before spawning CLI
        const cachedRes = fresh ? null : await window.piDesktop
          ?.readThreadCachedMessages(threadId)
          .catch(() => null);
        if (cachedRes?.messages && cachedRes.messages.length > 0) {
          const cachedMapped = mapPiAgentMessagesToUI(cachedRes.messages);
          if (cachedMapped.length > 0) {
            setRuntimes((prev) => {
              const cur = prev[threadId] ?? createEmptyRuntimeData();
              if (cur.messages.length > 0) return prev;
              return {
                ...prev,
                [threadId]: {
                  ...cur,
                  messages: cachedMapped,
                },
              };
            });
          }
        }

        // If the project's local folder was deleted/moved, keep historical messages readable without spawning CLI
        if (!fresh && threadRecord?.projectId && threadRecord.projectId !== STANDALONE_CONVERSATIONS_PROJECT_ID) {
          const latestMissing = await refreshMissingProjects();
          if (latestMissing.has(threadRecord.projectId)) {
            setRuntimes((prev) => ({
              ...prev,
              [threadId]: {
                ...(prev[threadId] ?? createEmptyRuntimeData()),
                loaded: true,
              },
            }));
            return;
          }
        }

        if (!fresh?.connected) await window.piDesktop?.connectThread(threadId, forceRestart);
        const [{ state: stateRes, models: nextModels, levels: rawLevels }, msgsRes, statsRes, cmdsRes] = await Promise.all([
          fresh?.modelState ?? readThreadModelState(threadId, fresh?.preference),
          fresh ? null : window.piDesktop?.rpcCommand(threadId, { type: 'get_messages' }).catch(() => null),
          fresh ? null : window.piDesktop?.rpcCommand(threadId, { type: 'get_session_stats' }).catch(() => null),
          window.piDesktop?.rpcCommand(threadId, { type: 'get_commands' }).catch(() => null),
        ]);

        const mappedMessages = msgsRes?.messages ? mapPiAgentMessagesToUI(msgsRes.messages) : null;
        const nextModel = stateRes?.model ?? null;
        const matchedMeta = matchingChatModel(nextModels, nextModel ?? undefined);
        const supportsReasoning = Boolean(nextModel?.reasoning || matchedMeta?.reasoning);
        const resolvedLevels = rawLevels?.length
          ? rawLevels
          : supportsReasoning
            ? ['off', 'minimal', 'low', 'medium', 'high', ...(stateRes?.thinkingLevel === 'xhigh' ? ['xhigh'] : [])]
            : ['off'];

        if (nextModels.length > 0) {
          updateEngineModelsCache(engineId, nextModels, nextModel, resolvedLevels, stateRes?.thinkingLevel);
        }

        setRuntimes((prev) => {
          const existing = prev[threadId] ?? createEmptyRuntimeData();

          return {
            ...prev,
            [threadId]: {
              ...existing,
              messages: mappedMessages ?? existing.messages,
              currentModel: nextModel ?? existing.currentModel,
              thinkingLevel: stateRes?.thinkingLevel ?? existing.thinkingLevel ?? 'medium',
              isStreaming: fresh ? existing.isStreaming : Boolean(stateRes?.isStreaming),
              isCompacting: fresh ? existing.isCompacting : Boolean(stateRes?.isCompacting),
              availableModels: nextModels.length > 0 ? nextModels : existing.availableModels,
              availableThinkingLevels: resolvedLevels,
              stats: fresh ? existing.stats : statsRes ?? null,
              commands: cmdsRes?.commands ?? [],
              loaded: true,
            },
          };
        });
      } catch (err: any) {
        const errText = err?.message || String(err);
        setRuntimes((prev) => ({
          ...prev,
          [threadId]: {
            ...(prev[threadId] ?? createEmptyRuntimeData()),
            loaded: true,
          },
        }));
        if (/项目目录不存在/.test(errText)) {
          void refreshMissingProjects();
        } else {
          showToast(`连接 CLI 引擎失败：${errText}`);
        }
      } finally {
        setHydratingThreadIds((prev) => ({ ...prev, [threadId]: false }));
      }
    },
    [readThreadModelState, refreshMissingProjects, showToast, updateEngineModelsCache]
  );

  // Refresh local project folder existence on project list changes, window focus, and gentle polling
  useEffect(() => {
    void refreshMissingProjects();
  }, [store?.projects, refreshMissingProjects]);

  useEffect(() => {
    const onFocus = () => {
      void refreshMissingProjects();
    };
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshMissingProjects();
    }, 5000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [refreshMissingProjects]);

  useEffect(() => {
    if (isDraftNewChat || !activeThreadId || startingFirstPrompts.current.has(activeThreadId)) return;
    const rt = runtimes[activeThreadId];
    if (!rt || !rt.loaded) {
      hydrateThread(activeThreadId);
    }
  }, [isDraftNewChat, activeThreadId, hydrateThread]);

  useEffect(() => {
    if (activeSection !== 'chat' || !activeThreadId || !activeRuntimeLoaded || activeRuntimeStreaming
      || fetchedExtensionCommands.current.get(activeThreadId) === commandsExtensionVersion) return;
    let current = true;
    window.piDesktop?.rpcCommand(activeThreadId, { type: 'get_commands' }).then((result) => {
      if (!current || !Array.isArray(result?.commands)) return;
      fetchedExtensionCommands.current.set(activeThreadId, commandsExtensionVersion);
      setRuntimes((previous) => {
        const runtime = previous[activeThreadId];
        return runtime ? { ...previous, [activeThreadId]: { ...runtime, commands: result.commands } } : previous;
      });
    }).catch(() => {});
    return () => { current = false; };
  }, [activeSection, activeThreadId, activeRuntimeLoaded, activeRuntimeStreaming, commandsExtensionVersion]);

  // Live-refresh models & provider display names immediately whenever ~/.pi/agent/*.json is saved
  useEffect(() => {
    const onConfigUpdated = async (event: Event) => {
      await refreshProviderDisplayNames();
      const localScan = (event as CustomEvent).detail?.localScan;
      let shouldHydrate = false;
      const idleOtherThreadIds: string[] = [];
      // Local detection already releases idle Pi processes in the main process.
      // Do not restart other engines or interrupt a streaming thread.
      if (!localScan) setRuntimes((prev) => {
        for (const [tid, rt] of Object.entries(prev)) {
          if (tid === activeThreadId) {
            if (!rt.isStreaming) shouldHydrate = true;
          } else if (!rt.isStreaming) {
            idleOtherThreadIds.push(tid);
          }
        }
        return prev;
      });

      // Stop other idle runtimes so they pick up updated models.json next time they open
      await Promise.all(
        idleOtherThreadIds.map((tid) =>
          window.piDesktop?.stopThreadRuntime(tid).catch(() => {})
        )
      );

      // Force-restart active thread runtime so Pi immediately reloads models.json & reasoning flags
      if (activeThreadId && shouldHydrate) {
        await hydrateThread(activeThreadId, true);
      }

      const latestModels = await window.piDesktop?.listAvailableModels().catch(() => null);
      if (Array.isArray(latestModels)) {
        updateEngineModelsCache('pi', latestModels, null);
        const piThreadIds = new Set(
          storeThreadsRef.current.filter((t) => !t.engine || t.engine === 'pi').map((t) => t.id)
        );
        setRuntimes((prev) => {
          const next: Record<string, ThreadRuntimeData> = {};
          for (const [tid, rt] of Object.entries(prev)) {
            if (!piThreadIds.has(tid)) {
              next[tid] = rt;
              continue;
            }
            next[tid] = {
              ...rt,
              availableModels: latestModels,
              loaded: idleOtherThreadIds.includes(tid) ? false : rt.loaded,
            };
          }
          return next;
        });
      }
    };
    window.addEventListener('pi-config-updated', onConfigUpdated);
    return () => window.removeEventListener('pi-config-updated', onConfigUpdated);
  }, [activeThreadId, hydrateThread, refreshProviderDisplayNames, updateEngineModelsCache]);

  useEffect(() => {
    void refreshGit();
    return () => { gitRequestId.current++; };
  }, [refreshGit]);

  useEffect(() => {
    if (!activeThreadId || isDraftNewChat) return;
    void refreshTurnChanges(activeThreadId);
  }, [activeThreadId, isDraftNewChat, refreshTurnChanges]);

  // Subscribe to Pi RPC streaming events & status updates
  useEffect(() => {
    const offStatus = window.piDesktop?.onPiStatus(({ status }) => {
      setStatuses((prev) => ({ ...prev, [status.threadId]: status }));
      if (status.state === 'stopped' || status.state === 'error') {
        setRuntimes((prev) => {
          const current = prev[status.threadId];
          if (!current) return prev;
          if (!current.isCompacting) return current.pendingDialogs.length
            ? { ...prev, [status.threadId]: { ...current, pendingDialogs: [] } } : prev;
          return { ...prev, [status.threadId]: {
            ...current, pendingDialogs: [], isCompacting: false, isStreaming: false,
            runStartedAt: undefined, telemetry: settleTelemetry(Date.now(), current.telemetry),
            messages: current.messages.map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
          } };
        });
      }
    });

    const offEvent = window.piDesktop?.onPiEvent(({ threadId, event }) => {
      const receivedAt = Date.now();
      if (event.type === 'agent_settled') {
        void refreshGit();
        window.piDesktop?.rpcCommand(threadId, { type: 'get_session_stats' })
          .then((stats) => {
            if (!stats) return;
            setRuntimes((prev) => {
              const current = prev[threadId] ?? createEmptyRuntimeData();
              return { ...prev, [threadId]: { ...current, stats } };
            });
          })
          .catch(() => {});
      }
      setRuntimes((prev) => {
        const current = prev[threadId] ?? createEmptyRuntimeData();
        const messages = [...current.messages];

        const ensureActiveAssistant = (): UIMessage => {
          const last = messages[messages.length - 1];
          if (last && last.role === 'assistant' && last.isStreaming) {
            const copy = { ...last, tools: [...(last.tools ?? [])] };
            messages[messages.length - 1] = copy;
            return copy;
          }
          const created: UIMessage = {
            id: `stream_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            text: '',
            thinking: '',
            tools: [],
            timestamp: current.runStartedAt ?? Date.now(),
            isStreaming: true,
          };
          messages.push(created);
          return created;
        };

        switch (event.type) {
          case 'agent_start': {
            const existing = current.telemetry;
            const pending = current.isStreaming && existing?.requestStartedAt != null && existing.completedAt == null;
            const telemetry = pending ? existing : startTelemetry(receivedAt, existing);
            return {
              ...prev,
              [threadId]: {
                ...current,
                isStreaming: true,
                runStartedAt: telemetry.requestStartedAt,
                telemetry,
              },
            };
          }

          case 'message_start': {
            if (event.message?.role === 'assistant') {
              const msg = ensureActiveAssistant();
              msg.modelLabel = event.message.responseModel || event.message.model || msg.modelLabel;
            } else if (event.message?.role === 'user') {
              const text = extractTextFromContent(event.message.content);
              const invokedSkill = event.message.sigmaInvokedSkill ?? nativeSkillInvocation(text)?.[1];
              const index = messages.findLastIndex((message) => message.role === 'user');
              if (invokedSkill && index >= 0) {
                messages[index] = { ...messages[index], invokedSkill };
              }
            }
            return { ...prev, [threadId]: { ...current, messages, isStreaming: true } };
          }

          case 'message_update': {
            const sub = event.assistantMessageEvent;
            if (!sub) return prev;
            const msg = ensureActiveAssistant();
            const appendThoughtStep = (delta: string) => {
              if (!delta) return;
              const prevSteps = msg.steps ?? [];
              const lastStep = prevSteps[prevSteps.length - 1];
              if (lastStep && lastStep.kind === 'thought') {
                msg.steps = [
                  ...prevSteps.slice(0, -1),
                  { ...lastStep, text: (lastStep.text ?? '') + delta },
                ];
              } else {
                msg.steps = [
                  ...prevSteps,
                  { kind: 'thought', id: `th_${Date.now()}_${prevSteps.length}`, text: delta },
                ];
              }
            };

            const appendToolStep = (toolId: string) => {
              if (!toolId) return;
              flushRunCommentary(msg);
              const prevSteps = msg.steps ?? [];
              if (!prevSteps.some((s) => s.kind === 'tool' && s.toolId === toolId)) {
                msg.steps = [
                  ...prevSteps,
                  { kind: 'tool', id: `st_${toolId}`, toolId },
                ];
              }
            };

            let addedChars = 0;
            if (sub.type === 'text_delta' && typeof sub.delta === 'string') {
              msg.text += sub.delta;
              addedChars = sub.delta.length;
            } else if (sub.type === 'commentary_delta' || sub.type === 'commentary_end') {
              applyCommentaryEvent(msg, sub);
              addedChars = typeof sub.delta === 'string' ? sub.delta.length : 0;
            } else if (sub.type === 'text_end' && typeof sub.content === 'string') {
              // Avoid re-inserting commentary text that was already flushed when a tool call began.
              const trimmed = compactRunText(sub.content);
              const alreadyFlushed = Boolean(
                trimmed &&
                  (msg.steps ?? []).some(
                    (s) => s.kind === 'commentary' && compactRunText(s.text ?? '') === trimmed
                  )
              );
              if (!msg.text && !alreadyFlushed) msg.text = sub.content;
            } else if (sub.type === 'thinking_delta' && typeof sub.delta === 'string') {
              msg.thinking = (msg.thinking ?? '') + sub.delta;
              appendThoughtStep(sub.delta);
              addedChars = sub.delta.length;
            } else if (sub.type === 'toolcall_delta' && typeof sub.delta === 'string') {
              addedChars = sub.delta.length;
            } else if (sub.type === 'toolcall_start') {
              flushRunCommentary(msg);
              const partialBlock =
                Array.isArray(sub.partial?.content) && typeof sub.contentIndex === 'number'
                  ? sub.partial.content[sub.contentIndex]
                  : null;
              const toolId = String(sub.id || partialBlock?.id || '').trim();
              const toolName = String(sub.toolName || partialBlock?.name || '').trim();
              // Only register a tool entry when we have a real tool call id & name; otherwise
              // wait for toolcall_end / tool_execution_start to avoid orphaned placeholder rows.
              if (toolId && toolName) {
                const exists = msg.tools?.some((t) => t.id === toolId);
                if (!exists) {
                  msg.tools = [
                    ...(msg.tools ?? []),
                    {
                      id: toolId,
                      name: toolName,
                      args: {},
                      status: 'running',
                    },
                  ];
                }
                appendToolStep(toolId);
              }
            } else if (sub.type === 'toolcall_end' && sub.toolCall) {
              const tc = sub.toolCall;
              const idx = (msg.tools ?? []).findIndex((t) => t.id === tc.id);
              const nextTool: ToolActivity = {
                id: tc.id,
                name: tc.name,
                args: tc.arguments ?? {},
                status: 'running',
              };
              if (idx >= 0) {
                msg.tools![idx] = { ...msg.tools![idx], ...nextTool };
              } else {
                msg.tools = [...(msg.tools ?? []), nextTool];
              }
              appendToolStep(tc.id);
              applyToolPlan(msg, nextTool);
            }

            const previous = current.telemetry;
            const nextTelemetry = addedChars > 0
              ? recordStreamDelta(
                previous?.requestStartedAt != null && previous.completedAt == null
                  ? previous
                  : startTelemetry(current.runStartedAt ?? receivedAt, previous),
                receivedAt,
                addedChars
              )
              : previous;

            return { ...prev, [threadId]: { ...current, messages, telemetry: nextTelemetry } };
          }

          case 'plan_update': {
            const parsedSteps = normalizePlanSteps(event.steps);
            if (parsedSteps.length > 0) {
              const msg = ensureActiveAssistant();
              msg.planSteps = parsedSteps;
              return { ...prev, [threadId]: { ...current, messages } };
            }
            return prev;
          }

          case 'tool_execution_start': {
            const msg = ensureActiveAssistant();
            const idx = (msg.tools ?? []).findIndex((t) => t.id === event.toolCallId);
            const curSteps = msg.steps ?? [];
            const isNewStep = !curSteps.some((s) => s.kind === 'tool' && s.toolId === event.toolCallId);
            if (isNewStep) flushRunCommentary(msg);
            const toolEntry: ToolActivity = {
              id: event.toolCallId,
              name: event.toolName,
              args: event.args ?? {},
              status: 'running',
            };
            if (idx >= 0) {
              msg.tools![idx] = { ...msg.tools![idx], ...toolEntry, status: msg.tools![idx].status };
            } else {
              msg.tools = [...(msg.tools ?? []), toolEntry];
            }
            if (isNewStep) {
              msg.steps = [...(msg.steps ?? []), { kind: 'tool', id: `st_${event.toolCallId}`, toolId: event.toolCallId }];
            }
            applyToolPlan(msg, toolEntry);
            const telemetry = current.telemetry && closeStreamWindow(current.telemetry);
            return { ...prev, [threadId]: { ...current, messages, telemetry } };
          }

          case 'tool_execution_update': {
            const msg = ensureActiveAssistant();
            const idx = (msg.tools ?? []).findIndex((t) => t.id === event.toolCallId);
            if (idx >= 0) {
              const partialText = extractTextFromContent(event.partialResult?.content);
              if (partialText) {
                msg.tools![idx] = { ...msg.tools![idx], output: partialText };
              }
            }
            return { ...prev, [threadId]: { ...current, messages } };
          }

          case 'tool_execution_end': {
            const msg = ensureActiveAssistant();
            const idx = (msg.tools ?? []).findIndex((t) => t.id === event.toolCallId);
            const finalText = extractTextFromContent(event.result?.content);
            const returnedImgs = Array.isArray(event.result?.content)
              ? event.result.content
                  .filter((c: any) => c?.type === 'image' && typeof c.data === 'string' && c.data)
                  .map((c: any) => ({
                    data: c.data,
                    mimeType: c.mimeType || 'image/png',
                  }))
              : [];
            if (idx >= 0) {
              const updatedTool: ToolActivity = {
                ...msg.tools![idx],
                status: event.isError ? 'error' : 'done',
                output: finalText || msg.tools![idx].output,
                durationMs: event.durationMs,
                images: returnedImgs.length > 0 ? returnedImgs : msg.tools![idx].images,
              };
              msg.tools![idx] = updatedTool;
              if (returnedImgs.length > 0 && !isImageViewTool(updatedTool)) {
                msg.images = [...(msg.images ?? []), ...returnedImgs];
              }
            } else if (returnedImgs.length > 0) {
              msg.images = [...(msg.images ?? []), ...returnedImgs];
            }
            return { ...prev, [threadId]: { ...current, messages } };
          }

          case 'message_end': {
            let nextTelemetry = current.telemetry;
            if (event.message?.role === 'assistant') {
              const msg = ensureActiveAssistant();
              const { content, provider } = event.message;
              const lastToolIndex = lastToolBlockIndex(content);
              if (provider === 'openai-codex' || provider === 'antigravity') {
                msg.text = extractAssistantReply(content);
              } else if (lastToolIndex >= 0 && Array.isArray(content)) {
                msg.text = extractTextFromContent(content.slice(lastToolIndex + 1));
              } else {
                const finalText = extractTextFromContent(content);
                if (finalText) msg.text = removeRunCommentaryEcho(finalText, msg.steps);
              }
              const finalThinking = extractThinkingFromContent(event.message.content);
              if (finalThinking && !msg.thinking) msg.thinking = finalThinking;
              if (typeof event.message.timestamp === 'number') {
                msg.timestamp = event.message.timestamp;
              }
              msg.isError = event.message.stopReason === 'error';
              msg.truncation = truncationOf(event.message);
              msg.errorMessage = event.message.errorMessage;
              msg.modelLabel = event.message.responseModel || event.message.model || msg.modelLabel;
              if (nextTelemetry) nextTelemetry = closeStreamWindow(nextTelemetry);
            }
            return { ...prev, [threadId]: { ...current, messages, telemetry: nextTelemetry } };
          }

          case 'agent_settled': {
            const now = receivedAt;
            const last = messages[messages.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              const startTs = current.runStartedAt ?? last.timestamp;
              messages[messages.length - 1] = {
                ...last,
                isStreaming: false,
                durationMs: Math.max(1000, now - startTs),
              };
            }

            const totalInputForCache =
              (current.stats?.tokens?.input ?? 0) + (current.stats?.tokens?.cacheRead ?? 0);
            const cacheHitPct =
              totalInputForCache > 0
                ? Math.round(((current.stats?.tokens?.cacheRead ?? 0) / totalInputForCache) * 100)
                : undefined;
            const settledTelemetry = settleTelemetry(now, current.telemetry, { cacheHitPct });

            return {
              ...prev,
              [threadId]: {
                ...current,
                messages,
                pendingDialogs: [],
                isStreaming: false,
                isCompacting: false,
                runStartedAt: undefined,
                telemetry: settledTelemetry,
              },
            };
          }

          case 'queue_update': {
            return {
              ...prev,
              [threadId]: {
                ...current,
                queuedSteering: event.steering ?? [],
                queuedFollowUp: event.followUp ?? [],
              },
            };
          }

          case 'thinking_level_changed': {
            return {
              ...prev,
              [threadId]: {
                ...current,
                thinkingLevel: event.level ?? current.thinkingLevel,
              },
            };
          }

          case 'compaction_start': {
            return { ...prev, [threadId]: { ...current, isCompacting: true, activeStatusText: undefined } };
          }

          case 'compaction_end': {
            if (event.result?.summary && !event.aborted) {
              const id = `compact_${receivedAt}`;
              const last = messages.at(-1);
              if (last?.role === 'assistant' && last.isStreaming) {
                messages[messages.length - 1] = {
                  ...last, steps: [...(last.steps ?? []), { kind: 'compaction', id }],
                };
              } else {
                messages.push({ id, role: 'compaction', text: '', timestamp: receivedAt });
              }
            }
            return {
              ...prev,
              [threadId]: { ...current, messages, isCompacting: false },
            };
          }

          case 'extension_ui_request': {
            if (event.method === 'setStatus' && event.statusKey === 'sigma-compaction' && current.isCompacting) {
              return { ...prev, [threadId]: { ...current, activeStatusText: event.statusText } };
            }
            if (
              event.method === 'confirm' ||
              event.method === 'select' ||
              event.method === 'input' ||
              event.method === 'editor' ||
              event.method === 'question'
            ) {
              if (current.pendingDialogs.some((dialog) => dialog.id === event.id)) return prev;
              return {
                ...prev,
                [threadId]: {
                  ...current,
                  pendingDialogs: [...current.pendingDialogs, {
                    id: event.id,
                    method: event.method,
                    title: event.title,
                    message: event.message,
                    options: event.options,
                    questions: event.questions,
                    placeholder: event.placeholder,
                    prefill: event.prefill,
                    timeout: event.timeout,
                  }],
                },
              };
            }
            if (event.method === 'notify' && event.message) {
              showToast(event.message);
            }
            return prev;
          }
          case 'extension_ui_resolved': {
            const pendingDialogs = current.pendingDialogs.filter((dialog) => dialog.id !== event.id);
            return { ...prev, [threadId]: { ...current, pendingDialogs } };
          }

          default:
            return prev;
        }
      });
    });

    const offMedia = window.piDesktop?.onMediaProgress((evt) => {
      setRuntimes((prev) => {
        const cur = prev[evt.threadId];
        if (!cur) return prev;
        const messages = [...cur.messages];
        const lastIdx = messages.length - 1;
        if (lastIdx >= 0 && messages[lastIdx].role === 'assistant' && messages[lastIdx].isStreaming) {
          messages[lastIdx] = {
            ...messages[lastIdx],
            mediaProgress:
              evt.status === 'running'
                ? {
                    kind: evt.kind,
                    percent: evt.percent,
                    message: evt.message,
                    modelName: evt.modelName,
                  }
                : undefined,
          };
        }
        return {
          ...prev,
          [evt.threadId]: {
            ...cur,
            messages,
          },
        };
      });
    });

    const offTurnChanges = window.piDesktop?.onTurnChanges(({ threadId }) => {
      void refreshTurnChanges(threadId);
    });

    const offActivateGuest = window.piDesktop?.onActivateBrowserGuest(() => {
      setRightPanelTab('newtab');
      setRightPanelOpen(true);
    });

    return () => {
      offStatus?.();
      offEvent?.();
      offMedia?.();
      offTurnChanges?.();
      offActivateGuest?.();
    };
  }, [refreshGit, refreshTurnChanges, showToast]);

  // Navigation helpers
  const selectThread = useCallback(
    (threadId: string, pushHistory = true) => {
      creatingDraftRequest.current = null;
      setActiveSection('chat');
      setIsDraftNewChat(false);
      setRightPanelExpanded(false);
      setActiveThreadId(threadId);
      if (pushHistory) {
        setNavHistory((prev) => {
          const sliced = prev.slice(0, navIndex + 1);
          if (sliced[sliced.length - 1] === threadId) return sliced;
          const next = [...sliced, threadId];
          setNavIndex(next.length - 1);
          return next;
        });
      }
    },
    [navIndex]
  );

  const handleGoBack = () => {
    if (navIndex <= 0) return;
    const nextIdx = navIndex - 1;
    setNavIndex(nextIdx);
    selectThread(navHistory[nextIdx], false);
  };

  const handleGoForward = () => {
    if (navIndex >= navHistory.length - 1) return;
    const nextIdx = navIndex + 1;
    setNavIndex(nextIdx);
    selectThread(navHistory[nextIdx], false);
  };

  // Project & Thread actions
  const handleOpenCreateProjectModal = useCallback(() => {
    setCreateProjectModalOpen(true);
  }, []);

  const handleStartNewChat = useCallback(
    (projectId?: string) => {
      creatingDraftRequest.current = null;
      setActiveSection('chat');
      setRightPanelExpanded(false);
      setIsDraftNewChat(true);
      setDraftProjectId(projectId ?? null);
      setDraftNewChatText('');
      setAttachmentsByThread((prev) => ({ ...prev, '': EMPTY_ATTACHMENTS }));
      setDraftPermissionMode(store?.settings.defaultPermissionMode ?? 'full');
      setDraftEngine(preferredChatEngine(recentChatPreferencesRef.current, store?.settings));
    },
    [store?.settings]
  );

  const handleCreateProject = useCallback(
    async (folderPath: string, customName?: string, createSubfolder?: boolean) => {
      const project = await window.piDesktop?.addProject(
        folderPath,
        customName,
        createSubfolder
      );
      if (!project) return;
      await refreshStore();
      if (isDraftNewChat) {
        setDraftProjectId(project.id);
      } else {
        handleStartNewChat(project.id);
      }
      showToast(`已创建项目：${project.name}`);
    },
    [handleStartNewChat, isDraftNewChat, refreshStore, showToast]
  );

  const handleDropFoldersToProjects = useCallback(
    async (folderPaths: string[]) => {
      const added: string[] = [];
      let lastProjectId: string | null = null;
      for (const fp of folderPaths) {
        const proj = await window.piDesktop?.addProject(fp);
        if (proj) {
          added.push(proj.name);
          lastProjectId = proj.id;
        }
      }
      if (added.length === 0) return;
      await refreshStore();
      if (isDraftNewChat && lastProjectId) {
        setDraftProjectId(lastProjectId);
      }
      showToast(
        added.length === 1
          ? `已通过拖放添加项目：${added[0]}`
          : `已通过拖放添加 ${added.length} 个项目：${added.join('、')}`
      );
    },
    [isDraftNewChat, refreshStore, showToast]
  );

  const handleCreateThread = useCallback(
    async (projectId?: string) => {
      if (!projectId) {
        handleStartNewChat();
        return;
      }
      if (missingProjectIdsRef.current.has(projectId)) {
        showToast('该项目的本地文件夹已被删除或移动，请先右键选择「更改项目目录…」');
        return;
      }
      handleStartNewChat(projectId);
    },
    [handleStartNewChat, showToast]
  );

  const startResizeLeft = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidebarWidth;
      setResizingPane('left');
      document.body.style.cursor = 'col-resize';

      const onMove = (ev: MouseEvent) => {
        const next = Math.min(480, Math.max(200, startW + (ev.clientX - startX)));
        setSidebarWidth(next);
      };
      const onUp = (ev: MouseEvent) => {
        const finalW = Math.min(480, Math.max(200, startW + (ev.clientX - startX)));
        localStorage.setItem('pi-desk:sidebar-width', String(finalW));
        setResizingPane(null);
        document.body.style.cursor = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [sidebarWidth]
  );

  const startResizeRight = useCallback(
    (e: React.MouseEvent, startedExpanded = false) => {
      e.preventDefault();
      const startX = e.clientX;
      const containerWidth = mainCanvasRef.current?.getBoundingClientRect().width ?? 0;
      const maxSplit = computeMaxSplitWidth(containerWidth);
      const allowFullView = !sideChat;
      const preFullWidth = Math.max(MIN_RIGHT_PANEL_WIDTH, Math.min(maxSplit, rightPanelWidth));
      let currentExpanded = startedExpanded;
      let lastSplitWidth = preFullWidth;
      let detentEnteredAt: number | null = null;
      let holdTimer: number | null = null;
      let lastClientX = startX;

      const clearHoldTimer = () => {
        if (holdTimer !== null) {
          window.clearTimeout(holdTimer);
          holdTimer = null;
        }
      };

      if (!startedExpanded && preFullWidth !== rightPanelWidth) {
        setRightPanelWidth(preFullWidth);
      }
      setResizingPane('right');
      setRightResizeDetent(null);
      document.body.style.cursor = 'col-resize';

      const applyMove = (clientX: number) => {
        lastClientX = clientX;
        const now = performance.now();
        const rawWidth = preFullWidth - (clientX - startX);
        if (!startedExpanded && !currentExpanded) {
          if (rawWidth > maxSplit) {
            if (detentEnteredAt === null) detentEnteredAt = now;
          } else {
            detentEnteredAt = null;
            clearHoldTimer();
          }
        }
        const holdElapsedMs = detentEnteredAt !== null ? now - detentEnteredAt : 0;
        const step = stepRightPanelResize({
          startWidth: preFullWidth,
          deltaX: clientX - startX,
          containerWidth,
          allowFullView,
          startedExpanded,
          wasExpanded: currentExpanded,
          detentHoldElapsedMs: holdElapsedMs,
        });
        currentExpanded = step.expanded;
        setRightPanelExpanded(step.expanded);
        setRightResizeDetent(step.detentDirection);
        if (!step.expanded) {
          lastSplitWidth = step.width;
          setRightPanelWidth(step.width);
          if (
            !startedExpanded &&
            allowFullView &&
            rawWidth >= maxSplit + step.expandDetentPx &&
            detentEnteredAt !== null &&
            holdElapsedMs < FULL_VIEW_DETENT_HOLD_MS
          ) {
            if (holdTimer === null) {
              const remainingMs = Math.max(16, Math.ceil(FULL_VIEW_DETENT_HOLD_MS - holdElapsedMs));
              holdTimer = window.setTimeout(() => {
                holdTimer = null;
                applyMove(lastClientX);
              }, remainingMs);
            }
          } else {
            clearHoldTimer();
          }
        } else {
          clearHoldTimer();
        }
      };

      const onMove = (ev: MouseEvent) => applyMove(ev.clientX);
      const onUp = () => {
        clearHoldTimer();
        setResizingPane(null);
        setRightResizeDetent(null);
        document.body.style.cursor = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('blur', onUp);
        if (currentExpanded) {
          setRightPanelWidth(preFullWidth);
          localStorage.setItem('pi-desk:right-width', String(preFullWidth));
        } else {
          setRightPanelWidth(lastSplitWidth);
          localStorage.setItem('pi-desk:right-width', String(lastSplitWidth));
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('blur', onUp);
    },
    [rightPanelWidth, sideChat]
  );

  const openSettingsAt = useCallback((tab: CodexSettingsTab = 'account') => {
    setSettingsTab(tab);
    setActiveSection('settings');
    setSidebarOpen(true);
  }, []);

  const openPlugins = useCallback(() => {
    setExtensionsTab('plugins');
    setActiveSection('plugins');
    setSidebarOpen(true);
  }, []);

  const refreshSkills = useCallback(async () => { await refreshStore(); }, [refreshStore]);

  const handleTogglePinThread = useCallback(
    async (threadId: string, pinned: boolean) => {
      await window.piDesktop?.updateThread(threadId, { pinned });
      await refreshStore();
    },
    [refreshStore]
  );

  const handleRenameThread = useCallback(
    async (threadId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      await window.piDesktop?.updateThread(threadId, { title: trimmed });
      await refreshStore();
    },
    [refreshStore]
  );

  const handleForkThreadById = useCallback(
    async (threadId: string) => {
      try {
        const created = await window.piDesktop?.branchThreadToNewChat(threadId);
        if (!created) return;
        await refreshStore();
        selectThread(created.id);
      } catch (err: any) {
        showToast(`分叉失败：${err?.message || String(err)}`);
      }
    },
    [refreshStore, selectThread, showToast]
  );

  const handleArchiveThreadById = useCallback(
    async (threadId: string) => {
      await window.piDesktop?.archiveThread(threadId);
      const next = await refreshStore();
      if (activeThreadId === threadId) {
        setActiveThreadId(next?.threads.find((t) => !t.archived)?.id ?? null);
      }
      showToast('已归档聊天，可在「设置 → 已归档的聊天」中随时恢复');
    },
    [activeThreadId, refreshStore, showToast]
  );

  const handleUnarchiveThreadById = useCallback(
    async (threadId: string) => {
      await window.piDesktop?.unarchiveThread(threadId);
      await refreshStore();
      showToast('已取消归档并恢复到项目列表');
    },
    [refreshStore, showToast]
  );

  const handleOpenArchivedThreadById = useCallback(
    async (threadId: string) => {
      await window.piDesktop?.unarchiveThread(threadId);
      await refreshStore();
      selectThread(threadId);
      showToast('已恢复并打开该聊天');
    },
    [refreshStore, selectThread, showToast]
  );

  const handleRemoveThreadById = useCallback(
    async (threadId: string) => {
      await window.piDesktop?.removeThread(threadId);
      const next = await refreshStore();
      if (activeThreadId === threadId) {
        setActiveThreadId(next?.threads.find((t) => !t.archived)?.id ?? null);
      }
    },
    [activeThreadId, refreshStore]
  );

  // Global keyboard shortcuts (Ctrl+Shift+S etc.)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const targetEl = e.target as HTMLElement | null;
      const isEditable =
        targetEl?.tagName === 'INPUT' ||
        targetEl?.tagName === 'TEXTAREA' ||
        Boolean(targetEl?.isContentEditable);

      if (mod && e.altKey && !e.shiftKey && key === 'g') {
        if (activeThreadId && !isDraftNewChat) {
          e.preventDefault();
          setActiveSection('chat');
          setSidebarOpen(true);
          setRenameRequest({ threadId: activeThreadId, nonce: Date.now() });
        }
      } else if (mod && e.altKey && !e.shiftKey && key === 'f') {
        if (activeThreadId && !isDraftNewChat) {
          e.preventDefault();
          handleForkThreadById(activeThreadId);
        }
      } else if (mod && e.shiftKey && !e.altKey && key === 'a') {
        if (!isEditable && activeThreadId && !isDraftNewChat) {
          e.preventDefault();
          void handleArchiveThreadById(activeThreadId);
        }
      } else if (mod && e.shiftKey && key === 's') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && e.shiftKey && key === 'e') {
        e.preventDefault();
        setRightPanelOpen((v) => {
          if (!v) setRightPanelTab('newtab');
          else setRightPanelExpanded(false);
          return !v;
        });
      } else if (mod && e.shiftKey && key === 'f') {
        e.preventDefault();
        setActiveSection('chat');
        if (!rightPanelOpen) {
          setRightPanelTab('newtab');
          setRightPanelOpen(true);
          setRightPanelExpanded(true);
        } else {
          setRightPanelExpanded((v) => !v);
        }
      } else if (mod && !e.shiftKey && !e.altKey && key === 'k') {
        e.preventDefault();
        setActiveSection('chat');
        setSidebarOpen(true);
        setSidebarSearchRequested(true);
      } else if (mod && !e.shiftKey && !e.altKey && key === 'n') {
        e.preventDefault();
        handleStartNewChat();
      } else if (mod && !e.shiftKey && !e.altKey && key === 'o') {
        e.preventDefault();
        handleOpenCreateProjectModal();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        openSettingsAt('account');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeThreadId,
    isDraftNewChat,
    handleForkThreadById,
    handleArchiveThreadById,
    handleRemoveThreadById,
    handleStartNewChat,
    handleOpenCreateProjectModal,
    openSettingsAt,
    rightPanelOpen,
  ]);

  const modelSupportsNativeMedia = (
    model: PiModel | null | undefined,
    kind: MediaModelKind
  ): boolean => {
    if (!model) return false;
    const raw = model as any;
    const outputs: string[] = Array.isArray(raw.output)
      ? raw.output
      : Array.isArray(raw.modalities)
        ? raw.modalities
        : [];
    if (outputs.some((o) => String(o).toLowerCase() === kind)) return true;

    const hay = `${model.provider || ''} ${model.id || ''} ${model.name || ''}`.toLowerCase();
    if (kind === 'image') {
      return /(?:^|[^a-z])(?:gpt-image|gemini-(?:2\.0-flash-exp|2\.5-flash-image|3[^\s]*image)|nano-banana|imagen|dall-?e|flux|seedream|cogview|wanx|qwen-image|minimax-h3-image)(?:[^a-z]|$)/i.test(
        hay
      );
    }
    return /(?:^|[^a-z])(?:veo|sora|kling|hailuo|seedance|vidu|cogvideo|runway|video-generation|t2v|i2v)(?:[^a-z]|$)/i.test(
      hay
    );
  };

  const parseMediaDirective = (
    rawText: string,
    override?: MediaSendOverride
  ): {
    kind: MediaModelKind;
    prompt: string;
    modelConfigId?: string;
    aspectRatio?: string;
    duration?: number;
  } | null => {
    const match = rawText.match(/(?:^|\s)@(image|video)(?::([^\s]+))?(?=\s|$)/i);
    if (override || match) {
      const kind = override?.kind ?? (match![1].toLowerCase() as MediaModelKind);
      const tokenSlug = match?.[2]?.trim() || '';
      const prompt = match
        ? `${rawText.slice(0, match.index ?? 0)} ${rawText.slice((match.index ?? 0) + match[0].length)}`
            .replace(/\s+/g, ' ')
            .trim()
        : rawText.trim();
      const list = (store?.settings.mediaModels ?? []).filter((m) => m.kind === kind);
      const slugMatch = tokenSlug
        ? list.find((m) => {
            const t = tokenSlug.toLowerCase();
            return (
              m.id.toLowerCase() === t ||
              m.modelId.toLowerCase() === t ||
              m.name.toLowerCase().replace(/\s+/g, '-') === t ||
              m.name.toLowerCase() === t
            );
          })
        : undefined;
      const modelConfigId = override?.modelConfigId || slugMatch?.id;
      return {
        kind,
        prompt,
        modelConfigId,
        aspectRatio: override?.aspectRatio,
        duration: override?.duration,
      };
    }

    // Natural-language fallback when user didn't type @image / @video:
    // 1. Only auto-route for Pi CLI (`pi-rpc`). External CLIs (Codex, Antigravity, Claude, etc.)
    //    handle image/video generation through their own native CLI capabilities.
    // 2. Models with a known media output capability can handle direct requests natively.
    if (store?.settings.autoDetectMediaIntent === false) return null;
    if (/(问答|先问我|先.{0,8}(?:提问|问几个问题)|ask me (?:first|questions)|ask .* before (?:making|generating|creating))/i.test(rawText)) {
      return null;
    }
    const effectiveEngine =
      isDraftNewChat || !activeThread ? draftEngine : (activeThread.engine ?? 'pi');
    const engineCfg = store?.settings.cliProviders?.find((p) => p.id === effectiveEngine);
    const isPiEngine = engineCfg
      ? engineCfg.protocol === 'pi-rpc'
      : effectiveEngine === 'pi';
    if (!isPiEngine) return null;

    const activeChatModel =
      isDraftNewChat || !activeThreadId
        ? draftModel
        : runtimes[activeThreadId]?.currentModel ?? null;

    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith('/') || trimmed.length > 400) return null;
    // Never hijack coding, debugging, explanation, or inspection prompts
    if (
      /(代码|函数|脚本|组件|报错|bug|接口|api|文档|原理|怎么|为什么|解释|分析|识别|提取|ocr|转文字|写一个.*程序|实现.*功能)/i.test(
        trimmed
      )
    ) {
      return null;
    }

    const mediaModels = store?.settings.mediaModels ?? [];
    const hasVideoModel = mediaModels.some((m) => m.kind === 'video');
    const hasImageModel = mediaModels.some((m) => m.kind === 'image');

    if (
      hasVideoModel &&
      !modelSupportsNativeMedia(activeChatModel, 'video') &&
      /^(?:请|帮我|给我|麻烦|能不能|可以)?(?:生成|制作|做|拍|创作|把这[张幅]图(?:改|变|做|转)成)(?:一[段个条部])?[\s\S]{0,60}视频/i.test(
        trimmed
      )
    ) {
      return {
        kind: 'video',
        prompt: trimmed,
        modelConfigId: store?.settings.defaultVideoModelId,
      };
    }

    if (
      hasImageModel &&
      !modelSupportsNativeMedia(activeChatModel, 'image') &&
      (/^(?:请|帮我|给我|麻烦|能不能|可以)?(?:画|绘制|生图|画图|出图|生成|做|制作|创作)(?:一[张幅个套])?(?:[^\n]{0,40})(?:图|图片|照片|海报|插画|壁纸|头像|logo|贺报|封面|配图|漫画|素描|油画)/i.test(
        trimmed
      ) ||
        /^(?:请|帮我|给我|麻烦)?(?:画一[张幅只个条座]|生图[:：\s]|画图[:：\s])/i.test(trimmed) ||
        /^(?:请|帮我|给我|麻烦)?(?:把|将)这[张幅]图(?:改|变|换|转|修|P|p)/i.test(trimmed))
    ) {
      return {
        kind: 'image',
        prompt: trimmed,
        modelConfigId: store?.settings.defaultImageModelId,
      };
    }

    return null;
  };

  const executeMediaGenerationInThread = async (
    threadId: string,
    rawUserText: string,
    attachments: AttachmentItem[],
    directive: {
      kind: MediaModelKind;
      prompt: string;
      modelConfigId?: string;
      aspectRatio?: string;
      duration?: number;
    }
  ) => {
    const refImages = attachments
      .filter((a) => a.kind === 'image' && a.base64)
      .map((a) => ({ data: a.base64!, mimeType: a.mimeType || 'image/png' }));

    const list = (store?.settings.mediaModels ?? []).filter((m) => m.kind === directive.kind);
    const defaultId =
      directive.kind === 'image'
        ? store?.settings.defaultImageModelId
        : store?.settings.defaultVideoModelId;
    const chosenModel =
      (directive.modelConfigId ? list.find((m) => m.id === directive.modelConfigId) : undefined) ||
      (defaultId ? list.find((m) => m.id === defaultId) : undefined) ||
      list[0];

    const now = Date.now();
    const userMsg: UIMessage = {
      id: `user_${now}`,
      role: 'user',
      text: rawUserText,
      images: refImages.map((img) => ({ data: img.data, mimeType: img.mimeType })),
      timestamp: now,
    };
    const asstId = `media_${now + 1}`;
    const toolId = `media_tool_${now + 1}`;
    const toolName = directive.kind === 'image' ? 'generate_image' : 'generate_video';
    const placeholderMsg: UIMessage = {
      id: asstId,
      role: 'assistant',
      text: '',
      timestamp: now + 1,
      isStreaming: true,
      modelLabel: chosenModel?.name,
      mediaProgress: {
        kind: directive.kind,
        percent: 8,
        modelName: chosenModel?.name,
        message:
          directive.kind === 'image'
            ? `正在调用 ${chosenModel?.name || '生图模型'} 生成图片…`
            : `正在调用 ${chosenModel?.name || '生视频模型'} 生成视频…`,
      },
      tools: [
        {
          id: toolId,
          name: toolName,
          args: { model: chosenModel?.modelId, prompt: directive.prompt },
          status: 'running',
        },
      ],
    };

    setRuntimes((prev) => {
      const cur = prev[threadId] ?? createEmptyRuntimeData();
      return {
        ...prev,
        [threadId]: {
          ...cur,
          messages: [...cur.messages, userMsg, placeholderMsg],
          isStreaming: true,
          runStartedAt: now,
          telemetry: startTelemetry(now, cur.telemetry),
        },
      };
    });

    try {
      const res = await window.piDesktop?.generateMedia({
        threadId,
        kind: directive.kind,
        modelConfigId: directive.modelConfigId,
        prompt: directive.prompt,
        rawUserText,
        aspectRatio: directive.aspectRatio,
        duration: directive.duration,
        referenceImages: refImages,
      });

      setRuntimes((prev) => {
        const cur = prev[threadId] ?? createEmptyRuntimeData();
        const messages = cur.messages.map((m) => {
          if (m.id !== asstId) return m;
          if (res?.ok) {
            const outImages = res.assets
              .filter((a) => a.kind === 'image' && a.base64)
              .map((a) => ({
                data: a.base64!,
                mimeType: a.mimeType,
                filePath: a.filePath,
                name: a.fileName,
              }));
            const outVideos = res.assets
              .filter((a) => a.kind === 'video')
              .map((a) => ({
                filePath: a.filePath,
                fileName: a.fileName,
                mimeType: a.mimeType,
              }));
            return {
              ...m,
              text: res.text,
              images: outImages.length > 0 ? outImages : undefined,
              videos: outVideos.length > 0 ? outVideos : undefined,
              isStreaming: false,
              mediaProgress: undefined,
              durationMs: res.latencyMs,
              modelLabel: res.modelName,
              tools: [
                {
                  id: toolId,
                  name: toolName,
                  args: { model: res.modelId, prompt: directive.prompt },
                  status: 'done' as const,
                  output: res.assets.map((a) => a.filePath).join('\n'),
                  durationMs: res.latencyMs,
                },
              ],
            };
          }
          return {
            ...m,
            text: '',
            isStreaming: false,
            isError: true,
            errorMessage: res?.error || '生成失败',
            mediaProgress: undefined,
            durationMs: res?.latencyMs,
            tools: [
              {
                id: toolId,
                name: toolName,
                args: { model: chosenModel?.modelId, prompt: directive.prompt },
                status: 'error' as const,
                output: res?.error || '生成失败',
              },
            ],
          };
        });
        return {
          ...prev,
          [threadId]: {
            ...cur,
            messages,
            isStreaming: false,
            runStartedAt: undefined,
            telemetry: settleTelemetry(Date.now(), cur.telemetry),
          },
        };
      });

      if (!res?.ok && res?.error) {
        showToast(`生成失败：${res.error}`);
      }
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      showToast(`生成失败：${errMsg}`);
      setRuntimes((prev) => {
        const cur = prev[threadId] ?? createEmptyRuntimeData();
        const messages = cur.messages.map((m) =>
          m.id === asstId
            ? {
                ...m,
                isStreaming: false,
                isError: true,
                errorMessage: errMsg,
                mediaProgress: undefined,
              }
            : m
        );
        return {
          ...prev,
          [threadId]: {
            ...cur,
            messages,
            isStreaming: false,
            runStartedAt: undefined,
            telemetry: settleTelemetry(Date.now(), cur.telemetry),
          },
        };
      });
    }
  };

  const sendThreadPrompt = async (
    threadId: string,
    fullMessage: string,
    images: Array<{ type: string; data: string; mimeType: string }>,
    streamingBehavior?: 'steer' | 'followUp',
    startFresh?: {
      engine: AgentEngine;
      pending: { cancelled: boolean };
      preference?: ChatPreference;
      title?: string;
    },
  ) => {
    // Optimistically append user message
    const userMsg: UIMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      text: fullMessage,
      images: images.map((img) => ({ data: img.data, mimeType: img.mimeType })),
      timestamp: Date.now(),
    };

    setRuntimes((prev) => {
      const cur = prev[threadId] ?? createEmptyRuntimeData();
      return {
        ...prev,
        [threadId]: {
          ...cur,
          messages: [...cur.messages, userMsg],
          isStreaming: true,
          runStartedAt: cur.isStreaming ? cur.runStartedAt ?? userMsg.timestamp : userMsg.timestamp,
          preparingPrompt: Boolean(startFresh),
          telemetry: cur.isStreaming ? cur.telemetry : startTelemetry(userMsg.timestamp, cur.telemetry),
        },
      };
    });

    try {
      const cmd: Record<string, any> = {
        type: 'prompt',
        message: fullMessage,
      };
      if (images.length > 0) cmd.images = images;
      if (streamingBehavior) cmd.streamingBehavior = streamingBehavior;
      const send = () => window.piDesktop?.rpcCommand(threadId, cmd, 30_000);
      if (!startFresh) {
        await send();
        return;
      }
      const { pending, engine, preference, title } = startFresh;
      await sendPreparedPrompt(pending, async () => {
        await window.piDesktop?.connectThread(threadId);
        if (!pending.cancelled && (preference?.model || preference?.thinkingLevel)) {
          return readThreadModelState(threadId, preference);
        }
      }, () => {
        setRuntimes((prev) => ({ ...prev, [threadId]: { ...prev[threadId], preparingPrompt: false } }));
        startingFirstPrompts.current.delete(threadId);
        return send();
      }, (modelState) => {
        void hydrateThread(threadId, false, engine, { connected: true, modelState });
        if (title && !pending.cancelled) {
          void window.piDesktop?.rpcCommand(threadId, { type: 'set_session_name', name: title }).catch(() => {});
        }
      });
    } catch (err: any) {
      if (startFresh?.pending.cancelled) return;
      const reason = String(err?.message || err).replace(/^Error invoking remote method 'pi:rpc': (?:Error: )?/, '');
      showToast(reason);
      setRuntimes((prev) => {
        const cur = prev[threadId] ?? createEmptyRuntimeData();
        return {
          ...prev,
          [threadId]: {
            ...cur,
            isStreaming: false,
            isCompacting: false,
            runStartedAt: undefined,
            preparingPrompt: false,
            telemetry: settleTelemetry(Date.now(), cur.telemetry),
            messages: [
              ...cur.messages,
              {
                id: `err_${Date.now()}`,
                role: 'assistant',
                text: '',
                isError: true,
                errorMessage: reason,
                timestamp: Date.now(),
              },
            ],
          },
        };
      });
    }
  };

  const handleSend = (
    text: string,
    attachments: AttachmentItem[],
    streamingBehavior?: 'steer' | 'followUp',
    mediaOverride?: MediaSendOverride
  ): boolean | Promise<void> => {
    if (!isDraftNewChat && activeThreadId && startingFirstPrompts.current.has(activeThreadId)) return false;

    const parsedSlash = parseBuiltinSlashCommand(text);
    if (parsedSlash) {
      if (parsedSlash.kind === 'btw') {
        openSideChat('', parsedSlash.arg || undefined);
        return true;
      }
      if (parsedSlash.kind === 'compact') {
        if (activeThreadId) void handleCompact();
        else showToast('请先进入一个对话再压缩上下文');
        return true;
      }
      if (parsedSlash.kind === 'review') {
        void handleOpenCodeReview(parsedSlash.arg);
        return true;
      }
      if (parsedSlash.kind === 'schedule-view') {
        setActiveSection('automations');
        showToast('已打开自动化计划，也可输入 /schedule + 任务说明让助手直接创建');
        return true;
      }
      if (parsedSlash.enableAgentTeam && !store?.settings.agentTeamEnabled) {
        setStore((prev) =>
          prev
            ? { ...prev, settings: { ...prev.settings, agentTeamEnabled: true } }
            : prev
        );
        void window.piDesktop?.updateSettings({ agentTeamEnabled: true });
        showToast('已为 /teamwork 自动开启智能体团队协作');
      }
    }

    const effectiveText = parsedSlash?.expandedPrompt ?? text;
    const resolvedEffectiveText = resolveThreadMentionsInPrompt(effectiveText, store?.threads ?? []);
    const pendingComments = diffCommentsByThread[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS;
    const combinedUserText = pendingComments.length > 0
      ? formatDiffCommentsForPrompt(pendingComments, resolvedEffectiveText)
      : resolvedEffectiveText;
    const mediaDirective = parseMediaDirective(text, mediaOverride);
    if (isDraftNewChat || !activeThreadId || !activeThread) {
      if (creatingDraftRequest.current) return false;
      const targetProjId =
        draftProjectId ??
        (store?.projects.length === 1
          ? store.projects[0].id
          : (store?.projects.length ?? 0) === 0
            ? STANDALONE_CONVERSATIONS_PROJECT_ID
            : null);
      if (!targetProjId) {
        setProjectPickerOpenSignal((n) => n + 1);
        showToast('请先在上方选择「独立对话」或一个本地项目');
        return false;
      }
      if (missingProjectIdsRef.current.has(targetProjId)) {
        showToast('该项目的本地文件夹已被删除或移动，请先更换目录或选择其他项目');
        return false;
      }

      const request = Symbol();
      creatingDraftRequest.current = request;
      if (pendingComments.length > 0) {
        setDiffCommentsByThread((prev) => ({ ...prev, [attachmentDraftKey]: EMPTY_DIFF_COMMENTS }));
      }
      return (async () => {
        const autoTitle =
          (text.trim() || combinedUserText).replace(/\s+/g, ' ').slice(0, 34) || '新对话';
        let created: ThreadItem;
        try {
          const thread = await window.piDesktop?.createThread(targetProjId, autoTitle, draftPermissionMode, draftEngine);
          if (!thread) throw new Error('无法创建会话');
          created = thread;
        } catch (err: any) {
          if (creatingDraftRequest.current === request) {
            creatingDraftRequest.current = null;
            setDraftNewChatText((current) => current || text);
            setAttachmentsByThread((prev) => prev['']?.length ? prev : { ...prev, '': attachments });
            if (pendingComments.length > 0) {
              setDiffCommentsByThread((prev) => prev['']?.length ? prev : { ...prev, '': pendingComments });
            }
          }
          showToast(`发送失败：${err?.message || String(err)}`);
          return;
        }

        if (draftBrowserTarget) {
          await window.piDesktop?.selectBrowserTarget(created.id, draftBrowserTarget.id, draftBrowserTarget.url)
            .catch(() => showToast('浏览器标签页已切换或断开，请在聊天中重新选择。'));
          setDraftBrowserTarget((current) => current === draftBrowserTarget ? null : current);
        }

        // Publish the new thread and its first message in the same render, before starting the CLI.
        setStore((prev) => prev && !prev.threads.some((thread) => thread.id === created.id)
          ? {
              ...prev,
              threads: [created, ...prev.threads],
              projects: prev.projects.map((project) => project.id === created.projectId
                ? { ...project, updatedAt: Math.max(project.updatedAt, created.updatedAt) }
                : project),
            }
          : prev);
        const openCreatedThread = () => {
          if (creatingDraftRequest.current === request) selectThread(created.id);
        };

        const preference = draftPreference;
        if (mediaDirective) {
          const generation = executeMediaGenerationInThread(created.id, text.trim(), attachments, mediaDirective);
          startingFirstPrompts.current.set(created.id, { cancelled: false, media: true });
          const hydration = hydrateThread(created.id, false, created.engine ?? 'pi', { preference })
            .finally(() => { startingFirstPrompts.current.delete(created.id); });
          openCreatedThread();
          await Promise.all([generation, hydration]);
          return;
        }

        const fileRefs = attachments
          .filter((a) => a.kind === 'file' && a.path)
          .map((a) => `@${a.path}`)
          .join(' ');
        const fullMessage = [fileRefs, combinedUserText].filter(Boolean).join('\n').trim();
        const images = attachments
          .filter((a) => a.kind === 'image' && a.base64)
          .map((a) => ({ type: 'image', data: a.base64!, mimeType: a.mimeType || 'image/png' }));

        const pending = { cancelled: false };
        startingFirstPrompts.current.set(created.id, pending);
        try {
          const sent = sendThreadPrompt(created.id, fullMessage, images, undefined, {
            engine: created.engine ?? 'pi', pending, preference, title: autoTitle,
          });
          openCreatedThread();
          await sent;
        } finally {
          startingFirstPrompts.current.delete(created.id);
        }
      })();
    }

    if (pendingComments.length > 0) {
      setDiffCommentsByThread((prev) => ({ ...prev, [attachmentDraftKey]: EMPTY_DIFF_COMMENTS }));
    }
    return (async () => {
      const fileRefs = attachments
        .filter((a) => a.kind === 'file' && a.path)
        .map((a) => `@${a.path}`)
        .join(' ');
      const fullMessage = [fileRefs, combinedUserText].filter(Boolean).join('\n').trim();
      const images = attachments
        .filter((a) => a.kind === 'image' && a.base64)
        .map((a) => ({ type: 'image', data: a.base64!, mimeType: a.mimeType || 'image/png' }));

      const sent = mediaDirective
        ? executeMediaGenerationInThread(activeThreadId, fullMessage, attachments, mediaDirective)
        : sendThreadPrompt(activeThreadId, fullMessage, images, streamingBehavior);

      if (activeThread.title === '新对话' && (text.trim() || pendingComments.length > 0) && !streamingBehavior) {
        const autoTitle =
          (text.trim() || combinedUserText).replace(/\s+/g, ' ').slice(0, 34) || '新对话';
        void window.piDesktop?.updateThread(activeThread.id, { title: autoTitle })
          .then(() => {
            void refreshStore();
            return window.piDesktop?.rpcCommand(activeThread.id, { type: 'set_session_name', name: autoTitle });
          })
          .catch(() => {});
      }
      await sent;
    })();
  };

  const handleSendDiffComments = (subset?: DiffReviewComment[]) => {
    const targetComments = subset ?? currentDiffComments;
    if (targetComments.length === 0) return;
    const sentIds = new Set(targetComments.map((c) => c.id));
    setDiffCommentsByThread((prev) => ({
      ...prev,
      [attachmentDraftKey]: (prev[attachmentDraftKey] ?? EMPTY_DIFF_COMMENTS).filter(
        (c) => !sentIds.has(c.id)
      ),
    }));
    const prompt = formatDiffCommentsForPrompt(targetComments);
    if (!isDraftNewChat && activeThreadId && activeThread) {
      const behavior = runtimes[activeThreadId]?.isStreaming ? 'steer' : undefined;
      void sendThreadPrompt(activeThreadId, prompt, [], behavior);
      return;
    }
    void handleSend(prompt, []);
  };

  const addQuoteToChat = (text: string) => {
    const quote = text.split('\n').map((line) => `> ${line}`).join('\n');
    const append = (draft: string) => `${draft.trimEnd()}${draft.trim() ? '\n\n' : ''}${quote}\n\n`;
    if (isDraftNewChat) setDraftNewChatText(append);
    else if (activeThreadId) setDraftByThread((previous) => ({ ...previous, [activeThreadId]: append(previous[activeThreadId] ?? '') }));
    setComposerFocusSignal((value) => value + 1);
  };

  const openSideChat = (text: string, initialQuestion?: string) => {
    const engine = activeThread?.engine ?? draftEngine;
    const model = activeThreadId ? runtimes[activeThreadId]?.currentModel : null;
    setRightPanelExpanded(false);
    const nextChat = {
      id: ++sideChatId.current,
      quote: text,
      engine,
      preference: model ? { model: { provider: model.provider, id: model.id } } : recentChatPreferences.byEngine[engine],
    };
    setSideChat(nextChat);
    if (initialQuestion?.trim()) {
      void sendSideChat(nextChat, initialQuestion.trim());
    }
  };

  const sendSideChat = async (chat: NonNullable<typeof sideChat>, question: string) => {
    if (chat.threadId) {
      await sendThreadPrompt(chat.threadId, question, []);
      return;
    }
    const title = `侧边问答 · ${question.replace(/\s+/g, ' ').slice(0, 30)}`;
    const thread = await window.piDesktop?.createThread(STANDALONE_CONVERSATIONS_PROJECT_ID, title, 'readonly', chat.engine);
    if (!thread) throw new Error('无法创建侧边聊天，请重试。');
    const pending = { cancelled: false };
    startingFirstPrompts.current.set(thread.id, pending);
    setStore((previous) => previous && !previous.threads.some((item) => item.id === thread.id)
      ? { ...previous, threads: [thread, ...previous.threads] } : previous);
    setSideChat((previous) => previous?.id === chat.id ? { ...previous, threadId: thread.id } : previous);
    const trimmedQuote = chat.quote.trim();
    const firstPrompt = trimmedQuote
      ? `${trimmedQuote.split('\n').map((line) => `> ${line}`).join('\n')}\n\n${question}`
      : question;
    try {
      await sendThreadPrompt(thread.id, firstPrompt, [], undefined, {
        engine: thread.engine ?? chat.engine, pending, preference: chat.preference, title,
      });
    } finally {
      startingFirstPrompts.current.delete(thread.id);
    }
  };

  const copyChatText = (text: string) => {
    void navigator.clipboard.writeText(text)
      .then(() => showToast('已复制到剪贴板'))
      .catch(() => showToast('复制失败，请重试'));
  };

  const handleOpenCodeReview = async (instructions: string) => {
    if (!reviewProject || !window.piDesktop) {
      showToast('请先选择要审查的 Git 项目');
      return;
    }
    if (!reviewProject.gitEnabled) {
      showToast('请先右键点击项目，选择「启用 Git」');
      return;
    }
    if (reviewSourceThread?.codeReview) {
      showToast('请从项目的普通聊天发起新的审查');
      return;
    }
    const requestId = ++codeReviewRequest.current;
    const sourceThreadId = reviewSourceThread?.id;
    const records = sourceThreadId ? turnChangesByThread[sourceThreadId] ?? [] : [];
    const selectedRecord = reviewSelection?.threadId === sourceThreadId ? reviewSelection?.recordId : undefined;
    const recordId = records.find((record) => record.id === selectedRecord)?.id ?? records.at(-1)?.id;
    try {
      const refs = await window.piDesktop.getCodeReviewRefs(reviewProject.id);
      if (requestId !== codeReviewRequest.current || reviewContextRef.current !== reviewContext) return;
      setCodeReviewFlow({
        projectId: reviewProject.id,
        projectPath: reviewProject.path,
        sourceThreadId,
        engine: reviewSourceThread?.engine ?? (sourceThreadId ? 'pi' : draftEngine),
        instructions,
        recordId,
        refs,
        phase: 'scope',
        request: reviewQuestion('选择要审查的范围', [
          { label: reviewScopeLabels.worktree, description: '包括暂存、未暂存和未跟踪文件' },
          ...(refs.hasHead ? [
            { label: reviewScopeLabels.base, description: '审查当前分支相对于共同祖先的变更' },
            { label: reviewScopeLabels.commit, description: '审查一个 Git 提交引入的变更' },
          ] : []),
          ...(recordId ? [{ label: reviewScopeLabels.turn, description: selectedRecord === recordId ? '使用「查看变更」中选定的快照' : '使用当前会话最近一轮的变更快照' }] : []),
        ]),
      });
    } catch (err) {
      if (requestId === codeReviewRequest.current && reviewContextRef.current === reviewContext) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleToggleProjectGit = async (projectId: string, enabled: boolean) => {
    if (!window.piDesktop || pendingGitProjects.has(projectId)) return;
    setPendingGitProjects((previous) => new Set(previous).add(projectId));
    try {
      const updated = await window.piDesktop.setProjectGitEnabled(projectId, enabled);
      if (!updated || Boolean(updated.gitEnabled) !== enabled) return;
      setStore((previous) => previous && ({
        ...previous,
        projects: previous.projects.map((project) => project.id === projectId && project.path === updated.path
          ? { ...project, gitEnabled: updated.gitEnabled, updatedAt: updated.updatedAt }
          : project),
      }));
      if (!enabled) {
        setCodeReviewFlow((previous) => previous?.projectId === projectId ? null : previous);
        if (reviewProject?.id === projectId) codeReviewRequest.current += 1;
      }
      showToast(`${updated.name} ${enabled ? '已启用 Git' : '已停用 Git'}`);
    } catch (err) {
      showToast(`Git 设置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPendingGitProjects((previous) => {
        const next = new Set(previous);
        next.delete(projectId);
        return next;
      });
    }
  };

  const handleStartCodeReview = async (flow: CodeReviewFlow, target: CodeReviewTarget) => {
    if (!window.piDesktop) return;
    const context = JSON.stringify([flow.projectId, flow.projectPath, flow.sourceThreadId]);
    try {
      const { thread, prompt } = await window.piDesktop.prepareCodeReview(flow.projectId, flow.sourceThreadId, flow.engine, target, flow.instructions);
      const pending = { cancelled: false };
      startingFirstPrompts.current.set(thread.id, pending);
      try {
        setStore((previous) => previous && !previous.threads.some((item) => item.id === thread.id)
          ? { ...previous, threads: [thread, ...previous.threads] }
          : previous);
        if (reviewContextRef.current === context) selectThread(thread.id);
        await sendThreadPrompt(thread.id, prompt, [], undefined, { engine: thread.engine ?? 'pi', pending });
      } finally {
        startingFirstPrompts.current.delete(thread.id);
      }
    } catch (err) {
      showToast(`无法开始 AI 审查：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const abortThread = async (threadId: string | null) => {
    if (!threadId) return;
    const pendingPrompt = startingFirstPrompts.current.get(threadId);
    if (pendingPrompt?.media) {
      await window.piDesktop?.cancelMediaGeneration(threadId).catch(() => {});
      showToast('已请求中止当前运行');
      return;
    }
    if (pendingPrompt) {
      pendingPrompt.cancelled = true;
      setRuntimes((prev) => {
        const current = prev[threadId];
        if (!current) return prev;
        return {
          ...prev,
          [threadId]: {
            ...current,
            isStreaming: false,
            runStartedAt: undefined,
            preparingPrompt: false,
            telemetry: settleTelemetry(Date.now(), current.telemetry),
          },
        };
      });
      showToast('已取消发送');
      return;
    }
    await window.piDesktop?.cancelMediaGeneration(threadId).catch(() => {});
    await window.piDesktop?.rpcCommand(threadId, { type: 'clear_queue' }).catch(() => {});
    await window.piDesktop?.rpcCommand(threadId, { type: 'abort' }).catch(() => {});
    showToast('已请求中止当前运行');
  };
  const handleAbort = () => abortThread(activeThreadId);

  const handleClearQueue = async () => {
    if (!activeThreadId) return;
    await window.piDesktop?.rpcCommand(activeThreadId, { type: 'clear_queue' }).catch(() => {});
    showToast('已清空待执行队列');
  };

  const handleSelectModel = async (provider: string, modelId: string) => {
    const chosen = { provider, id: modelId };
    if (isDraftNewChat || !activeThreadId) {
      rememberChatPreference(draftEngine, { model: chosen, thinkingLevel: sameChatModel(chosen, draftPreference?.model) ? draftPreference?.thinkingLevel : undefined });
      return;
    }
    const engine = activeThread?.engine ?? 'pi';
    try {
      const model = await window.piDesktop?.rpcCommand(activeThreadId, {
        type: 'set_model',
        provider,
        modelId,
      });
      const [stateRes, levelsRes, statsRes] = await Promise.all([
        window.piDesktop?.rpcCommand(activeThreadId, { type: 'get_state' }).catch(() => null),
        window.piDesktop
          ?.rpcCommand(activeThreadId, { type: 'get_available_thinking_levels' })
          .catch(() => null),
        engine === 'pi' ? window.piDesktop?.rpcCommand(activeThreadId, { type: 'get_session_stats' }).catch(() => null) : null,
      ]);
      setRuntimes((prev) => {
        const cur = prev[activeThreadId] ?? createEmptyRuntimeData();
        const nextModel = stateRes?.model ?? model ?? cur.currentModel;
        const matchedMeta = nextModel
          ? cur.availableModels.find(
              (m) => m.provider === nextModel.provider && m.id === nextModel.id
            )
          : null;
        const supportsReasoning = Boolean(nextModel?.reasoning || matchedMeta?.reasoning);
        const rawLevels: string[] | undefined = Array.isArray(levelsRes?.levels)
          ? levelsRes.levels
          : undefined;
        const resolvedLevels =
          rawLevels?.length
            ? rawLevels
            : supportsReasoning
              ? ['off', 'minimal', 'low', 'medium', 'high']
              : ['off'];
        return {
          ...prev,
          [activeThreadId]: {
            ...cur,
            currentModel: nextModel,
            stats: statsRes ?? cur.stats,
            thinkingLevel: stateRes?.thinkingLevel ?? cur.thinkingLevel,
            availableThinkingLevels: resolvedLevels,
          },
        };
      });
      if (sameChatModel(stateRes?.model ?? model, chosen)) {
        rememberChatPreference(engine, {
          model: chosen,
          ...(stateRes?.thinkingLevel ? { thinkingLevel: stateRes.thinkingLevel } : {}),
        });
      }
      showToast(`已切换模型：${model?.name || modelId}`);
    } catch (err: any) {
      showToast(`切换模型失败：${err?.message || String(err)}`);
    }
  };

  const handleSelectThinking = async (level: string) => {
    if (isDraftNewChat || !activeThreadId) {
      rememberChatPreference(draftEngine, {
        thinkingLevel: level,
        ...(draftModel ? { model: { provider: draftModel.provider, id: draftModel.id } } : {}),
      });
      return;
    }
    const engine = activeThread?.engine ?? 'pi';
    try {
      await window.piDesktop?.rpcCommand(activeThreadId, {
        type: 'set_thinking_level',
        level,
      });
      const stateRes = await window.piDesktop
        ?.rpcCommand(activeThreadId, { type: 'get_state' })
        .catch(() => null);
      setRuntimes((prev) => {
        const cur = prev[activeThreadId] ?? createEmptyRuntimeData();
        return {
          ...prev,
          [activeThreadId]: {
            ...cur,
            thinkingLevel: stateRes?.thinkingLevel ?? level,
          },
        };
      });
      const selected = stateRes?.model ?? runtimes[activeThreadId]?.currentModel;
      rememberChatPreference(engine, {
        thinkingLevel: stateRes?.thinkingLevel ?? level,
        ...(selected ? { model: { provider: selected.provider, id: selected.id } } : {}),
      });
    } catch (err: any) {
      showToast(`切换思考强度失败：${err?.message || String(err)}`);
    }
  };

  const handleCompact = async () => {
    if (!activeThreadId) return;
    showToast('正在压缩对话上下文…');
    try {
      await window.piDesktop?.rpcCommand(activeThreadId, { type: 'compact' }, 120_000);
      await hydrateThread(activeThreadId);
      showToast('上下文压缩完成');
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (/nothing to compact|session too small/i.test(msg)) {
        // Reload runtime to strip oversized image blobs in historical turns if present
        await window.piDesktop?.stopThreadRuntime(activeThreadId).catch(() => {});
        await hydrateThread(activeThreadId, true);
        showToast(
          '当前对话轮数较少（通常是单轮大图/多图占满视觉 Token），已自动清理冗余图片缓存；如需继续轻装对话可开启「新聊天」。'
        );
      } else {
        showToast(`压缩失败：${msg}`);
      }
    }
  };

  const handleFork = async (entryId: string) => {
    if (!activeThreadId) return;
    try {
      const res = await window.piDesktop?.rpcCommand(activeThreadId, {
        type: 'fork',
        entryId,
      });
      if (res?.cancelled) return;
      await hydrateThread(activeThreadId);
      if (res?.text) {
        setDraftByThread((prev) => ({ ...prev, [activeThreadId]: res.text }));
      }
      showToast('已从所选节点分叉，原提问已填入输入框');
    } catch (err: any) {
      showToast(`分叉失败：${err?.message || String(err)}`);
    }
  };

  const handleBranchToNewChat = async (messageTimestamp: number) => {
    if (!activeThreadId) return;
    try {
      const created = await window.piDesktop?.branchThreadToNewChat(
        activeThreadId,
        messageTimestamp
      );
      if (!created) return;
      await refreshStore();
      selectThread(created.id);
      showToast('已从此处分支到新聊天');
    } catch (err: any) {
      showToast(`分支失败：${err?.message || String(err)}`);
    }
  };

  const handleRequestUndoMessage = async (
    messageIndex: number,
    userMessageIndex: number
  ) => {
    if (!activeThreadId) return;
    const threadId = activeThreadId;
    const curRuntime = runtimes[threadId];
    if (!curRuntime) return;
    const origMsg = curRuntime.messages[messageIndex];
    if (!origMsg || origMsg.role !== 'user') return;

    const invocation = nativeSkillInvocation(origMsg.text);
    const displayText = invocation
      ? [`/skill:${invocation[1]}`, invocation[3]].filter(Boolean).join(' ')
      : origMsg.text;
    const removedCount = Math.max(0, curRuntime.messages.length - messageIndex - 1);

    setUndoConfirm({
      threadId,
      messageIndex,
      userMessageIndex,
      messageTimestamp: origMsg.timestamp,
      rawText: origMsg.text,
      displayText,
      images: origMsg.images ?? [],
      removedCount,
      loading: true,
      submitting: false,
      reversibleFiles: [],
      unreversibleFiles: [],
      revertFiles: true,
    });

    try {
      const inspected = await window.piDesktop?.inspectThreadUndo(threadId, origMsg.timestamp);
      const reversibleFiles = inspected?.reversibleFiles ?? [];
      const unreversibleFiles = inspected?.unreversibleFiles ?? [];
      setUndoConfirm((prev) =>
        prev &&
        prev.threadId === threadId &&
        prev.messageIndex === messageIndex &&
        prev.messageTimestamp === origMsg.timestamp
          ? {
              ...prev,
              loading: false,
              reversibleFiles,
              unreversibleFiles,
              revertFiles: reversibleFiles.length > 0,
            }
          : prev
      );
    } catch {
      setUndoConfirm((prev) =>
        prev && prev.threadId === threadId && prev.messageIndex === messageIndex
          ? { ...prev, loading: false, revertFiles: false }
          : prev
      );
    }
  };

  const handleConfirmUndo = async () => {
    const req = undoConfirm;
    if (!req || req.loading || req.submitting) return;
    const {
      threadId,
      messageIndex,
      userMessageIndex,
      messageTimestamp,
      rawText,
      displayText,
      images,
      reversibleFiles,
      revertFiles,
    } = req;

    setUndoConfirm((prev) => (prev ? { ...prev, submitting: true } : null));
    try {
      const res = await window.piDesktop?.undoThreadToMessage(threadId, {
        userMessageIndex,
        messageTimestamp,
        messageText: rawText,
        revertFiles: revertFiles && reversibleFiles.length > 0,
      });
      if (res?.cancelled) {
        setUndoConfirm(null);
        return;
      }

      setRuntimes((prev) => {
        const cur = prev[threadId] ?? createEmptyRuntimeData();
        return {
          ...prev,
          [threadId]: {
            ...cur,
            messages: cur.messages.slice(0, messageIndex),
            isStreaming: false,
            runStartedAt: undefined,
            queuedSteering: [],
            queuedFollowUp: [],
            telemetry: settleTelemetry(Date.now(), cur.telemetry),
          },
        };
      });

      setDraftByThread((prev) => ({ ...prev, [threadId]: displayText }));
      const restoredAttachments: AttachmentItem[] = images.map((img, idx) => ({
        name: img.name || `image-${idx + 1}.png`,
        path: img.filePath || img.name || `image-${idx + 1}.png`,
        kind: 'image',
        mimeType: img.mimeType || 'image/png',
        base64: img.data,
      }));
      setAttachmentsByThread((prev) => ({ ...prev, [threadId]: restoredAttachments }));
      setComposerFocusSignal((n) => n + 1);
      setUndoConfirm(null);

      void refreshTurnChanges(threadId);
      void refreshGit();

      const revertedTotal = (res?.restoredCount ?? 0) + (res?.deletedCount ?? 0);
      if (revertedTotal > 0) {
        showToast(`已撤回到此处，并还原了 ${revertedTotal} 个文件改动`);
      } else {
        showToast('已撤回到此处，原消息已放回输入框');
      }
    } catch (err: any) {
      showToast(`撤回失败：${err?.message || String(err)}`);
      setUndoConfirm((prev) => (prev ? { ...prev, submitting: false } : null));
    }
  };

  useEffect(() => {
    if (!undoConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !undoConfirm.submitting) {
        e.preventDefault();
        setUndoConfirm(null);
      } else if (
        e.key === 'Enter' &&
        !e.isComposing &&
        !undoConfirm.loading &&
        !undoConfirm.submitting
      ) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
        e.preventDefault();
        void handleConfirmUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoConfirm]);

  const handleCloneThread = async () => {
    if (!activeThreadId) return;
    try {
      await window.piDesktop?.rpcCommand(activeThreadId, { type: 'clone' });
      await hydrateThread(activeThreadId);
      showToast('已克隆当前分支');
    } catch (err: any) {
      showToast(`克隆失败：${err?.message || String(err)}`);
    }
  };

  const handleExportHtml = async () => {
    if (!activeThreadId) return;
    try {
      const res = await window.piDesktop?.rpcCommand(activeThreadId, { type: 'export_html' });
      if (res?.path) {
        showToast(`已导出到：${res.path}`);
        window.piDesktop?.openInExplorer(res.path);
      }
    } catch (err: any) {
      showToast(`导出失败：${err?.message || String(err)}`);
    }
  };

  const handleChangePermissionMode = async (mode: PermissionMode) => {
    if (!activeThreadId) return;
    await window.piDesktop?.updateThread(activeThreadId, { permissionMode: mode });
    await refreshStore();
    await hydrateThread(activeThreadId, true);
    showToast('执行权限模式已更新并重载 CLI');
  };

  const handleSwitchThreadEngine = async (nextEngine: AgentEngine) => {
    if (!activeThreadId) return;
    const current = store?.threads.find((t) => t.id === activeThreadId);
    if (!current || (current.engine ?? 'pi') === nextEngine) return;
    const provName =
      store?.settings.cliProviders?.find((p) => p.id === nextEngine)?.displayName || nextEngine;

    // 1. Optimistically switch engine + instantly hydrate cached models (< 10ms perceived switch)
    const cached = engineModelsCache[nextEngine];
    setStore((prev) =>
      prev
        ? {
            ...prev,
            threads: prev.threads.map((t) =>
              t.id === activeThreadId
                ? { ...t, engine: nextEngine, externalSessionId: undefined }
                : t
            ),
          }
        : prev
    );
    setRuntimes((prev) => {
      const cur = prev[activeThreadId] ?? createEmptyRuntimeData();
      return {
        ...prev,
        [activeThreadId]: {
          ...cur,
          currentModel: cached?.defaultModel ?? null,
          availableModels: cached?.models ?? [],
          availableThinkingLevels:
            cached?.thinkingLevels ?? ['off', 'low', 'medium', 'high'],
          loaded: false,
        },
      };
    });
    showToast(cached?.models?.length ? `已切换至 ${provName}` : `已切换至 ${provName}，正在同步模型…`);

    // 2. Persist engine change & connect new CLI in background without blocking UI
    await window.piDesktop?.updateThread(activeThreadId, { engine: nextEngine });
    rememberChatPreference(nextEngine);
    await hydrateThread(activeThreadId, true, nextEngine);
    void refreshStore();
  };

  const handleOpenAgentProviders = useCallback(() => {
    openSettingsAt('config');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('open-agent-providers'));
    }, 30);
  }, [openSettingsAt]);

  const respondToThreadDialog = async (threadId: string | null, response: Record<string, any>) => {
    if (!threadId) return false;
    try {
      const accepted = await window.piDesktop?.sendExtensionUIResponse(threadId, response);
      if (!accepted) showToast('这条提问或确认已失效');
    } catch {
      showToast('提交失败，请重试');
      return false;
    }
    setRuntimes((prev) => {
      const cur = prev[threadId] ?? createEmptyRuntimeData();
      return {
        ...prev,
        [threadId]: { ...cur, pendingDialogs: cur.pendingDialogs.filter((dialog) => dialog.id !== response.id) },
      };
    });
    return true;
  };

  const handleRespondExtensionUI = async (response: Record<string, any>) => {
    if (activeCodeReviewFlow && activeCodeReviewFlow.request.id === response.id) {
      const flow = activeCodeReviewFlow;
      const answer = response.answers?.review?.answers?.[0];
      if (response.cancelled || (Array.isArray(response.answers?.review?.answers) && answer === undefined)) {
        setCodeReviewFlow(null);
        return true;
      }
      if (typeof answer !== 'string' || !answer.trim()) return false;
      let target: CodeReviewTarget;
      if (flow.phase === 'base' || flow.phase === 'commit') {
        target = { kind: flow.phase, ref: answer.trim() };
      } else if (answer === reviewScopeLabels.worktree) {
        target = { kind: 'worktree' };
      } else if (answer === reviewScopeLabels.turn && flow.recordId) {
        target = { kind: 'turn', recordId: flow.recordId };
      } else if (flow.refs.hasHead && (answer === reviewScopeLabels.base || answer === reviewScopeLabels.commit)) {
        const phase = answer === reviewScopeLabels.base ? 'base' : 'commit';
        const request = phase === 'base'
          ? reviewQuestion('选择基准分支，或输入其他 Git 引用', flow.refs.branches.slice(0, 7).map((label) => ({ label })), true)
          : reviewQuestion('选择最近的提交，或输入其他提交号', flow.refs.commits.map(({ id, subject }) => ({ label: id, description: subject })), true);
        setCodeReviewFlow({ ...flow, phase, request });
        return true;
      } else {
        return false;
      }
      setCodeReviewFlow(null);
      void handleStartCodeReview(flow, target);
      return true;
    }
    return respondToThreadDialog(activeThreadId, response);
  };

  const handleRunAutomation = async (item: AutomationItem) => {
    const created = await window.piDesktop?.createThread(item.projectId, item.name);
    await window.piDesktop?.markAutomationRun(item.id);
    await refreshStore();
    if (!created) return;
    selectThread(created.id);
    await hydrateThread(created.id);
    // Queue prompt automatically
    setDraftByThread((prev) => ({ ...prev, [created.id]: item.prompt }));
    showToast(`已载入工作流「${item.name}」，按 Enter 即可发送`);
  };

  const currentRuntime = useMemo(() => {
    if (isDraftNewChat || !activeThreadId) {
      const runtime = createEmptyRuntimeData();
      const levels = draftThinkingLevels(draftModel, draftCache?.defaultModel ?? null,
        draftCache?.thinkingLevels ?? runtime.availableThinkingLevels, draftPreference);
      return {
        ...runtime,
        availableModels: draftCache?.models ?? [],
        currentModel: draftModel,
        thinkingLevel: [draftPreference?.thinkingLevel, draftCache?.thinkingLevel, runtime.thinkingLevel]
          .find((level): level is string => Boolean(level && levels.includes(level))) ?? levels[0] ?? runtime.thinkingLevel,
        availableThinkingLevels: levels,
        loaded: Boolean(draftCache),
      };
    }
    return runtimes[activeThreadId] ?? createEmptyRuntimeData();
  }, [isDraftNewChat, activeThreadId, draftModel, draftCache, draftPreference, runtimes]);

  const isCurrentModelsSyncing = Boolean(
    !isDraftNewChat && activeThreadId && hydratingThreadIds[activeThreadId]
  );

  const handleSaveVoiceSettings = useCallback(
    async (patch: Partial<VoiceSettings>) => {
      setStore((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                voice: { ...(prev.settings.voice ?? {}), ...patch },
              },
            }
          : prev
      );
      const merged: VoiceSettings = { ...(store?.settings.voice ?? {}), ...patch };
      await window.piDesktop?.updateSettings({ voice: merged });
    },
    [store?.settings.voice]
  );

  const currentStatus = activeThreadId ? statuses[activeThreadId] ?? null : null;
  const turnReviews = activeThreadId && !isDraftNewChat
    ? turnChangesByThread[activeThreadId] ?? EMPTY_TURN_CHANGES
    : EMPTY_TURN_CHANGES;
  const requestedReviewId = reviewSelection?.threadId === activeThreadId ? reviewSelection?.recordId : undefined;
  const selectedTurnReview = requestedReviewId
    ? turnReviews.find((record) => record.id === requestedReviewId)
    : turnReviews.at(-1);

  const allKnownAvailableModels = useMemo(() => {
    const map = new Map<string, (typeof currentRuntime.availableModels)[number]>();
    for (const rt of Object.values(runtimes)) {
      for (const m of rt.availableModels ?? []) {
        if (m?.provider && m?.id) {
          map.set(`${m.provider}/${m.id}`, m);
        }
      }
    }
    return Array.from(map.values());
  }, [runtimes]);

  return (
    <ImageContextMenu
      onOpenTab={(image) => {
        rightPanelRef.current?.openImage(image);
        setRightPanelTab('newtab');
        setRightPanelOpen(true);
      }}
      onAddToChat={(attachment) => {
        setDraftAttachments((prev) => [...prev, attachment]);
        setRightPanelExpanded(false);
      }}
      onNotify={showToast}
    >
    <FileContextMenu
      onOpenFileInPanel={async (filePath, line) => {
        const opened = await rightPanelRef.current?.openLocalFile(filePath, line);
        if (!opened) return false;
        setSideChat(null);
        setRightPanelTab('newtab');
        setRightPanelOpen(true);
        return true;
      }}
      onNotify={showToast}
    >
    <div className="app-shell">
      <TitleBar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        canGoBack={navIndex > 0}
        canGoForward={navIndex >= 0 && navIndex < navHistory.length - 1}
        onGoBack={handleGoBack}
        onGoForward={handleGoForward}
        onNewChat={() => handleStartNewChat()}
        onAddProject={handleOpenCreateProjectModal}
        onOpenSkills={openPlugins}
        onOpenSettings={() => openSettingsAt('account')}
        onToggleRightPanel={() => {
          if (sideChat) { setSideChat(null); return; }
          setRightPanelOpen((v) => {
            if (!v) setRightPanelTab('newtab');
            else setRightPanelExpanded(false);
            return !v;
          });
        }}
      />

      <div className="workspace-body">
        <IconRail
          updateVersion={updateVersion}
          activeSection={activeSection}
          onSelectSection={(sec) => {
            if (sec === 'plugins') {
              openPlugins();
            } else if (sec === 'settings') {
              openSettingsAt('account');
            } else {
              setActiveSection(sec);
            }
          }}
          rightPanelOpen={rightPanelOpen}
          rightPanelTab={rightPanelTab}
          onOpenRightTab={(tab) => {
            setSideChat(null);
            setRightPanelTab(tab);
            setRightPanelOpen(true);
          }}
          enabledPluginCount={enabledPluginCount}
        />

        {activeSection === 'settings' ? (
          <SettingsSidebar
            open={sidebarOpen}
            width={sidebarWidth}
            isResizing={resizingPane === 'left'}
            activeTab={settingsTab}
            onSelectTab={(tab) => setSettingsTab(tab)}
            searchQuery={settingsSearch}
            onSearchChange={setSettingsSearch}
            {...profile}
            enabledSkillsCount={enabledSkillsCount}
            archivedThreadsCount={store?.threads.filter((t) => Boolean(t.archived)).length ?? 0}
            agentTeamEnabled={Boolean(store?.settings.agentTeamEnabled)}
          />
        ) : activeSection === 'plugins' ? (
          <ExtensionsSidebar
            open={sidebarOpen}
            width={sidebarWidth}
            isResizing={resizingPane === 'left'}
            activeTab={extensionsTab}
            onSelectTab={setExtensionsTab}
            plugins={store?.plugins ?? []}
            enabledSkillsCount={enabledSkillsCount}
            enabledRulesCount={enabledRulesCount}
            selectedPluginId={inspectPluginRequest?.pluginId ?? null}
            onSelectInstalledPlugin={(pluginId) => {
              setExtensionsTab('plugins');
              setInspectPluginRequest({ pluginId, nonce: Date.now() });
            }}
          />
        ) : (
          <Sidebar
            open={sidebarOpen}
            width={sidebarWidth}
            isResizing={resizingPane === 'left'}
            projects={store?.projects ?? []}
            threads={store?.threads ?? []}
            activeThreadId={activeThreadId}
            isDraftNewChat={isDraftNewChat}
            draftProjectId={draftProjectId}
            activeSection={activeSection}
            streamingThreadIds={streamingThreadIds}
            completedThreadIds={completedThreadIds}
            missingProjectIds={missingProjectIds}
            enabledPluginCount={enabledPluginCount}
            renameRequest={renameRequest}
            searchRequested={sidebarSearchRequested}
            onSearchRequestHandled={() => setSidebarSearchRequested(false)}
            onSelectThread={(id) => selectThread(id)}
            onNewChat={() => handleStartNewChat()}
            onCreateThread={handleCreateThread}
            onAddProject={handleOpenCreateProjectModal}
            onDropFolders={handleDropFoldersToProjects}
            onTogglePinProject={async (id, pinned) => {
              await window.piDesktop?.updateProject(id, { pinned });
              await refreshStore();
            }}
            pendingGitProjects={pendingGitProjects}
            onToggleProjectGit={(id, enabled) => void handleToggleProjectGit(id, enabled)}
            onCreateProjectSubfolder={async (id) => {
              try {
                const updated = await window.piDesktop?.createProjectSubfolder(id);
                await refreshStore();
                if (updated) {
                  showToast(`已创建并切换到：${updated.path}`);
                }
              } catch (err: any) {
                showToast(`创建文件夹失败：${err?.message || '请检查目录权限'}`);
              }
            }}
            onChangeProjectFolder={async (id) => {
              const picked = await window.piDesktop?.pickProjectFolder();
              if (!picked) return;
              const updated = await window.piDesktop?.updateProject(id, { path: picked });
              await refreshStore();
              await refreshMissingProjects();
              if (updated) {
                showToast(`已切换项目目录：${updated.path}`);
              }
            }}
            onRemoveProject={async (id) => {
              await window.piDesktop?.removeProject(id);
              const next = await refreshStore();
              if (activeProject?.id === id) {
                setActiveThreadId(next?.threads.find((t) => !t.archived)?.id ?? null);
              }
              if (draftProjectId === id) {
                setDraftProjectId(null);
              }
            }}
            onTogglePinThread={handleTogglePinThread}
            onRenameThread={handleRenameThread}
            onForkThread={handleForkThreadById}
            onArchiveThread={handleArchiveThreadById}
            onRemoveThread={handleRemoveThreadById}
            onOpenSkills={openPlugins}
            onOpenSettings={() => openSettingsAt('account')}
            onNotify={showToast}
          />
        )}

        {sidebarOpen && (
          <div
            className={`pane-resizer is-left-seam ${resizingPane === 'left' ? 'dragging' : ''}`}
            onMouseDown={startResizeLeft}
            onDoubleClick={() => {
              setSidebarWidth(264);
              localStorage.setItem('pi-desk:sidebar-width', '264');
            }}
            title="左右拖拽调整侧边栏宽度，双击恢复默认"
          />
        )}

        <main ref={mainCanvasRef} className="main-canvas">
          {activeSection === 'plugins' && store ? (
            <PluginsView
              tab={extensionsTab}
              onTabChange={setExtensionsTab}
              plugins={store.plugins ?? []}
              rules={store.rules ?? []}
              skills={store.skills}
              projects={store.projects}
              activeProjectId={(isDraftNewChat ? draftProjectId : activeProject?.id) ?? undefined}
              cliProviders={store.settings.cliProviders}
              disableExtensions={store.settings.disableExtensions}
              inspectPluginRequest={inspectPluginRequest}
              onClearInspectPlugin={() => setInspectPluginRequest(null)}
              onRefreshSkills={refreshSkills}
              onUpdateProjectSkillOverride={async (projectId, skillId, value) => {
                const project = store.projects.find((item) => item.id === projectId);
                if (!project) throw new Error('找不到此项目');
                const skillOverrides = { ...project.skillOverrides };
                if (value === 'inherit') delete skillOverrides[skillId];
                else skillOverrides[skillId] = value;
                await window.piDesktop.updateProject(projectId, { skillOverrides });
              }}
              onNotify={showToast}
            />
          ) : activeSection === 'settings' && store ? (
            <SettingsView
              updateVersion={updateVersion}
              activeTab={settingsTab}
              onSelectTab={(tab) => setSettingsTab(tab)}
              extensionsTab={extensionsTab}
              onExtensionsTabChange={setExtensionsTab}
              settings={store.settings}
              availableModels={allKnownAvailableModels}
              providerDisplayNames={providerDisplayNames}
              plugins={store.plugins ?? []}
              rules={store.rules ?? []}
              skills={store.skills}
              projects={store.projects}
              threads={store.threads}
              activeProjectId={(isDraftNewChat ? draftProjectId : activeProject?.id) ?? undefined}
              onSaveSettings={async (patch: Partial<AppSettings>) => {
                await window.piDesktop?.updateSettings(patch);
                setStore((prev) =>
                  prev
                    ? {
                        ...prev,
                        settings: {
                          ...prev.settings,
                          ...patch,
                          agentTeamRoleModels:
                            patch.agentTeamRoleModels !== undefined
                              ? {
                                  ...(prev.settings.agentTeamRoleModels ?? {}),
                                  ...patch.agentTeamRoleModels,
                                }
                              : prev.settings.agentTeamRoleModels,
                        },
                      }
                    : prev
                );
              }}
              onRefreshSkills={refreshSkills}
              onUpdateProjectSkillOverride={async (projectId, skillId, value) => {
                const project = store.projects.find((item) => item.id === projectId);
                if (!project) throw new Error('找不到此项目');
                const skillOverrides = { ...project.skillOverrides };
                if (value === 'inherit') delete skillOverrides[skillId];
                else skillOverrides[skillId] = value;
                await window.piDesktop.updateProject(projectId, { skillOverrides });
              }}
              onUnarchiveThread={handleUnarchiveThreadById}
              onOpenArchivedThread={handleOpenArchivedThreadById}
              onDeleteThread={handleRemoveThreadById}
              onNotify={showToast}
            />
          ) : activeSection === 'automations' ? (
            <AutomationsView
              automations={store?.automations ?? []}
              projects={store?.projects ?? []}
              onSaveAutomation={async (item) => {
                await window.piDesktop?.upsertAutomation(item);
                await refreshStore();
                showToast('工作流已保存');
              }}
              onDeleteAutomation={async (id) => {
                await window.piDesktop?.removeAutomation(id);
                await refreshStore();
              }}
              onRunAutomation={handleRunAutomation}
            />
          ) : (
            <>
              {!(rightPanelOpen && rightPanelExpanded && !sideChat) && (
                <ChatView
                  project={activeProject}
                  projectMissing={Boolean(
                    activeProject &&
                      activeProject.id !== STANDALONE_CONVERSATIONS_PROJECT_ID &&
                      missingProjectIds.has(activeProject.id)
                  )}
                  onChangeProjectFolder={async (id) => {
                    const picked = await window.piDesktop?.pickProjectFolder();
                    if (!picked) return;
                    const updated = await window.piDesktop?.updateProject(id, { path: picked });
                    await refreshStore();
                    await refreshMissingProjects();
                    if (updated) {
                      showToast(`已切换项目目录：${updated.path}`);
                    }
                  }}
                  thread={activeThread}
                  allThreads={store?.threads ?? []}
                  isDraftNewChat={isDraftNewChat}
                  projects={store?.projects ?? []}
                  cliProviders={store?.settings.cliProviders}
                  draftProjectId={draftProjectId}
                  draftPermissionMode={draftPermissionMode}
                  draftEngine={draftEngine}
                  draftBrowserTarget={draftBrowserTarget}
                  onDraftBrowserTarget={setDraftBrowserTarget}
                  projectPickerOpenSignal={projectPickerOpenSignal}
                  onSelectDraftProject={(pid) => setDraftProjectId(pid)}
                  onTriggerProjectPicker={() => setProjectPickerOpenSignal((n) => n + 1)}
                  onChangeDraftPermissionMode={(m) => setDraftPermissionMode(m)}
                  onChangeDraftEngine={(eng) => {
                    setDraftEngine(eng);
                    rememberChatPreference(eng);
                  }}
                  onSwitchThreadEngine={handleSwitchThreadEngine}
                  onOpenAgentProviders={handleOpenAgentProviders}
                  runtime={currentRuntime}
                  modelsSyncing={isCurrentModelsSyncing}
                  voiceSettings={store?.settings.voice}
                  onSaveVoiceSettings={handleSaveVoiceSettings}
                  onNotify={showToast}
                  providerDisplayNames={providerDisplayNames}
                  status={currentStatus}
                  turnReviews={turnReviews}
                  gitReviewFiles={gitState?.files ?? EMPTY_GIT_FILES}
                  rightPanelOpen={rightPanelOpen || Boolean(sideChat)}
                  enabledSkillsCount={enabledSkillsCount}
                  agentTeamEnabled={Boolean(store?.settings.agentTeamEnabled)}
                  queuedMessageMode={store?.settings.queuedMessageMode ?? 'steer'}
                  sendMessageShortcut={store?.settings.sendMessageShortcut ?? 'enter'}
                  conversationSteps={normalizeAppearance(store?.settings.appearance).conversationSteps}
                  telemetryEnabled={normalizeAppearance(store?.settings.appearance).telemetryEnabled}
                  telemetryMode={normalizeAppearance(store?.settings.appearance).telemetryMode}
                  onToggleAgentTeam={async (enabled) => {
                    setStore((prev) =>
                      prev
                        ? { ...prev, settings: { ...prev.settings, agentTeamEnabled: enabled } }
                        : prev
                    );
                    await window.piDesktop?.updateSettings({ agentTeamEnabled: enabled });
                  }}
                  draftText={
                    isDraftNewChat
                      ? draftNewChatText
                      : activeThreadId
                        ? draftByThread[activeThreadId] ?? ''
                        : ''
                  }
                  attachments={attachmentsByThread[attachmentDraftKey] ?? EMPTY_ATTACHMENTS}
                  setAttachments={setDraftAttachments}
                  diffComments={currentDiffComments}
                  onRemoveDiffComment={handleDeleteDiffComment}
                  onClearDiffComments={handleClearDiffComments}
                  onDraftChange={(val) => {
                    if (isDraftNewChat) {
                      setDraftNewChatText(val);
                      return;
                    }
                    if (!activeThreadId) return;
                    setDraftByThread((prev) => ({ ...prev, [activeThreadId]: val }));
                  }}
                  onAddProject={handleOpenCreateProjectModal}
                  onCreateThread={handleCreateThread}
                  onRenameThread={async (id, title) => {
                    await window.piDesktop?.updateThread(id, { title });
                    await window.piDesktop
                      ?.rpcCommand(id, { type: 'set_session_name', name: title })
                      .catch(() => {});
                    await refreshStore();
                  }}
                  onDeleteThread={async (id) => {
                    await window.piDesktop?.removeThread(id);
                    const next = await refreshStore();
                    setActiveThreadId(next?.threads.find((t) => !t.archived)?.id ?? null);
                  }}
                  onCloneThread={handleCloneThread}
                  onExportHtml={handleExportHtml}
                  onRestartRuntime={() => {
                    if (activeThreadId) {
                      hydrateThread(activeThreadId, true);
                      showToast('正在重载 Pi 进程与已启用 Skills…');
                    }
                  }}
                  onToggleRightPanel={(tab) => {
                    if (sideChat) {
                      setSideChat(null);
                      if (!tab) return;
                    }
                    if (tab) {
                      if (tab === 'changes') {
                        setReviewSelection(null);
                        setDiffSelection({ file: null });
                        setReviewSource(turnReviews.length || !gitState?.isGitRepo ? 'turn' : 'git');
                      }
                      setRightPanelTab(tab);
                      setRightPanelOpen(true);
                    } else {
                      setRightPanelOpen((v) => {
                        if (!v) setRightPanelTab('newtab');
                        else setRightPanelExpanded(false);
                        return !v;
                      });
                    }
                  }}
                  onOpenChangedFileDiff={(filePath, recordId, line) => {
                    setSideChat(null);
                    setReviewSelection(recordId && activeThreadId ? { threadId: activeThreadId, recordId } : null);
                    setReviewSource(recordId ? 'turn' : 'git');
                    setDiffSelection({ file: filePath, line });
                    setGitReviewRequest((request) => request + 1);
                    setRightPanelTab('changes');
                    setRightPanelOpen(true);
                  }}
                  codeReviewEnabled={Boolean(gitState?.isGitRepo && !reviewSourceThread?.codeReview)}
                  codeReviewDialog={activeCodeReviewFlow?.request ?? null}
                  onOpenCodeReview={(instructions) => void handleOpenCodeReview(instructions)}
                  onSend={handleSend}
                  onContinueText={activeThreadId && store && !store.settings.disableExtensions && !activeThread?.codeReview
                    ? () => void sendThreadPrompt(activeThreadId, CONTINUE_TEXT, [])
                    : undefined}
                  onAbort={handleAbort}
                  onClearQueue={handleClearQueue}
                  onChangePermissionMode={handleChangePermissionMode}
                  onSelectModel={handleSelectModel}
                  onSelectThinking={handleSelectThinking}
                  onCompact={handleCompact}
                  onBranchToNewChat={handleBranchToNewChat}
                  onRequestUndoMessage={handleRequestUndoMessage}
                  composerFocusSignal={composerFocusSignal}
                  onRespondExtensionUI={handleRespondExtensionUI}
                  onCopyText={copyChatText}
                  onAddQuote={addQuoteToChat}
                  onAskAboutQuote={openSideChat}
                  onOpenSkills={() => openSettingsAt('skills')}
                  rules={store?.rules ?? []}
                  managedSkills={store?.skills ?? []}
                  plugins={store?.plugins ?? []}
                  mediaModels={store?.settings.mediaModels ?? []}
                  defaultImageModelId={store?.settings.defaultImageModelId}
                  defaultVideoModelId={store?.settings.defaultVideoModelId}
                  onOpenRules={() => {
                    setExtensionsTab('rules');
                    setActiveSection('plugins');
                    setSidebarOpen(true);
                  }}
                  onOpenMediaModels={(kind) => {
                    openSettingsAt('config');
                    window.setTimeout(() => {
                      window.dispatchEvent(new CustomEvent('open-media-models', { detail: { kind } }));
                    }, 60);
                  }}
                />
              )}

              {(sideChat || (rightPanelOpen && !rightPanelExpanded)) && (
                <div
                  className={`pane-resizer ${resizingPane === 'right' ? 'dragging' : ''} ${
                    resizingPane === 'right' && rightResizeDetent === 'expand' ? 'at-detent' : ''
                  }`}
                  style={{ margin: '0 -4px' }}
                  onMouseDown={(e) => startResizeRight(e, false)}
                  onDoubleClick={() => {
                    setRightPanelWidth(340);
                    localStorage.setItem('pi-desk:right-width', '340');
                  }}
                  title="左右拖拽调整右侧面板宽度，拖到底继续左拉可铺满，双击恢复默认"
                >
                  {resizingPane === 'right' && rightResizeDetent === 'expand' && (
                    <span className="pane-resizer-detent-pill">继续向左拖铺满</span>
                  )}
                </div>
              )}

              {rightPanelOpen && rightPanelExpanded && !sideChat && (
                <div
                  className={`pane-resizer is-full-view-edge ${resizingPane === 'right' ? 'dragging' : ''} ${
                    resizingPane === 'right' && rightResizeDetent === 'restore' ? 'at-detent' : ''
                  }`}
                  onMouseDown={(e) => startResizeRight(e, true)}
                  onDoubleClick={() => setRightPanelExpanded(false)}
                  title="向右拖拽或双击恢复分屏视图"
                >
                  {resizingPane === 'right' && rightResizeDetent === 'restore' && (
                    <span className="pane-resizer-detent-pill is-restore">继续向右拖分屏</span>
                  )}
                </div>
              )}

              <RightPanel
                ref={rightPanelRef}
                open={rightPanelOpen || Boolean(sideChat)}
                width={rightPanelWidth}
                isResizing={resizingPane === 'right'}
                expanded={rightPanelExpanded && !sideChat}
                sideChat={sideChat && <SideChat
                  key={sideChat.id}
                  quote={sideChat.quote}
                  runtime={sideChat.threadId ? runtimes[sideChat.threadId] : undefined}
                  onSend={(question) => sendSideChat(sideChat, question)}
                  onContinueText={sideChat.threadId && sideChat.engine === 'pi' && store && !store.settings.disableExtensions
                    ? () => void sendThreadPrompt(sideChat.threadId!, CONTINUE_TEXT, [])
                    : undefined}
                  onAbort={() => void abortThread(sideChat.threadId ?? null)}
                  onRespond={(response) => respondToThreadDialog(sideChat.threadId ?? null, response)}
                  onCopy={copyChatText}
                  onClose={() => setSideChat(null)}
                  onOpenChat={sideChat.threadId ? () => {
                    selectThread(sideChat.threadId!);
                    setSideChat(null);
                  } : undefined}
                />}
                onToggleExpand={() => setRightPanelExpanded((v) => !v)}
                activeTab={rightPanelTab}
                onChangeTab={setRightPanelTab}
                onClose={() => {
                  setRightPanelOpen(false);
                  setRightPanelExpanded(false);
                }}
                project={isDraftNewChat ? reviewProject : activeProject}
                threadId={activeThreadId}
                pendingGitProjects={pendingGitProjects}
                onToggleProjectGit={(id, enabled) => void handleToggleProjectGit(id, enabled)}
                isGitRepo={Boolean(gitState?.isGitRepo)}
                gitBranch={gitState?.branch ?? ''}
                gitFiles={gitState?.files ?? EMPTY_GIT_FILES}
                turnFiles={selectedTurnReview?.files ?? EMPTY_GIT_FILES}
                turnReviews={turnReviews}
                turnReviewId={requestedReviewId ?? selectedTurnReview?.id}
                historicalTurnReview={Boolean(requestedReviewId && requestedReviewId !== turnReviews.at(-1)?.id)}
                reviewSource={reviewSource}
                onChangeReviewSource={(src) => {
                  setReviewSource(src);
                  setDiffSelection({ file: null });
                }}
                onSelectTurnReview={(recordId) => {
                  setReviewSource('turn');
                  setReviewSelection(activeThreadId ? { threadId: activeThreadId, recordId } : null);
                  setDiffSelection({ file: null });
                  setGitReviewRequest((request) => request + 1);
                }}
                selectedDiffFile={diffSelection.file}
                selectedDiffLine={diffSelection.line}
                gitReviewRequest={gitReviewRequest}
                onSelectDiffFile={(file) => setDiffSelection({ file })}
                onRefreshGit={() => {
                  void refreshGit();
                  if (activeThreadId && !isDraftNewChat) {
                    void refreshTurnChanges(activeThreadId);
                  }
                }}
                onInsertMention={(relPath) => {
                  if (isDraftNewChat) {
                    setDraftNewChatText((cur) => (cur ? `${cur} @${relPath} ` : `@${relPath} `));
                    showToast(`已引用 @${relPath}`);
                    return;
                  }
                  if (!activeThreadId) return;
                  setDraftByThread((prev) => {
                    const cur = prev[activeThreadId] ?? '';
                    const next = cur ? `${cur} @${relPath} ` : `@${relPath} `;
                    return { ...prev, [activeThreadId]: next };
                  });
                  showToast(`已引用 @${relPath}`);
                }}
                onFork={handleFork}
                status={currentStatus}
                commentAuthor={profile}
                diffComments={currentDiffComments}
                onAddDiffComment={handleAddDiffComment}
                onUpdateDiffComment={handleUpdateDiffComment}
                onDeleteDiffComment={handleDeleteDiffComment}
                onClearDiffComments={handleClearDiffComments}
                onSendDiffComments={handleSendDiffComments}
              />
            </>
          )}
        </main>
      </div>

      <CreateProjectModal
        open={createProjectModalOpen}
        onClose={() => setCreateProjectModalOpen(false)}
        onCreate={handleCreateProject}
        onNotify={showToast}
      />

      {undoConfirm && (
        <div
          className="undo-confirm-backdrop"
          onClick={() => {
            if (!undoConfirm.submitting) setUndoConfirm(null);
          }}
        >
          <div
            className="undo-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="undo-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="undo-confirm-header">
              <h3 id="undo-confirm-title" className="undo-confirm-title">
                确认撤回
              </h3>
              <button
                type="button"
                className="undo-confirm-close"
                disabled={undoConfirm.submitting}
                onClick={() => setUndoConfirm(null)}
                aria-label="关闭"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </div>

            <p className="undo-confirm-desc">
              {undoConfirm.loading || undoConfirm.reversibleFiles.length > 0
                ? '确认此撤回操作将执行以下变更：'
                : undoConfirm.removedCount > 0
                  ? `确认后将撤回这条消息及其后的 ${undoConfirm.removedCount} 条对话记录，并将原消息放回输入框。`
                  : '确认后将撤回这条消息，并将原消息放回输入框。'}
            </p>

            {undoConfirm.loading ? (
              <p className="undo-confirm-note">正在检查该节点之后的文件改动…</p>
            ) : undoConfirm.reversibleFiles.length > 0 ? (
              <div className="undo-confirm-files-section">
                <label className="undo-confirm-checkbox">
                  <input
                    type="checkbox"
                    checked={undoConfirm.revertFiles}
                    disabled={undoConfirm.submitting}
                    onChange={(e) =>
                      setUndoConfirm((prev) =>
                        prev ? { ...prev, revertFiles: e.target.checked } : null
                      )
                    }
                  />
                  <span className={`undo-confirm-check-box ${undoConfirm.revertFiles ? 'is-checked' : ''}`} aria-hidden="true">
                    {undoConfirm.revertFiles && <Check size={11.5} strokeWidth={2.75} />}
                  </span>
                  <span>还原文件改动</span>
                </label>

                <div
                  className={`undo-confirm-file-list ${
                    undoConfirm.revertFiles ? '' : 'is-muted'
                  } ${undoConfirm.reversibleFiles.length > 6 ? 'is-scrollable' : ''}`}
                >
                  {undoConfirm.reversibleFiles.map((file) => (
                    <div key={file.path} className="undo-confirm-file-row" title={file.path}>
                      <span className="undo-confirm-file-ico-slot">
                        {renderUndoFileIcon(file.path)}
                      </span>
                      <span className="undo-confirm-file-name">
                        {undoFileBasename(file.path)}
                      </span>
                      <span className="undo-confirm-file-stats">
                        {file.action === 'delete' ? (
                          <span className="undo-stat-del">删除</span>
                        ) : typeof file.added === 'number' || typeof file.removed === 'number' ? (
                          <>
                            <span className="undo-stat-add">+{file.added ?? 0}</span>
                            <span className="undo-stat-del">-{file.removed ?? 0}</span>
                          </>
                        ) : (
                          <span className="undo-stat-add">恢复</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {!undoConfirm.loading && undoConfirm.unreversibleFiles.length > 0 && (
              <p className="undo-confirm-note">
                另有 {undoConfirm.unreversibleFiles.length} 个旧版本会话或二进制文件未保存快照，将保持现状。
              </p>
            )}

            <div className="undo-confirm-actions">
              <button
                type="button"
                className="undo-confirm-cancel"
                disabled={undoConfirm.submitting}
                onClick={() => setUndoConfirm(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="undo-confirm-submit"
                disabled={undoConfirm.loading || undoConfirm.submitting}
                onClick={() => void handleConfirmUndo()}
              >
                <span>{undoConfirm.submitting ? '正在撤回…' : '确认'}</span>
                {!undoConfirm.submitting && (
                  <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
    </FileContextMenu>
    </ImageContextMenu>
  );
};
