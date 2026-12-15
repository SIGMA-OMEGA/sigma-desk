import React, { useEffect, useMemo, useRef, useState } from 'react';
import { compactionStatus } from '../compaction-status';
import {
  Folder,
  FolderOpen,
  MoreHorizontal,
  ArrowUpRight,
  GitBranch,
  FileCode2,
  RefreshCw,
  Sparkles,
  CopyPlus,
  Download,
  Trash2,
  Edit3,
  AlertTriangle,
  ArrowDown,
  MessageCircle,
} from 'lucide-react';
import { CompactionNotice, LiveThinkingStatus, MessageItem, RunChecklist } from './MessageItem';
import { Composer } from './Composer';
import { ChangedFilesCard } from './ChangedFilesCard';
import { ChatTextActions } from './ChatTextActions';
import { CodexTooltip } from './CodexTooltip';
import { OverlayScrollbar } from './OverlayScrollbar';
import { PanelToggleIcon } from './PanelToggleIcon';
import { LiveDotsIcon } from './LiveDotsIcon';
import type { BrowserTabInfo } from '../../electron/browser-protocol';
import { matchTurnReviews } from '../turn-reviews';
import { observedSkills } from '../skill-activity';
import { previewPdfWorkbookChecklist } from '../task-checklist';
import type { DiffReviewComment } from '../diff-comments';
import { STANDALONE_CONVERSATIONS_PROJECT_ID } from '../types/pi';
import type {
  AgentEngine,
  AttachmentItem,
  CliProviderConfig,
  ExtensionUIDialogRequest,
  GitChangedFile,
  InstalledPlugin,
  ManagedSkill,
  ManagedRule,
  MediaModelConfig,
  MediaModelKind,
  MediaSendOverride,
  PermissionMode,
  PiRuntimeStatus,
  ProjectItem,
  QueuedMessageMode,
  RightPanelTab,
  SendMessageShortcut,
  TelemetryDisplayMode,
  ThreadItem,
  ThreadRuntimeData,
  TurnChangesRecord,
  VoiceSettings,
} from '../types/pi';

