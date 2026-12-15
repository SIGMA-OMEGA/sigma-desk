import type { BrowserControlState } from '../../electron/browser-protocol';
export { STANDALONE_CONVERSATIONS_PROJECT_ID } from '../../electron/types';
import type {
  QueuedMessageMode,
  SendMessageShortcut,
  BrowserHistoryEntry,
  BrowserSettings,
  CodeReviewRefs,
  CodeReviewTarget,
  FetchProviderModelsRequest,
  ImageModelPriceRate,
  InstalledPlugin,
  ManagedRule,
  MediaModelConfig,
  MediaModelKind,
  MediaModelProtocol,
  MemoryItem,
  MemoryKind,
  MemorySettings,
  MemorySnapshot,
  OfficialImagePrice,
  OfficialModelPrice,
  OfficialPriceTier,
  OfficialPricingUpdate,
  PluginAuthGuide,
  PluginCatalogItem,
  PluginEnvField,
  PluginMcpServerSpec,
  RuleActivation,
  RuleScope,
  SavePluginEnvResult,
  TurnChangesRecord,
  UserQuestion,
} from '../../electron/types';
export type {
  QueuedMessageMode,
  SendMessageShortcut,
  SavePluginEnvResult,
  CodeReviewRefs,
  CodeReviewTarget,
  BrowserHistoryEntry,
  BrowserSettings,
  ImageModelPriceRate,
  InstalledPlugin,
  ManagedRule,
  MediaModelConfig,
  MediaModelKind,
  MediaModelProtocol,
  MemoryItem,
  MemoryKind,
  MemorySettings,
  MemorySnapshot,
  OfficialImagePrice,
  OfficialModelPrice,
  OfficialPriceTier,
  OfficialPricingUpdate,
  PluginAuthGuide,
  PluginCatalogItem,
  PluginEnvField,
  PluginMcpServerSpec,
  RuleActivation,
  RuleScope,
  TurnChangesRecord,
} from '../../electron/types';

export type PermissionMode = 'full' | 'readonly' | 'approve';
export type AgentEngine = string;
export type CliProtocolKind = 'pi-rpc' | 'codex-app-server' | 'acp';

export interface CliProviderConfig {
  id: string;
  presetId: string;
  displayName: string;
  enabled: boolean;
  protocol: CliProtocolKind;
  binaryPath?: string;
  args?: string[];
  apiKey?: string;
  builtIn?: boolean;
}

export type CliLoginMode = 'in-app-code' | 'terminal-oauth' | 'api-key' | 'pi-oauth';

export interface CliEngineInfo {
  engine: string;
  presetId: string;
  name: string;
  protocol: string;
  protocolKind: CliProtocolKind;
  enabled: boolean;
  installed: boolean;
  version: string | null;
  resolvedPath: string | null;
  loggedIn: boolean;
  authState: 'authenticated' | 'unchecked' | 'unauthenticated' | 'not_installed';
  authDetail: string;
  loginModes: CliLoginMode[];
  apiKeyEnvVar?: string;
  hasSavedApiKey?: boolean;
  installCommand: string;
  loginCommand: string;
  configHint: string;
  binaryPath: string;
  args: string[];
  builtIn: boolean;
  error?: string;
  detectionFailed?: boolean;
}

export interface CatalogLocalDetection {
  presetId: string;
  status: 'installed' | 'config_found' | 'not_found';
  resolvedPath?: string;
  detail?: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  path: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  gitEnabled?: boolean;
  skillOverrides?: Record<string, boolean>;
}

export interface ThreadItem {
  id: string;
  projectId: string;
  title: string;
  sessionFile: string;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  pinnedAt?: number;
  archived?: boolean;
  archivedAt?: number;
  permissionMode: PermissionMode;
  codeReview?: true;
  engine?: AgentEngine;
  externalSessionId?: string;
  lastModelLabel?: string;
  lastThinkingLevel?: string;
}

export type SkillCliScope = 'all' | 'specific';

export interface ManagedSkill {
  sourceUrl?: string;
  id: string;
  name: string;
  description: string;
  category?: string;
  path: string;
  origin: 'managed' | 'linked';
  enabled: boolean;
  disableModelInvocation?: boolean;
  cliScope?: SkillCliScope;
  targetEngines?: string[];
  updatedAt: number;
}

