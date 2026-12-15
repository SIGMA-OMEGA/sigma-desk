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
  diagnosticReason?: import('./diagnostics').DiagnosticReason;
}

export interface CatalogLocalDetection {
  presetId: string;
  status: 'installed' | 'config_found' | 'not_found';
  resolvedPath?: string;
  detail?: string;
}

export const STANDALONE_CONVERSATIONS_PROJECT_ID = '__conversations__';

export type QueuedMessageMode = 'steer' | 'queue';
export type SendMessageShortcut = 'enter' | 'ctrl+enter';

export interface ProjectItem {
  id: string;
  name: string;
  path: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  gitEnabled?: boolean;
  /** Optional per-project skill overrides: skillId -> enabled */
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

export type CodeReviewTarget =
  | { kind: 'worktree' }
  | { kind: 'base' | 'commit'; ref: string }
  | { kind: 'turn'; recordId: string };

export interface CodeReviewRefs {
  branches: string[];
  commits: Array<{ id: string; subject: string }>;
  hasHead: boolean;
}

export interface PluginMcpServerSpec {
  serverKey: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  oauth?: {
    clientName?: string;
    scope?: string;
  };
}

export interface PluginEnvField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
}

export interface PluginAuthGuide {
  kind: 'mcp-oauth' | 'github-browser' | 'cli-browser' | 'web-token';
  buttonLabel: string;
  summary: string;
  steps?: string[];
  actionUrl?: string;
  fallbackUrlLabel?: string;
  cliLoginId?: 'firebase' | 'gcloud-adc' | 'gmail-oauth';
}

export interface PluginInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  category: string;
  vendor?: string;
  docsUrl?: string;
  authHint?: string;
  authGuide?: PluginAuthGuide;
  mcpServer?: PluginMcpServerSpec;
  envFields?: PluginEnvField[];
  extensions: string[];
}

export interface PluginCatalogItem extends PluginInfo {
  skills: { name: string; description: string }[];
}

export interface InstalledPlugin extends PluginInfo {
  path: string;
  source: 'library' | 'folder' | 'github' | 'custom';
  sourceUrl?: string;
  enabled: boolean;
  envValues?: Record<string, string>;
  skills: ManagedSkill[];
}

export interface SavePluginEnvResult {
  plugin: InstalledPlugin;
  mcpSync: 'synced' | 'missing-required' | 'disabled' | 'not-applicable' | 'failed';
}

export type RuleScope = 'global' | 'project';
export type RuleActivation = 'always' | 'glob' | 'manual';

export interface ManagedRule {
  id: string;
  name: string;
  description: string;
  content: string;
  scope: RuleScope;
  projectId?: string;
  activation: RuleActivation;
  globs?: string;
  enabled: boolean;
  updatedAt: number;
}