interface ChatViewProps {
  project: ProjectItem | null;
  projectMissing?: boolean;
  onChangeProjectFolder?: (projectId: string) => void;
  thread: ThreadItem | null;
  allThreads?: ThreadItem[];
  isDraftNewChat?: boolean;
  projects: ProjectItem[];
  cliProviders?: CliProviderConfig[];
  draftProjectId: string | null;
  draftPermissionMode: PermissionMode;
  draftEngine: AgentEngine;
  draftBrowserTarget?: BrowserTabInfo | null;
  onDraftBrowserTarget?: (tab: BrowserTabInfo | null) => void;
  projectPickerOpenSignal?: number;
  onSelectDraftProject: (projectId: string) => void;
  onTriggerProjectPicker: () => void;
  onChangeDraftPermissionMode: (mode: PermissionMode) => void;
  onChangeDraftEngine: (engine: AgentEngine) => void;
  onSwitchThreadEngine?: (engine: AgentEngine) => void;
  onOpenAgentProviders?: () => void;
  runtime: ThreadRuntimeData;
  modelsSyncing?: boolean;
  voiceSettings?: VoiceSettings;
  onSaveVoiceSettings?: (patch: Partial<VoiceSettings>) => Promise<void>;
  onNotify?: (msg: string) => void;
  providerDisplayNames?: Record<string, string>;
  status: PiRuntimeStatus | null;
  turnReviews: TurnChangesRecord[];
  gitReviewFiles: GitChangedFile[];
  rightPanelOpen: boolean;
  enabledSkillsCount: number;
  agentTeamEnabled: boolean;
  onToggleAgentTeam: (enabled: boolean) => void;
  queuedMessageMode?: QueuedMessageMode;
  sendMessageShortcut?: SendMessageShortcut;
  conversationSteps?: 'default' | 'verbose';
  telemetryEnabled?: boolean;
  telemetryMode?: TelemetryDisplayMode;
  draftText: string;
  attachments: AttachmentItem[];
  setAttachments: React.Dispatch<React.SetStateAction<AttachmentItem[]>>;
  diffComments?: DiffReviewComment[];
  onRemoveDiffComment?: (commentId: string) => void;
  onClearDiffComments?: () => void;
  onDraftChange: (text: string) => void;
  onAddProject: () => void;
  onCreateThread: (projectId: string) => void;
  onRenameThread: (threadId: string, title: string) => void;
  onDeleteThread: (threadId: string) => void;
  onCloneThread: () => void;
  onExportHtml: () => void;
  onRestartRuntime: () => void;
  onToggleRightPanel: (tab?: RightPanelTab) => void;
  onOpenChangedFileDiff: (filePath: string | null, recordId?: string, line?: number) => void;
  codeReviewEnabled: boolean;
  codeReviewDialog: ExtensionUIDialogRequest | null;
  onOpenCodeReview: (instructions: string) => void;
  onContinueText?: () => void;
  onSend: (
    text: string,
    attachments: AttachmentItem[],
    streamingBehavior?: 'steer' | 'followUp',
    mediaOverride?: MediaSendOverride
  ) => boolean | void | Promise<boolean | void>;
  onAbort: () => void;
  onClearQueue: () => void;
  onChangePermissionMode: (mode: PermissionMode) => void;
  onSelectModel: (provider: string, modelId: string) => void;
  onSelectThinking: (level: string) => void;
  onCompact: () => void;
  onBranchToNewChat: (messageTimestamp: number) => void;
  onRequestUndoMessage?: (messageIndex: number, userMessageIndex: number) => void;
  composerFocusSignal?: number;
  onRespondExtensionUI: (response: Record<string, any>) => Promise<boolean>;
  onCopyText: (text: string) => void;
  onAddQuote: (text: string) => void;
  onAskAboutQuote: (text: string) => void;
  onOpenSkills: () => void;
  rules?: ManagedRule[];
  managedSkills?: ManagedSkill[];
  plugins?: InstalledPlugin[];
  mediaModels?: MediaModelConfig[];
  defaultImageModelId?: string;
  defaultVideoModelId?: string;
  onOpenRules?: () => void;
  onOpenMediaModels?: (kind: MediaModelKind) => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  project,
  projectMissing = false,
  onChangeProjectFolder,
  thread,
  allThreads = [],
  isDraftNewChat = false,
  projects,
  cliProviders,
  draftProjectId,
  draftPermissionMode,
  draftEngine,
  draftBrowserTarget,
  onDraftBrowserTarget,
  projectPickerOpenSignal = 0,
  onSelectDraftProject,
  onTriggerProjectPicker,
  onChangeDraftPermissionMode,
  onChangeDraftEngine,
  onSwitchThreadEngine,
  onOpenAgentProviders,
  runtime,
  modelsSyncing = false,
  voiceSettings,
  onSaveVoiceSettings,
  onNotify,
  providerDisplayNames,
  status,
  turnReviews,
  gitReviewFiles,
  rightPanelOpen,
  enabledSkillsCount,
  agentTeamEnabled,
  onToggleAgentTeam,
  queuedMessageMode = 'steer',
  sendMessageShortcut = 'enter',
  conversationSteps = 'default',
  telemetryEnabled = true,
  telemetryMode = 'bar',
  draftText,
  attachments,
  setAttachments,
  diffComments = [],
  onRemoveDiffComment,
  onClearDiffComments,
  onDraftChange,
  onAddProject,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onCloneThread,
  onExportHtml,
  onRestartRuntime,
  onToggleRightPanel,
  onOpenChangedFileDiff,
  codeReviewEnabled,
  codeReviewDialog,
  onOpenCodeReview,
  onContinueText,
  onSend,
  onAbort,
  onClearQueue,
  onChangePermissionMode,
  onSelectModel,
  onSelectThinking,
  onCompact,
  onBranchToNewChat,
  onRequestUndoMessage,
  composerFocusSignal = 0,
  onRespondExtensionUI,
  onCopyText,
  onAddQuote,
  onAskAboutQuote,
  onOpenSkills,
  rules = [],
  managedSkills = [],
  plugins = [],
  mediaModels = [],
  defaultImageModelId,
  defaultVideoModelId,
  onOpenRules,
  onOpenMediaModels,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastUserMsgIdRef = useRef<string | null>(null);

  useEffect(() => {
    setEditingTitle(false);
    setMoreMenuOpen(false);
    stickToBottomRef.current = true;
    setShowScrollDown(false);
    lastUserMsgIdRef.current = null;
  }, [thread?.id]);