export interface SkillDocument {
  id: string;
  name: string;
  description: string;
  body: string;
  rawContent: string;
  disableModelInvocation: boolean;
  path: string;
  origin: 'managed' | 'linked';
  enabled: boolean;
  cliScope: SkillCliScope;
  targetEngines: string[];
}

export interface DiscoveredExternalSkill {
  name: string;
  description: string;
  path: string;
  sourceLabel: string;
  alreadyImported: boolean;
}

export interface AutomationItem {
  id: string;
  name: string;
  description: string;
  projectId: string;
  prompt: string;
  createdAt: number;
  lastRunAt?: number;
}

export interface AgentTeamRoleModels {
  scout?: string;
  planner?: string;
  worker?: string;
  reviewer?: string;
}

export type PricingCurrency = 'CNY' | 'USD';

export type VoiceSttEngine = 'local-paraformer' | 'api';

export interface VoiceSettings {
  sttEngine?: VoiceSttEngine;
  localParaformerDefaultApplied?: boolean;
  sttBaseUrl?: string;
  sttApiKey?: string;
  sttModel?: string;
  sttLanguage?: string;
  autoSpeakInVoiceMode?: boolean;
  ttsRate?: number;
}

export interface VoiceModelCandidate {
  ref: string;
  provider: string;
  providerLabel: string;
  modelId: string;
  label: string;
  audioRecommended: boolean;
}

export interface AppearanceThemePalette {
  preset: string;
  background: string;
  foreground: string;
  accent: string;
}

export type TelemetryDisplayMode = 'compact' | 'bar';

export interface AppearanceSettings {
  conversationSteps?: 'default' | 'verbose';
  telemetryEnabled?: boolean;
  telemetryMode?: TelemetryDisplayMode;
  theme?: 'system' | 'light' | 'dark';
  contrast?: 'default' | 'strong';
  font?: 'system' | 'inter' | 'serif' | 'mono';
  fontSize?: number;
  lightTheme?: AppearanceThemePalette;
  darkTheme?: AppearanceThemePalette;
  conversationWidth?: 'narrow' | 'default' | 'wide' | 'fill';
  screenReaderMode?: boolean;
}

export interface AppSettings {
  piBinaryPath: string;
  autoDiscoverLocalModels?: boolean;
  localModelPorts?: number[];
  codexBinaryPath?: string;
  agyBinaryPath?: string;
  defaultEngine?: AgentEngine;
  cliProviders?: CliProviderConfig[];
  cliAuthVerifiedAt?: Record<string, number>;
  mediaModels?: MediaModelConfig[];
  defaultImageModelId?: string;
  defaultVideoModelId?: string;
  autoDetectMediaIntent?: boolean;
  voice?: VoiceSettings;
  memory?: MemorySettings;
  browser?: BrowserSettings;
  appearance?: AppearanceSettings;
  defaultPermissionMode: PermissionMode;
  queuedMessageMode?: QueuedMessageMode;
  sendMessageShortcut?: SendMessageShortcut;
  appendSystemPrompt: string;
  autoCompaction: boolean;
  enhancedCompaction?: boolean;
  autoRetry: boolean;
  agentTeamEnabled: boolean;
  agentTeamAllowDynamicModels: boolean;
  agentTeamRoleModels: AgentTeamRoleModels;
  disableContextFiles: boolean;
  disableMcp: boolean;
  disableExtensions: boolean;
  userDisplayName: string;
  userInitials: string;
  seededBuiltinSkillIds?: string[];
  usageDisplayCurrency?: PricingCurrency;
  usdToCnyRate?: number;
  officialModelPricing?: Record<string, OfficialModelPrice>;
  officialImagePricing?: Record<string, OfficialImagePrice>;
  imageModelPricing?: Record<string, ImageModelPriceRate>;
  modelPricing?: Record<
    string,
    {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      explicitZero?: boolean;
      currency?: PricingCurrency;
    }
  >;
}

export interface AppStoreData {
  projects: ProjectItem[];
  threads: ThreadItem[];
  skills: ManagedSkill[];
  plugins: InstalledPlugin[];
  rules: ManagedRule[];
  automations: AutomationItem[];
  settings: AppSettings;
}

export interface PiRuntimeStatus {
  threadId: string;
  engine?: AgentEngine;
  state: 'stopped' | 'starting' | 'ready' | 'streaming' | 'error';
  error?: string;
  pid?: number;
  enabledSkillCount: number;
  agentTeamLoaded?: boolean;
  stderrTail: string[];
}