export interface ManagedSkill {
  sourceUrl?: string;
  id: string;
  name: string;
  description: string;
  /** Optional display category (e.g. 自进化元技能 / 平台与定制 / 界面与交互 / 编排与自动化 / 群体协作) */
  category?: string;
  /** Absolute path to the skill directory or SKILL.md passed to `pi --skill` */
  path: string;
  /** Whether managed inside app's own skills folder vs linked external path */
  origin: 'managed' | 'linked';
  enabled: boolean;
  disableModelInvocation?: boolean;
  /** 'all' (default) = 通用 Skill（所有 CLI 生效）；'specific' = 仅指定 CLI 生效 */
  cliScope?: SkillCliScope;
  /** 当 cliScope === 'specific' 时生效的 CLI 提供方 ID 列表 */
  targetEngines?: string[];
  updatedAt: number;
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

export interface OfficialPriceTier {
  maxInputTokens: number | null;
  input: number;
  output: number;
  cacheRead: number | null;
  cacheWrite: number | null;
}

export interface OfficialModelPrice {
  tiers: OfficialPriceTier[];
  offPeakTiers?: OfficialPriceTier[];
  currency: PricingCurrency;
  apiHost: string;
  sourceUrl: string;
  fetchedAt: number;
}

export interface OfficialImagePrice {
  billingMode: 'per-image' | 'per-token';
  currency: PricingCurrency;
  apiHost: string;
  sourceUrl: string;
  fetchedAt: number;
  /** Standard per-image price (when billingMode === 'per-image', or fallback estimate for token-billed models) */
  perImage?: number;
  inputImage?: number;
  tier1K?: number;
  tier2K?: number;
  tier4K?: number;
  /** Per-million-token rates when billingMode === 'per-token' */
  inputTextPerM?: number;
  inputImagePerM?: number;
  outputImagePerM?: number;
}

export interface ImageModelPriceRate {
  perImage: number;
  inputImage?: number;
  currency: PricingCurrency;
  explicitZero?: boolean;
}

export interface OfficialPricingUpdate {
  updated: number;
  skipped: number;
  imageUpdated?: number;
}

export type VoiceSttEngine = 'local-paraformer' | 'api';

export type MediaModelKind = 'image' | 'video';

export interface FetchProviderModelsRequest {
  serverDiscovery?: boolean;
  baseUrl: string;
  apiKey?: string;
  api?: string;
  reuseProviderId?: string;
  reuseBaseUrlProviderId?: string;
  mediaKind?: MediaModelKind;
}

export type MediaModelProtocol =
  | 'openai-images'
  | 'openai-chat-image'
  | 'minimax-image-v1'
  | 'gemini-image'
  | 'gemini-imagen'
  | 'dashscope-multimodal-image'
  | 'dashscope-image'
  | 'volcengine-ark-image'
  | 'zhipu-image'
  | 'siliconflow-image'
  | 'bfl-flux-image'
  | 'ideogram-image'
  | 'fal-image'
  | 'minimax-video-v2'
  | 'minimax-video-v1'
  | 'openai-videos'
  | 'volcengine-ark-video'
  | 'dashscope-video'
  | 'zhipu-video'
  | 'kling-video'
  | 'vidu-video'
  | 'runway-video'
  | 'gemini-veo'
  | 'fal-video';

export interface MediaModelConfig {
  id: string;
  kind: MediaModelKind;
  providerId?: string;
  providerName?: string;
  name: string;
  modelId: string;
  protocol: MediaModelProtocol;
  protocolAuto?: boolean;
  baseUrl: string;
  apiKey?: string;
  reuseProviderId?: string;
  reuseBaseUrlProviderId?: string;
  defaultAspectRatio?: string;
  defaultResolution?: string;
  defaultDuration?: number;
  updatedAt: number;
}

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

export type MemoryKind = 'user' | 'memory' | 'project';

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  content: string;
  projectId?: string;
  tags?: string[];
  source: 'auto' | 'manual' | 'tool';
  createdAt: number;
  updatedAt: number;
}

export interface MemorySnapshot {
  items: MemoryItem[];
  summary: string;
  memoryDir: string;
  lastLearnedAt?: number;
}

export interface MemorySettings {
  enabled?: boolean;
  autoLearn?: boolean;
  allowToolChatMemory?: boolean;
  autoSkillSuggestion?: boolean;
  referenceWritingStyle?: boolean;
  toneStyle?: 'default' | 'concise' | 'professional' | 'friendly' | 'candid';
  structureStyle?: 'default' | 'structured' | 'narrative';
  emojiStyle?: 'default' | 'less' | 'more';
  visualAnswer?: 'default' | 'rich' | 'minimal';
}

export interface BrowserHistoryEntry {
  url: string;
  title: string;
  visitedAt: number;
}

export interface BrowserSettings {
  agentBrowser?: 'chrome-existing' | 'edge-existing' | 'builtin';
  openLinksIn?: 'external' | 'builtin';
  downloadLocation?: string;
  actuationMode?: 'default' | 'review' | 'auto' | 'disabled';
  allowedUrls?: string[];
  deniedUrls?: string[];
}

export interface UserQuestion {
  id: string;
  header?: string;
  question: string;
  options: Array<{ label: string; description?: string; recommended?: boolean }>;
  allowCustom: boolean;
  secret: boolean;
}

export interface AppearanceThemePalette {
  preset: string;
  background: string;
  foreground: string;
  accent: string;
}

export interface AppearanceSettings {
  conversationSteps?: 'default' | 'verbose';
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

export interface GitChangedFile {
  status: string;
  path: string;
  staged: boolean;
  added?: number;
  removed?: number;
}

export interface TurnChangesRecord {
  id: string;
  threadId: string;
  cwd: string;
  capturedAt: number;
  startedAt?: number;
  assistantAt?: number;
  files: GitChangedFile[];
}

export interface WorkspaceNode {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  children?: WorkspaceNode[];
}