  const handleTimelineWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0 && !(e.target instanceof Element && e.target.closest('.changed-files-list'))) {
      stickToBottomRef.current = false;
      const el = timelineRef.current;
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 40) {
        setShowScrollDown(true);
      }
    }
  };

  const handleTimelineScroll = () => {
    const el = timelineRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom <= 36) {
      stickToBottomRef.current = true;
      setShowScrollDown(false);
    } else if (distanceFromBottom > 72) {
      stickToBottomRef.current = false;
      setShowScrollDown(true);
    }
  };

  const scrollToBottom = (smooth = true) => {
    const el = timelineRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowScrollDown(false);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  useEffect(() => {
    const el = timelineRef.current;
    if (!el) return;

    // Re-stick cleanly when the user submits a new prompt
    const latestUserMsg = [...runtime.messages].reverse().find((m) => m.role === 'user');
    if (latestUserMsg && latestUserMsg.id !== lastUserMsgIdRef.current) {
      const hadPrevious = lastUserMsgIdRef.current !== null;
      lastUserMsgIdRef.current = latestUserMsg.id;
      if (hadPrevious) {
        stickToBottomRef.current = true;
        setShowScrollDown(false);
      }
    }

    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [runtime.messages, runtime.isStreaming, turnReviews, gitReviewFiles]);

  const reviewsByMessage = useMemo(() => matchTurnReviews(runtime.messages, turnReviews), [runtime.messages, turnReviews]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, []);

  const commitTitle = () => {
    if (thread && titleInput.trim() && titleInput.trim() !== thread.title) {
      onRenameThread(thread.id, titleInput.trim());
    }
    setEditingTitle(false);
  };

  if (isDraftNewChat || !project || !thread) {
    const isStandaloneDraft = draftProjectId === STANDALONE_CONVERSATIONS_PROJECT_ID;
    const chosenDraftProj = projects.find((p) => p.id === draftProjectId) ?? null;
    return (
      <div className="canvas-primary">
        <div className="chat-header codex-newchat-topbar">
          <div className="chat-header-left" />
          <div className="chat-header-right">
            <CodexTooltip
              label={rightPanelOpen ? '收起右侧面板' : '展开右侧面板'}
              shortcut="Ctrl+Shift+E"
              placement="bottom"
            >
              <button
                className={`icon-btn-sm ${rightPanelOpen ? 'active' : ''}`}
                onClick={() => onToggleRightPanel()}
              >
                <PanelToggleIcon side="right" open={rightPanelOpen} size={16} />
              </button>
            </CodexTooltip>
          </div>
        </div>

        <div className="codex-newchat-stage">
          <div className="codex-newchat-hero">
            <div className="codex-hero-mascot" aria-hidden="true">
              <svg width="52" height="52" viewBox="0 0 52 52" fill="none">
                <defs>
                  <linearGradient id="sigmaHeroStroke" x1="15" y1="14" x2="37" y2="38" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#1e293b" />
                    <stop offset="100%" stopColor="#64748b" />
                  </linearGradient>
                </defs>
                <rect
                  x="4"
                  y="4"
                  width="44"
                  height="44"
                  rx="13.5"
                  fill="none"
                  stroke="#dce2ec"
                  strokeWidth="1.35"
                />
                <rect
                  x="8.5"
                  y="8.5"
                  width="35"
                  height="35"
                  rx="9.5"
                  fill="none"
                  stroke="#edf1f7"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                />
                {/* Minimalist architectural geometric Sigma (Σ) glyph */}
                <path
                  d="M34.2 19.6V16.6H17.8L28.1 26L17.8 35.4H34.2V32.4"
                  stroke="url(#sigmaHeroStroke)"
                  strokeWidth="2.15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            {isStandaloneDraft ? (
              <h1 className="codex-newchat-heading">今天想聊点什么？</h1>
            ) : chosenDraftProj ? (
              <h1 className="codex-newchat-heading">
                我们应该在
                <button
                  type="button"
                  className="codex-hero-proj-link"
                  onClick={onTriggerProjectPicker}
                  title="点击切换项目"
                >
                  {chosenDraftProj.name}
                </button>
                中做些什么？
              </h1>
            ) : (
              <h1 className="codex-newchat-heading">今天想构建什么？</h1>
            )}
          </div>
        </div>

        <Composer
          disabled={false}
          draftBrowserTarget={draftBrowserTarget}
          onDraftBrowserTarget={onDraftBrowserTarget}
          isStreaming={false}
          isNewChat={true}
          engine={draftEngine}
          cliProviders={cliProviders}
          onChangeEngine={onChangeDraftEngine}
          onOpenAgentProviders={onOpenAgentProviders}
          projects={projects}
          selectedProjectId={draftProjectId}
          onSelectProject={onSelectDraftProject}
          onCreateProject={onAddProject}
          projectPickerOpenSignal={projectPickerOpenSignal}
          permissionMode={draftPermissionMode}
          currentModel={runtime.currentModel}
          availableModels={runtime.availableModels}
          modelsSyncing={modelsSyncing}
          voiceSettings={voiceSettings}
          onSaveVoiceSettings={onSaveVoiceSettings}
          onNotify={onNotify}
          providerDisplayNames={providerDisplayNames}
          thinkingLevel={runtime.thinkingLevel}
          availableThinkingLevels={runtime.availableThinkingLevels}
          agentTeamEnabled={agentTeamEnabled}
          onToggleAgentTeam={draftEngine === 'pi' ? onToggleAgentTeam : undefined}
          queuedMessageMode={queuedMessageMode}
          sendMessageShortcut={sendMessageShortcut}
          stats={null}
          commands={runtime.commands}
          codeReviewEnabled={codeReviewEnabled}
          onOpenCodeReview={onOpenCodeReview}
          rules={rules}
          managedSkills={managedSkills}
          plugins={plugins}
          allThreads={allThreads}
          mediaModels={mediaModels}
          defaultImageModelId={defaultImageModelId}
          defaultVideoModelId={defaultVideoModelId}
          activeProjectId={draftProjectId}
          onOpenRules={onOpenRules}
          onOpenMediaModels={onOpenMediaModels}
          onOpenSideChat={() => onAskAboutQuote('')}
          queuedSteering={[]}
          queuedFollowUp={[]}
          pendingDialog={codeReviewDialog}
          draftText={draftText}
          attachments={attachments}
          setAttachments={setAttachments}
          onDraftChange={onDraftChange}
          onSend={onSend}
          onAbort={onAbort}
          onClearQueue={onClearQueue}
          onChangePermissionMode={onChangeDraftPermissionMode}
          onSelectModel={onSelectModel}
          onSelectThinking={onSelectThinking}
          onCompact={onCompact}
          onRespondExtensionUI={onRespondExtensionUI}
        />
      </div>
    );
  }

  const activeEngine: AgentEngine = thread.engine ?? 'pi';
  const activeProviderCfg = cliProviders?.find((p) => p.id === activeEngine);
  const engineLabel =
    activeProviderCfg?.displayName ||
    (activeEngine === 'agy' ? 'Antigravity' : activeEngine === 'codex' ? 'Codex' : activeEngine === 'pi' ? 'Pi' : activeEngine);
  const { waiting: waitingForAssistant, inlineId, standalone, warning, continueId } = compactionStatus(runtime);
  const pendingMessage = runtime.messages.at(-1);
  const waitingChecklist = waitingForAssistant && pendingMessage?.role === 'user'
    ? previewPdfWorkbookChecklist(pendingMessage.text)
    : undefined;
  const waitingLabel = status?.state === 'starting'
    ? `正在启动 ${engineLabel}…`
    : runtime.preparingPrompt
      ? '正在准备对话…'
      : '';
  const waitingIsThinking = status?.state !== 'starting' && !runtime.preparingPrompt;

  return (
    <div className="canvas-primary">
      {/* Top Thread Header (Matches Codex screenshot header) */}
      <div className="chat-header">
        <div className="chat-header-left">
          {project.id === STANDALONE_CONVERSATIONS_PROJECT_ID ? (
            <MessageCircle size={15} strokeWidth={1.8} color="#5c6370" style={{ flexShrink: 0 }} />
          ) : (
            <Folder size={15} strokeWidth={1.8} color="#5c6370" style={{ flexShrink: 0 }} />
          )}
          {editingTitle ? (
            <input
              className="chat-header-title-input"
              autoFocus
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') setEditingTitle(false);
              }}
            />
          ) : (
            <span
              className="chat-header-title"
              onDoubleClick={() => {
                setTitleInput(thread.title);
                setEditingTitle(true);
              }}
              title="双击重命名对话"
            >
              {thread.title}
            </span>
          )}
          <span className="chat-header-project-tag" title={project.path}>
            {project.name}
          </span>
          {activeEngine !== 'pi' && (
            <span
              className={`chat-header-engine-badge engine-${activeEngine}`}
              title={`当前会话由本机官方 ${engineLabel} CLI 驱动`}
            >
              {engineLabel}
            </span>
          )}
          {status?.state === 'starting' && (
            <span style={{ fontSize: 11.5, color: '#2563eb', whiteSpace: 'nowrap', flexShrink: 0 }}>
              正在连接 {engineLabel}…
            </span>
          )}
          {status?.state === 'ready' && activeEngine === 'pi' && (
            <span
              style={{
                fontSize: 11.5,
                color: '#8b92a1',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
              onClick={onOpenSkills}
              title="点击管理本机隔离 Skills"
            >
              · {enabledSkillsCount} Skills
            </span>
          )}
        </div>

        <div className="chat-header-right" ref={moreMenuRef}>
          <CodexTooltip label="对话操作" placement="bottom" disabled={moreMenuOpen}>
            <button
              className="icon-btn-sm"
              onClick={() => setMoreMenuOpen((v) => !v)}
            >
              <MoreHorizontal size={16} />
            </button>
          </CodexTooltip>

          <CodexTooltip label="打开项目目录" placement="bottom">
            <button
              className="icon-btn-sm"
              onClick={() => window.piDesktop?.openInExplorer(project.path)}
            >
              <ArrowUpRight size={16} />
            </button>
          </CodexTooltip>

          <CodexTooltip label="变更审阅与 Diff" placement="bottom">
            <button
              className="icon-btn-sm"
              onClick={() => onToggleRightPanel('changes')}
            >
              <GitBranch size={15} />
            </button>
          </CodexTooltip>

          <CodexTooltip
            label={rightPanelOpen ? '收起右侧面板' : '展开右侧面板'}
            shortcut="Ctrl+Shift+E"
            placement="bottom"
          >
            <button
              className={`icon-btn-sm ${rightPanelOpen ? 'active' : ''}`}
              onClick={() => onToggleRightPanel()}
            >
              <PanelToggleIcon side="right" open={rightPanelOpen} size={16} />
            </button>
          </CodexTooltip>

          {moreMenuOpen && (
            <div className="titlebar-menu-dropdown" style={{ right: 0, left: 'auto', top: 34 }}>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setTitleInput(thread.title);
                  setEditingTitle(true);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Edit3 size={13} /> 重命名对话
                </span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onCloneThread();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <CopyPlus size={13} /> 克隆当前会话
                </span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onCompact();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={13} /> 压缩上下文
                </span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onExportHtml();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Download size={13} /> 导出为 HTML
                </span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  window.piDesktop?.openInVsCode(project.path);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <FileCode2 size={13} /> 用 VS Code 打开
                </span>
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onRestartRuntime();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <RefreshCw size={13} /> 重启 {engineLabel} 进程
                </span>
              </button>
              <div className="menu-divider" />
              <button
                className="menu-item danger"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onDeleteThread(thread.id);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Trash2 size={13} /> 删除对话
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Runtime Error Notice */}
      {status?.state === 'error' && status.error && (
        <div
          style={{
            margin: '12px 24px 0 24px',
            padding: '10px 14px',
            borderRadius: 11,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} />
            <span>{engineLabel} 运行时异常：{status.error}</span>
          </div>
          <button className="btn" style={{ padding: '4px 10px' }} onClick={onRestartRuntime}>
            重试连接
          </button>
        </div>
      )}

      {/* Conversation Timeline */}
      <div className="chat-timeline-wrap">
        <div
          className="chat-timeline"
          ref={timelineRef}
          onScroll={handleTimelineScroll}
          onWheel={handleTimelineWheel}
        >
        <ChatTextActions key={thread.id} className="chat-timeline-inner" onCopy={onCopyText}
          onAdd={onAddQuote} onAsk={onAskAboutQuote}>
          {runtime.messages.length > 0 ? (
            (() => {
              let userOrd = -1;
              let lastAssistantIdx = -1;
              for (let i = runtime.messages.length - 1; i >= 0; i -= 1) {
                if (runtime.messages[i].role === 'assistant') {
                  lastAssistantIdx = i;
                  break;
                }
              }
              const skillCatalog = [...managedSkills, ...plugins.flatMap((plugin) => plugin.skills)];
              let invokedSkill: string | undefined;
              let userPrompt = '';
              return runtime.messages.map((msg, msgIdx) => {
                if (msg.role === 'user') {
                  invokedSkill = msg.invokedSkill;
                  userPrompt = msg.text;
                }
                const skillNames = msg.role === 'assistant'
                  ? observedSkills(invokedSkill, msg.tools ?? [], skillCatalog)
                  : [];
                const currentUserOrd = msg.role === 'user' ? ++userOrd : -1;
                const record = reviewsByMessage.get(msg.id);
                const showGitFallback = turnReviews.length === 0 && !runtime.isStreaming &&
                  msgIdx === lastAssistantIdx && gitReviewFiles.length > 0;
                return (
                  <MessageItem
                    key={msg.id}
                    message={msg}
                    currentModel={runtime.currentModel}
                    onContinueText={msg.id === continueId && activeEngine === 'pi' && !projectMissing ? onContinueText : undefined}
                    initialChecklist={runtime.isStreaming && msg.isStreaming && !msg.mediaProgress && msgIdx === lastAssistantIdx
                      ? previewPdfWorkbookChecklist(userPrompt)
                      : undefined}
                    compacting={msg.id === inlineId}
                    compactionLabel={msg.id === inlineId ? runtime.activeStatusText : undefined}
                    conversationSteps={conversationSteps}
                    onCopy={onCopyText}
                    onBranchToNewChat={onBranchToNewChat}
                    skillNames={skillNames}
                    projectPath={project?.path}
                    changedFiles={record?.files ?? (showGitFallback ? gitReviewFiles : undefined)}
                    onOpenChangedCode={record || showGitFallback
                      ? (filePath, line) => onOpenChangedFileDiff(filePath, record?.id, line)
                      : undefined}
                    onUndoToMessage={
                      msg.role === 'user' && onRequestUndoMessage
                        ? () => onRequestUndoMessage(msgIdx, currentUserOrd)
                        : undefined
                    }
                    changedFilesFooter={record ? (
                      <ChangedFilesCard
                        key={record.id}
                        files={record.files}
                        projectPath={project?.path}
                        onReview={(filePath) => onOpenChangedFileDiff(filePath, record.id)}
                      />
                    ) : showGitFallback ? (
                      <ChangedFilesCard
                        files={gitReviewFiles}
                        source="git"
                        projectPath={project?.path}
                        onReview={onOpenChangedFileDiff}
                      />
                    ) : undefined}
                  />
                );
              });
            })()
          ) : runtime.loaded ? (
            <div style={{ paddingTop: 56, paddingBottom: 24 }}>
              <div style={{ fontSize: 20, fontWeight: 650, color: '#1a1d24', marginBottom: 6 }}>
                {project.name}
              </div>
              <div style={{ fontSize: 13, color: '#8b92a1', marginBottom: 22 }}>
                {project.path}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 10 }}>
                {[
                  {
                    title: '快速理解项目结构',
                    prompt: '请先阅读当前项目目录结构，简明总结核心模块和入口文件。',
                  },
                  {
                    title: '检查当前代码变更',
                    prompt: '检查当前项目的 git 状态与最近改动，指出可能存在的问题。',
                  },
                  {
                    title: '排查并修复 Bug',
                    prompt: '帮我定位项目中最近的报错或异常，并给出修改方案。',
                  },
                  {
                    title: '规划新功能实现',
                    prompt: '我想在这个项目里新增一个功能，先帮我梳理现有架构并给出实现计划。',
                  },
                ].map((card) => (
                  <button
                    key={card.title}
                    onClick={() => onDraftChange(card.prompt)}
                    style={{
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: 12,
                      border: '1px solid var(--border-card)',
                      background: 'var(--bg-elevated)',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 3 }}>
                      {card.title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                      {card.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {standalone && (
            <CompactionNotice pending label={runtime.activeStatusText} />
          )}
          {waitingForAssistant && (
            waitingIsThinking ? (
              <LiveThinkingStatus waitingFor={runtime.currentModel} startedAt={runtime.runStartedAt} />
            ) : (
              <div className="chat-awaiting-reply" role="status">
                <span className="thread-status-dot" aria-hidden="true" />
                {waitingLabel}
              </div>
            )
          )}
          {waitingChecklist && <RunChecklist items={waitingChecklist} isStreaming following preview />}
          {!runtime.isStreaming && turnReviews.length === 0 &&
            !runtime.messages.some((m) => m.role === 'assistant') && (
              <ChangedFilesCard
                key={thread.id}
                files={gitReviewFiles}
                source="git"
                projectPath={project?.path}
                onReview={onOpenChangedFileDiff}
              />
            )}
        </ChatTextActions>
        </div>
        <OverlayScrollbar scrollRef={timelineRef} contentKey={thread.id} />
        {showScrollDown && (
          <button
            type="button"
            className="scroll-to-bottom-btn"
            onClick={() => scrollToBottom(true)}
            title="回到底部最新内容"
          >
            <ArrowDown size={15} strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Missing Project Folder Quiet Notice */}
      {projectMissing && project && (
        <div className="chat-missing-project-banner" role="status">
          <div className="chat-missing-project-text">
            <FolderOpen size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>
              本地文件夹已被删除或移动（<code>{project.path}</code>），当前仅可查看历史对话。
            </span>
          </div>
          {onChangeProjectFolder && (
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
              onClick={() => onChangeProjectFolder(project.id)}
            >
              更改项目目录…
            </button>
          )}
        </div>
      )}

      {warning && !projectMissing && <div className="chat-missing-project-banner" role="status">{warning}</div>}
      {/* Bottom Floating Codex Composer */}
      <Composer
        disabled={!thread || projectMissing}
        threadId={thread.id}
        isStreaming={runtime.isStreaming}
        engine={activeEngine}
        cliProviders={cliProviders}
        onChangeEngine={onSwitchThreadEngine}
        onOpenAgentProviders={onOpenAgentProviders}
        permissionMode={thread.permissionMode}
        permissionModeLocked={thread.codeReview}
        currentModel={runtime.currentModel}
        availableModels={runtime.availableModels}
        modelsSyncing={modelsSyncing}
        voiceSettings={voiceSettings}
        onSaveVoiceSettings={onSaveVoiceSettings}
        onNotify={onNotify}
        latestAssistantReply={
          (() => {
            const lastAssist = [...runtime.messages]
              .reverse()
              .find((m) => m.role === 'assistant');
            const text = (lastAssist?.text || '').trim();
            return lastAssist && text ? { id: lastAssist.id, text } : null;
          })()
        }
        providerDisplayNames={providerDisplayNames}
        thinkingLevel={runtime.thinkingLevel}
        availableThinkingLevels={runtime.availableThinkingLevels}
        agentTeamEnabled={agentTeamEnabled}
        onToggleAgentTeam={activeEngine === 'pi' ? onToggleAgentTeam : undefined}
        queuedMessageMode={queuedMessageMode}
        sendMessageShortcut={sendMessageShortcut}
        stats={runtime.stats}
        telemetry={runtime.telemetry}
        telemetryEnabled={telemetryEnabled}
        telemetryMode={telemetryMode}
        turnCount={runtime.messages.filter((m) => m.role === 'user').length}
        commands={runtime.commands}
        codeReviewEnabled={codeReviewEnabled}
        onOpenCodeReview={onOpenCodeReview}
        rules={rules}
        managedSkills={managedSkills}
        plugins={plugins}
        allThreads={allThreads}
        projects={projects}
        mediaModels={mediaModels}
        defaultImageModelId={defaultImageModelId}
        defaultVideoModelId={defaultVideoModelId}
        activeProjectId={project?.id ?? null}
        onOpenRules={onOpenRules}
        onOpenMediaModels={onOpenMediaModels}
        onOpenSideChat={() => onAskAboutQuote('')}
        queuedSteering={runtime.queuedSteering}
        queuedFollowUp={runtime.queuedFollowUp}
        pendingDialog={runtime.pendingDialogs[0] ?? codeReviewDialog}
        draftText={draftText}
        focusSignal={composerFocusSignal}
        attachments={attachments}
        setAttachments={setAttachments}
        diffComments={diffComments}
        onRemoveDiffComment={onRemoveDiffComment}
        onClearDiffComments={onClearDiffComments}
        onDraftChange={onDraftChange}
        onSend={onSend}
        onAbort={onAbort}
        onClearQueue={onClearQueue}
        onChangePermissionMode={onChangePermissionMode}
        onSelectModel={onSelectModel}
        onSelectThinking={onSelectThinking}
        onCompact={onCompact}
        onRespondExtensionUI={onRespondExtensionUI}
      />
    </div>
  );
};