export interface PiInstallInfo {
  found: boolean;
  version: string | null;
  commandLabel: string;
  resolvedPath: string | null;
  error?: string;
}

export interface PiModel {
  id: string;
  baseUrl?: string;
  name?: string;
  provider: string;
  contextWindow?: number;
  reasoning?: boolean;
  supportedEfforts?: string[];
}

export type UsageTimeRange = 'all' | '30d' | '7d' | 'today';

export interface TokenCostBucket {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: number;
  costUsd: number;
  costCny: number;
  turns: number;
  toolCalls: number;
}

export interface ModelPriceRate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  currency?: PricingCurrency;
  explicitZero?: boolean;
}

export interface ModelUsageRow extends TokenCostBucket {
  key: string;
  provider: string;
  model: string;
  lastUsedAt: number;
  hasPricing: boolean;
  unpricedTokens: number;
  isSubscription: boolean;
  currency: PricingCurrency;
  nativeCost: number;
  officialPrice?: OfficialModelPrice;
  pricingRate?: ModelPriceRate;
}

export interface ProjectThreadUsage {
  threadId: string;
  title: string;
  totalTokens: number;
  cost: number;
  costUsd: number;
  costCny: number;
  hasPricing: boolean;
  turns: number;
  updatedAt: number;
}

export interface ProjectUsageRow extends TokenCostBucket {
  projectId: string;
  projectName: string;
  projectPath: string;
  threadCount: number;
  activeThreadCount: number;
  hasPricing: boolean;
  models: ModelUsageRow[];
  topThreads: ProjectThreadUsage[];
  lastUsedAt: number;
}

export interface UsageAnalyticsReport {
  range: UsageTimeRange;
  generatedAt: number;
  totals: TokenCostBucket & {
    projectCount: number;
    activeProjectCount: number;
    threadCount: number;
    activeThreadCount: number;
    modelCount: number;
  };
  byModel: ModelUsageRow[];
  byImageModel: Array<{
    key: string;
    provider: string;
    model: string;
    apiHost?: string;
    inputImages: number;
    outputImages: number;
    outputTokens: number;
    unpricedImages: number;
    costUsd: number;
    costCny: number;
    sourceUrl?: string;
    billingMode?: 'per-image' | 'per-token';
    pricingRate?: ImageModelPriceRate;
    officialPrice?: OfficialImagePrice;
  }>;
  byProject: ProjectUsageRow[];
}

export interface CliQuotaWindow {
  id: string;
  label: string;
  usedPercent: number;
  remainingPercent: number;
  windowMinutes?: number;
  resetsAt?: number;
}

export interface CliQuotaItem {
  engineId: string;
  presetId: string;
  displayName: string;
  status: 'available' | 'waiting' | 'unsupported';
  sourceLabel?: string;
  planLabel?: string;
  creditsLabel?: string;
  updatedAt?: number;
  windows: CliQuotaWindow[];
  note?: string;
  syncError?: string;
}

export interface PiSessionStats {
  userMessages?: number;
  assistantMessages?: number;
  toolCalls?: number;
  tokens?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost?: number;
  contextUsage?: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
  };
}

export interface PiSlashCommand {
  name: string;
  description?: string;
  source: 'extension' | 'prompt' | 'skill';
}

export interface ToolActivity {
  id: string;
  name: string;
  args: Record<string, any>;
  status: 'running' | 'done' | 'error';
  output?: string;
  durationMs?: number;
  images?: Array<{ data: string; mimeType: string; filePath?: string; name?: string }>;
}

export interface PlanChecklistItem {
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
}

export interface AssistantStep {
  kind: 'thought' | 'commentary' | 'tool' | 'compaction';
  id: string;
  text?: string;
  isStreaming?: boolean;
  toolId?: string;
}

export interface MediaSendOverride {
  kind: MediaModelKind;
  modelConfigId?: string;
  aspectRatio?: string;
  duration?: number;
}

export interface UIMessage {
  truncation?: 'text' | 'tool' | 'empty';
  id: string;
  role: 'user' | 'assistant' | 'bash' | 'system' | 'compaction';
  text: string;
  thinking?: string;
  invokedSkill?: string;
  steps?: AssistantStep[];
  planSteps?: PlanChecklistItem[];
  images?: Array<{ data: string; mimeType: string; filePath?: string; name?: string }>;
  videos?: Array<{ filePath: string; fileName?: string; mimeType?: string }>;
  mediaProgress?: { kind: MediaModelKind; percent: number; message: string; modelName?: string };
  tools?: ToolActivity[];
  timestamp: number;
  durationMs?: number;
  isStreaming?: boolean;
  isError?: boolean;
  errorMessage?: string;
  modelLabel?: string;
  entryId?: string;
  bashCommand?: string;
  bashExitCode?: number;
}

export interface ExtensionUIDialogRequest {
  id: string;
  method: 'select' | 'confirm' | 'input' | 'editor' | 'question';
  title: string;
  message?: string;
  options?: string[];
  questions?: UserQuestion[];
  placeholder?: string;
  prefill?: string;
  timeout?: number;
}

export interface GitChangedFile {
  status: string;
  path: string;
  staged: boolean;
  added?: number;
  removed?: number;
}

export interface WorkspaceNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: WorkspaceNode[];
}

export interface AttachmentItem {
  name: string;
  path: string;
  kind: 'image' | 'file';
  mimeType?: string;
  base64?: string;
}

interface ImageFileSource {
  filePath?: string;
  dataUrl?: string;
  name?: string;
}

export interface TelemetrySamplePoint {
  tokPerSec: number;
  cacheHitPct?: number;
  ttftMs?: number;
  replyDurationMs?: number;
}

export interface ThreadTelemetry {
  requestStartedAt?: number;
  firstTokenAt?: number;
  completedAt?: number;
  ttftMs?: number;
  replyDurationMs?: number;
  windowFirstAt?: number;
  windowLastAt?: number;
  windowChars?: number;
  turnSampleChars?: number;
  turnSampleMs?: number;
  streamTokPerSec?: number;
  totalSampleChars?: number;
  totalSampleMs?: number;
  avgTokPerSec?: number;
  peakTokPerSec?: number;
  history?: TelemetrySamplePoint[];
}

export interface ThreadRuntimeData {
  messages: UIMessage[];
  availableModels: PiModel[];
  currentModel: PiModel | null;
  thinkingLevel: string;
  availableThinkingLevels: string[];
  stats: PiSessionStats | null;
  telemetry?: ThreadTelemetry;
  commands: PiSlashCommand[];
  isStreaming: boolean;
  isCompacting: boolean;
  queuedSteering: string[];
  queuedFollowUp: string[];
  pendingDialogs: ExtensionUIDialogRequest[];
  activeStatusText?: string;
  runStartedAt?: number;
  preparingPrompt?: boolean;
  loaded: boolean;
}

export type ActiveNavSection = 'chat' | 'plugins' | 'automations' | 'settings';
export type RightPanelTab = 'newtab' | 'changes' | 'files' | 'tree' | 'bash';

declare global {
  interface Window {
    piDesktop: {
      windowMinimize: () => Promise<void>;
      windowToggleMaximize: () => Promise<boolean>;
      windowClose: () => Promise<void>;
      windowIsMaximized: () => Promise<boolean>;
      getAppVersion?: () => Promise<string>;
      getDiagnosticsReport: () => Promise<{ text: string; count: number; persisted: boolean } | null>;
      exportDiagnosticsReport: () => Promise<boolean>;
      openDiagnosticsFeedback: () => Promise<boolean>;
      checkForUpdates: () => Promise<void>;
      getUpdateVersion: () => Promise<string | null>;
      onUpdateVersion: (cb: (version: string | null) => void) => () => void;
      discoverLocalModels: (manual?: boolean) => Promise<{ found: number; added: number; error?: string }>;
      discoverLanModels: () => Promise<{
        services: Array<{
          host: string;
          port: number;
          serviceName: string;
          baseUrl: string;
          requiresAuth: boolean;
          models: Array<{
            id: string;
            name: string;
            input?: ('text' | 'image')[];
            reasoning?: boolean;
            contextWindow?: number;
            maxTokens?: number;
          }>;
        }>;
        scannedHosts: number;
        subnets: string[];
      }>;
      onWindowMaximizedChange: (cb: (maximized: boolean) => void) => () => void;

      getStore: () => Promise<AppStoreData>;
      onStoreChanged: (cb: (payload: { reason: string }) => void) => () => void;
      getMemorySnapshot: () => Promise<MemorySnapshot>;
      upsertMemory: (input: {
        id?: string;
        kind: MemoryKind;
        content: string;
        projectId?: string;
        tags?: string[];
      }) => Promise<{ item: MemoryItem; deduplicated: boolean }>;
      deleteMemory: (id: string) => Promise<boolean>;
      clearAllMemories: () => Promise<boolean>;
      learnRecentMemories: (forceRescan?: boolean) => Promise<{
        scannedThreads: number;
        addedCount: number;
        updatedCount: number;
        totalMemories: number;
      }>;
      syncExternalCliMemories: () => Promise<{
        scannedFiles: string[];
        addedCount: number;
        updatedCount: number;
        totalMemories: number;
      }>;
      openMemoryFolder: () => Promise<string>;
      getBrowserControlState: (threadId?: string) => Promise<BrowserControlState>;
      makeBrowserPairCode: () => Promise<{ code: string; expiresAt: number }>;
      revokeBrowserProfile: (id: string) => Promise<void>;
      showBrowserExtension: () => Promise<string>;
      registerBrowserGuest: (guestId: number, panelId: string) => Promise<void>;
      selectBrowserTarget: (threadId: string, tabId: string | null, expectedUrl?: string) => Promise<BrowserControlState>;
      onActivateBrowserGuest: (cb: (panelId: string) => void) => () => void;
      onBrowserStateChanged: (cb: () => void) => () => void;
      getBrowserState: () => Promise<{
        defaultDownloadDir: string;
        history: BrowserHistoryEntry[];
      }>;
      pickBrowserDownloadDir: () => Promise<string | null>;
      recordBrowserHistory: (entry: { url: string; title?: string }) => Promise<boolean>;
      clearBrowserHistory: () => Promise<boolean>;
      getUsageAnalytics: (range?: UsageTimeRange, forceRefresh?: boolean) => Promise<UsageAnalyticsReport>;
      updateOfficialPricing: (range: UsageTimeRange) => Promise<OfficialPricingUpdate>;
      getCliQuotas: (forceRefresh?: boolean) => Promise<CliQuotaItem[]>;
      updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;

      pickProjectFolder: () => Promise<string | null>;
      resolveDroppedFolders: (paths: string[]) => Promise<{ folders: string[]; ignoredCount: number }>;
      getPathForFile: (file: File) => string;
      addProject: (
        folderPath: string,
        name?: string,
        createSubfolder?: boolean
      ) => Promise<ProjectItem>;
      updateProject: (id: string, patch: Partial<Omit<ProjectItem, 'gitEnabled'>>) => Promise<ProjectItem | null>;
      setProjectGitEnabled: (id: string, enabled: boolean) => Promise<ProjectItem | null>;
      createProjectSubfolder: (id: string) => Promise<ProjectItem | null>;
      checkProjectsExistence: () => Promise<Record<string, boolean>>;
      removeProject: (id: string) => Promise<boolean>;
      openInExplorer: (targetPath: string) => Promise<boolean>;
      showInFolder: (targetPath: string) => Promise<boolean>;
      openWithDialog: (targetPath: string) => Promise<boolean>;
      saveFileAs: (targetPath: string) => Promise<{
        ok: boolean;
        cancelled?: boolean;
        savedPath?: string;
        error?: string;
      }>;
      copyFileContent: (targetPath: string) => Promise<{
        ok: boolean;
        kind?: 'text' | 'image' | 'file' | 'path';
        error?: string;
      }>;
      checkFilesExist: (paths: string[]) => Promise<Record<string, boolean>>;
      showImageInFolder: (source: ImageFileSource) => Promise<boolean>;
      startImageDrag: (source: ImageFileSource) => void;
      downloadImageUrl: (url: string) => Promise<void>;
      readLocalImage: (rawPath: string) => Promise<{
        ok: boolean;
        dataUrl?: string;
        mimeType?: string;
        filePath?: string;
        fileName?: string;
        error?: string;
      }>;
      openExternalUrl: (url: string) => Promise<boolean>;
      openInVsCode: (targetPath: string) => Promise<boolean>;
      openInGitBash: (targetPath: string) => Promise<boolean>;

      createThread: (
        projectId: string,
        title?: string,
        permissionMode?: PermissionMode,
        engine?: AgentEngine
      ) => Promise<ThreadItem>;
      updateThread: (id: string, patch: Partial<ThreadItem>) => Promise<ThreadItem | null>;
      archiveThread: (id: string) => Promise<ThreadItem | null>;
      unarchiveThread: (id: string) => Promise<ThreadItem | null>;
      removeThread: (id: string) => Promise<boolean>;
      readThreadCachedMessages: (threadId: string) => Promise<{ messages: any[] }>;
      branchThreadToNewChat: (
        threadId: string,
        messageTimestamp?: number
      ) => Promise<ThreadItem>;
      inspectThreadUndo: (
        threadId: string,
        messageTimestamp: number
      ) => Promise<{
        reversibleFiles: Array<{
          path: string;
          action: 'restore' | 'delete' | 'recreate';
          added?: number;
          removed?: number;
        }>;
        unreversibleFiles: string[];
      }>;
      undoThreadToMessage: (
        threadId: string,
        payload: {
          userMessageIndex: number;
          messageTimestamp: number;
          messageText?: string;
          revertFiles?: boolean;
        }
      ) => Promise<{
        ok?: boolean;
        cancelled?: boolean;
        restoredCount: number;
        deletedCount: number;
        skippedCount: number;
      }>;

      checkCliEngines: () => Promise<{
        hostname: string;
        checkedAt: number;
        engines: CliEngineInfo[];
      }>;
      scanLocalCliCatalog: () => Promise<Record<string, CatalogLocalDetection>>;
      loginCliEngine: (
        engine: AgentEngine
      ) => Promise<{ started: boolean; mode?: 'in-app' | 'terminal'; needsCodeInput?: boolean }>;
      submitCliLoginCode: (
        engine: AgentEngine,
        code: string
      ) => Promise<{ ok: boolean; error?: string }>;
      cancelCliLogin: (engine: AgentEngine) => Promise<boolean>;
      logoutCliEngine: (engine: AgentEngine) => Promise<{ ok: boolean; message?: string }>;
      saveCliEngineApiKey: (engine: AgentEngine, apiKey: string) => Promise<{ ok: boolean }>;
      onCliLoginEvent: (
        cb: (payload: {
          engine: string;
          state: 'starting' | 'waiting_input' | 'verifying' | 'success' | 'error' | 'cancelled';
          authUrl?: string;
          needsCodeInput?: boolean;
          output: string;
          error?: string;
        }) => void
      ) => () => void;
      installCliEngine: (engine: AgentEngine) => Promise<{ started: boolean }>;
      testCliEngine: (engine: AgentEngine) => Promise<{
        ok: boolean;
        agentName?: string;
        version?: string;
        modelsCount?: number;
        detail?: string;
        error?: string;
      }>;

      checkPiInstall: () => Promise<PiInstallInfo>;
      listAvailableModels: () => Promise<PiModel[]>;
      connectThread: (threadId: string, forceRestart?: boolean) => Promise<PiRuntimeStatus>;
      stopThreadRuntime: (threadId: string) => Promise<boolean>;
      getRuntimeStatus: (threadId: string) => Promise<PiRuntimeStatus>;
      rpcCommand: (
        threadId: string,
        command: Record<string, any>,
        timeoutMs?: number
      ) => Promise<any>;
      sendExtensionUIResponse: (
        threadId: string,
        response: Record<string, any>
      ) => Promise<boolean>;
      pickAttachmentFiles: () => Promise<AttachmentItem[]>;

      onPiEvent: (cb: (payload: { threadId: string; event: Record<string, any> }) => void) => () => void;
      onPiStatus: (cb: (payload: { status: PiRuntimeStatus }) => void) => () => void;

      listSkills: () => Promise<ManagedSkill[]>;
      readSkill: (skillId: string) => Promise<SkillDocument | null>;
      createSkill: (input: {
        name: string;
        description: string;
        body: string;
        disableModelInvocation?: boolean;
        cliScope?: SkillCliScope;
        targetEngines?: string[];
        enabled?: boolean;
      }) => Promise<ManagedSkill>;
      updateSkill: (
        skillId: string,
        input: {
          name?: string;
          description?: string;
          body?: string;
          rawContent?: string;
          disableModelInvocation?: boolean;
          cliScope?: SkillCliScope;
          targetEngines?: string[];
          enabled?: boolean;
        }
      ) => Promise<ManagedSkill | null>;
      toggleSkill: (skillId: string, enabled: boolean) => Promise<ManagedSkill | null>;
      deleteSkill: (skillId: string, deleteFiles?: boolean) => Promise<boolean>;
      pickSkillPath: (kind: 'folder' | 'file') => Promise<string | null>;
      importSkill: (sourcePath: string, mode: 'copy' | 'link', singleFile?: boolean) => Promise<ManagedSkill>;
      scanExternalSkills: (projectPath?: string) => Promise<DiscoveredExternalSkill[]>;
      openSkillsFolder: () => Promise<string>;
      importGitHubSkill: (url: string) => Promise<ManagedSkill>;
      listPluginCatalog: () => Promise<PluginCatalogItem[]>;
      installLibraryPlugin: (id: string) => Promise<InstalledPlugin>;
      createPlugin: (input: { name: string; description: string; skillName: string; instructions: string }) => Promise<InstalledPlugin>;
      importPluginFolder: () => Promise<InstalledPlugin | null>;
      importGitHubPlugin: (url: string) => Promise<InstalledPlugin>;
      togglePlugin: (id: string, enabled: boolean) => Promise<InstalledPlugin>;
      savePluginEnv: (id: string, envValues: Record<string, string>) => Promise<SavePluginEnvResult>;
      getPluginEnvMcpStatus: (id: string) => Promise<SavePluginEnvResult['mcpSync']>;
      authPluginMcp: (
        serverKey: string
      ) => Promise<{ started: boolean; authUrl?: string; error?: string }>;
      browserLoginPlugin: (pluginId: string) => Promise<{
        mode: 'imported' | 'device-flow' | 'web-prefilled' | 'cli-browser' | 'error';
        saved?: boolean;
        userCode?: string;
        authUrl?: string;
        message?: string;
        error?: string;
      }>;
      onPluginBrowserLoginEvent: (
        cb: (payload: {
          pluginId: string;
          type: 'device_code' | 'success' | 'error';
          userCode?: string;
          verificationUri?: string;
          message?: string;
        }) => void
      ) => () => void;
      getPluginMcpAuthStatus: () => Promise<Record<string, boolean>>;
      onPluginMcpAuthChanged: (
        cb: (payload: { serverKey: string; authorized: boolean }) => void
      ) => () => void;
      removePlugin: (id: string) => Promise<void>;
      openPluginFolder: (id: string) => Promise<void>;
      copyPluginSkill: (pluginId: string, name: string) => Promise<ManagedSkill>;

      listRules: () => Promise<ManagedRule[]>;
      upsertRule: (
        input: Omit<ManagedRule, 'id' | 'updatedAt'> & { id?: string }
      ) => Promise<ManagedRule>;
      deleteRule: (id: string) => Promise<boolean>;

      getVoiceCapabilities: () => Promise<{
        activeEngine: VoiceSttEngine;
        hasLocalParaformer: boolean;
        localParaformerLabel?: string;
        hasSttApi: boolean;
        sttLabel?: string;
      }>;
      installLocalVoiceModel: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
      onLocalVoiceInstallProgress: (cb: (progress: import('../../electron/voice-runtime-installer').VoiceModelProgress) => void) => () => void;
      warmupLocalVoice: () => Promise<{ ok: boolean; loadMs?: number; error?: string }>;
      transcribeAudio: (input: {
        audioBase64: string;
        mimeType?: string;
        language?: string;
      }) => Promise<{
        ok: boolean;
        text?: string;
        providerLabel?: string;
        needsSetup?: boolean;
        error?: string;
      }>;
      startLocalVoiceStream: () => Promise<{ ok: boolean; error?: string }>;
      sendLocalVoicePcm: (pcmBase64: string) => void;
      stopLocalVoiceStream: () => Promise<boolean>;
      onVoiceStreamEvent: (
        cb: (payload: {
          type: 'ready' | 'hypothesis' | 'final' | 'error' | 'ended';
          text?: string;
          loadMs?: number;
          message?: string;
        }) => void
      ) => () => void;

      listWorkspaceFiles: (rootPath: string) => Promise<WorkspaceNode[]>;
      readWorkspaceFile: (
        filePath: string,
        projectPath?: string
      ) => Promise<{ content: string; truncated: boolean; size: number; resolvedPath?: string }>;
      getGitStatus: (
        projectId: string
      ) => Promise<{ isGitRepo: boolean; branch: string; files: GitChangedFile[] }>;
      getGitDiff: (projectId: string, filePath?: string) => Promise<string>;
      getTurnChanges: (threadId: string) => Promise<TurnChangesRecord[]>;
      getTurnDiff: (threadId: string, filePath?: string, recordId?: string) => Promise<string>;
      getCodeReviewRefs: (projectId: string) => Promise<CodeReviewRefs>;
      prepareCodeReview: (projectId: string, threadId: string | undefined, engine: AgentEngine, target: CodeReviewTarget, instructions?: string) => Promise<{ thread: ThreadItem; prompt: string }>;
      onTurnChanges: (cb: (payload: { threadId: string }) => void) => () => void;

      upsertAutomation: (
        item: Omit<AutomationItem, 'id' | 'createdAt'> & { id?: string }
      ) => Promise<AutomationItem>;
      removeAutomation: (id: string) => Promise<boolean>;
      markAutomationRun: (id: string) => Promise<boolean>;

      generateMedia: (req: {
        threadId: string;
        kind: 'image' | 'video';
        modelConfigId?: string;
        prompt: string;
        rawUserText?: string;
        aspectRatio?: string;
        resolution?: string;
        duration?: number;
        referenceImages?: Array<{ data: string; mimeType: string }>;
      }) => Promise<{
        ok: boolean;
        kind: 'image' | 'video';
        modelId: string;
        modelName: string;
        assets: Array<{
          kind: 'image' | 'video';
          filePath: string;
          fileName: string;
          mimeType: string;
          base64?: string;
        }>;
        text: string;
        latencyMs: number;
        error?: string;
      }>;
      cancelMediaGeneration: (threadId: string) => Promise<boolean>;
      onMediaProgress: (
        cb: (payload: {
          threadId: string;
          kind: 'image' | 'video';
          modelName: string;
          status: 'running' | 'completed' | 'error' | 'cancelled';
          percent: number;
          message: string;
        }) => void
      ) => () => void;

      readPiConfigFiles: () => Promise<{
        dir: string;
        files: Record<
          'settings.json' | 'models.json' | 'mcp.json' | 'auth.json' | 'project-trust.json',
          { exists: boolean; content: string; path: string }
        >;
      }>;
      writePiConfigFile: (
        fileName: 'settings.json' | 'models.json' | 'mcp.json' | 'auth.json' | 'project-trust.json',
        content: string
      ) => Promise<{ ok: boolean; path: string; content: string }>;
      openPiAgentDir: () => Promise<string>;
      fetchProviderModels: (input: FetchProviderModelsRequest) => Promise<{
        ok: boolean;
        source?: 'minimax';
        models: Array<{
          id: string;
          name?: string;
          contextWindow?: number;
          maxTokens?: number;
          reasoning?: boolean;
          input?: Array<'text' | 'image'>;
        }>;
        endpoint?: string;
        error?: string;
      }>;
      testProviderModel: (input: {
        baseUrl: string;
        apiKey?: string;
        api?: string;
        modelId: string;
        authHeader?: boolean;
      }) => Promise<{
        ok: boolean;
        latencyMs?: number;
        status?: number;
        error?: string;
        hint?: string;
      }>;
      startOAuthLogin: (
        provider: string,
        noBrowser?: boolean
      ) => Promise<{ started: boolean; provider: string; authUrl?: string }>;
      respondPiOAuthPrompt: (promptId: string, value: string) => Promise<{ ok: boolean }>;
      cancelPiOAuthLogin: () => Promise<{ ok: boolean }>;
      onPiOAuthEvent: (cb: (payload: {
        provider: string;
        type: 'starting' | 'auth_url' | 'device_code' | 'prompt' | 'prompt_cancelled' | 'info' | 'success' | 'cancelled' | 'error';
        url?: string;
        instructions?: string;
        verificationUri?: string;
        userCode?: string;
        promptId?: string;
        promptType?: 'text' | 'secret' | 'select' | 'manual_code' | string;
        message?: string;
        placeholder?: string;
        options?: Array<{ id: string; label: string; description?: string }>;
        providerName?: string;
      }) => void) => () => void;
      logoutProvider: (provider: string) => Promise<{ ok: boolean }>;
      exportPiConfigBundle: () => Promise<{ cancelled: boolean; path?: string }>;
      importPiConfigBundle: () => Promise<{ cancelled: boolean; imported?: string[] }>;
    };
  }
}
