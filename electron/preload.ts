import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { FetchProviderModelsRequest } from './types';

const api = {
  // Window controls
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  getUpdateVersion: () => ipcRenderer.invoke('app:update-version'),
  onUpdateVersion: (cb: (version: string | null) => void) => {
    const listener = (_: Electron.IpcRendererEvent, version: string | null) => cb(version);
    ipcRenderer.on('app:update-version', listener);
    return () => ipcRenderer.removeListener('app:update-version', listener);
  },
  discoverLocalModels: (manual = false) => ipcRenderer.invoke('pi:discover-local-models', manual),
  discoverLanModels: () => ipcRenderer.invoke('pi:discover-lan-models'),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getDiagnosticsReport: () => ipcRenderer.invoke('diagnostics:report'),
  exportDiagnosticsReport: () => ipcRenderer.invoke('diagnostics:export'),
  openDiagnosticsFeedback: () => ipcRenderer.invoke('diagnostics:feedback'),
  onWindowMaximizedChange: (cb: (maximized: boolean) => void) => {
    const listener = (_: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on('window:maximized-changed', listener);
    return () => ipcRenderer.removeListener('window:maximized-changed', listener);
  },

  // Store & Bootstrap
  getStore: () => ipcRenderer.invoke('store:get'),
  onStoreChanged: (cb: (payload: { reason: string }) => void) => {
    const listener = (_: unknown, payload: { reason: string }) => cb(payload);
    ipcRenderer.on('store:changed', listener);
    return () => ipcRenderer.removeListener('store:changed', listener);
  },
  getUsageAnalytics: (range?: 'all' | '30d' | '7d' | 'today', forceRefresh?: boolean) =>
    ipcRenderer.invoke('usage:get-report', { range: range ?? 'all', forceRefresh }),
  getCliQuotas: (forceRefresh?: boolean) =>
    ipcRenderer.invoke('usage:get-cli-quotas', { forceRefresh }),
  updateOfficialPricing: (range: 'all' | '30d' | '7d' | 'today') =>
    ipcRenderer.invoke('usage:update-official-pricing', { range }),
  updateSettings: (patch: Record<string, any>) => ipcRenderer.invoke('settings:update', patch),

  // Projects
  pickProjectFolder: () => ipcRenderer.invoke('project:pick-folder'),
  resolveDroppedFolders: (paths: string[]) =>
    ipcRenderer.invoke('project:resolve-dropped-folders', paths),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  addProject: (folderPath: string, name?: string, createSubfolder?: boolean) =>
    ipcRenderer.invoke('project:add', { folderPath, name, createSubfolder }),
  updateProject: (id: string, patch: Record<string, any>) =>
    ipcRenderer.invoke('project:update', { id, patch }),
  setProjectGitEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('project:set-git-enabled', { id, enabled }),
  createProjectSubfolder: (id: string) =>
    ipcRenderer.invoke('project:create-subfolder', { id }),
  checkProjectsExistence: () => ipcRenderer.invoke('project:check-existence'),
  removeProject: (id: string) => ipcRenderer.invoke('project:remove', { id }),
  openInExplorer: (targetPath: string) => ipcRenderer.invoke('shell:open-path', targetPath),
  showInFolder: (targetPath: string) => ipcRenderer.invoke('shell:show-in-folder', targetPath),
  openWithDialog: (targetPath: string) => ipcRenderer.invoke('shell:open-with-dialog', targetPath),
  saveFileAs: (targetPath: string) => ipcRenderer.invoke('shell:save-file-as', targetPath),
  copyFileContent: (targetPath: string) => ipcRenderer.invoke('shell:copy-file-content', targetPath),
  checkFilesExist: (paths: string[]) => ipcRenderer.invoke('shell:check-files-exist', paths),
  readLocalImage: (rawPath: string) => ipcRenderer.invoke('media:read-local-image', rawPath),
  showImageInFolder: (source: unknown) => ipcRenderer.invoke('media:show-image-in-folder', source),
  startImageDrag: (source: unknown) => ipcRenderer.send('media:drag-image', source),
  downloadImageUrl: (url: string) => ipcRenderer.invoke('media:download-image-url', url),
  openExternalUrl: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  openInVsCode: (targetPath: string) => ipcRenderer.invoke('shell:open-vscode', targetPath),
  openInGitBash: (targetPath: string) => ipcRenderer.invoke('shell:open-git-bash', targetPath),

  // Threads
  createThread: (
    projectId: string,
    title?: string,
    permissionMode?: string,
    engine?: string
  ) => ipcRenderer.invoke('thread:create', { projectId, title, permissionMode, engine }),
  updateThread: (id: string, patch: Record<string, any>) =>
    ipcRenderer.invoke('thread:update', { id, patch }),
  archiveThread: (id: string) => ipcRenderer.invoke('thread:archive', { id }),
  unarchiveThread: (id: string) => ipcRenderer.invoke('thread:unarchive', { id }),
  removeThread: (id: string) => ipcRenderer.invoke('thread:remove', { id }),
  readThreadCachedMessages: (threadId: string) =>
    ipcRenderer.invoke('thread:read-cached-messages', { threadId }),
  branchThreadToNewChat: (threadId: string, messageTimestamp?: number) =>
    ipcRenderer.invoke('thread:branch-to-new', { threadId, messageTimestamp }),
  inspectThreadUndo: (threadId: string, messageTimestamp: number) =>
    ipcRenderer.invoke('thread:inspect-undo', { threadId, messageTimestamp }),
  undoThreadToMessage: (
    threadId: string,
    payload: {
      userMessageIndex: number;
      messageTimestamp: number;
      messageText?: string;
      revertFiles?: boolean;
    }
  ) => ipcRenderer.invoke('thread:undo', { threadId, ...payload }),

  // CLI Engines (Pi / Codex / Antigravity / ACP Registry)
  checkCliEngines: () => ipcRenderer.invoke('cli-engines:check-all'),
  scanLocalCliCatalog: () => ipcRenderer.invoke('cli-engines:scan-catalog'),
  loginCliEngine: (engine: string) => ipcRenderer.invoke('cli-engines:login', { engine }),
  submitCliLoginCode: (engine: string, code: string) =>
    ipcRenderer.invoke('cli-engines:login-submit', { engine, code }),
  cancelCliLogin: (engine: string) => ipcRenderer.invoke('cli-engines:login-cancel', { engine }),
  logoutCliEngine: (engine: string) => ipcRenderer.invoke('cli-engines:logout', { engine }),
  saveCliEngineApiKey: (engine: string, apiKey: string) =>
    ipcRenderer.invoke('cli-engines:save-api-key', { engine, apiKey }),
  onCliLoginEvent: (cb: (payload: any) => void) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on('cli-engines:login-event', listener);
    return () => ipcRenderer.removeListener('cli-engines:login-event', listener);
  },
  installCliEngine: (engine: string) => ipcRenderer.invoke('cli-engines:install', { engine }),
  testCliEngine: (engine: string) => ipcRenderer.invoke('cli-engines:test', { engine }),

  // Pi Runtime & RPC
  checkPiInstall: () => ipcRenderer.invoke('pi:check-install'),
  listAvailableModels: () => ipcRenderer.invoke('pi:list-available-models'),
  connectThread: (threadId: string, forceRestart?: boolean) =>
    ipcRenderer.invoke('pi:connect', { threadId, forceRestart }),
  stopThreadRuntime: (threadId: string) => ipcRenderer.invoke('pi:stop', { threadId }),
  getRuntimeStatus: (threadId: string) => ipcRenderer.invoke('pi:status', { threadId }),
  rpcCommand: (threadId: string, command: Record<string, any>, timeoutMs?: number) =>
    ipcRenderer.invoke('pi:rpc', { threadId, command, timeoutMs }),
  sendExtensionUIResponse: (threadId: string, response: Record<string, any>) =>
    ipcRenderer.invoke('pi:extension-ui-response', { threadId, response }),
  pickAttachmentFiles: () => ipcRenderer.invoke('dialog:pick-attachments'),

  onPiEvent: (cb: (payload: { threadId: string; event: Record<string, any> }) => void) => {
    const listener = (_: unknown, payload: { threadId: string; event: Record<string, any> }) =>
      cb(payload);
    ipcRenderer.on('pi:event', listener);
    return () => ipcRenderer.removeListener('pi:event', listener);
  },
  onPiStatus: (cb: (payload: { status: any }) => void) => {
    const listener = (_: unknown, payload: { status: any }) => cb(payload);
    ipcRenderer.on('pi:status', listener);
    return () => ipcRenderer.removeListener('pi:status', listener);
  },

  // Skills (Antigravity-style isolated registry)
  listSkills: () => ipcRenderer.invoke('skills:list'),
  readSkill: (skillId: string) => ipcRenderer.invoke('skills:read', { skillId }),
  createSkill: (input: Record<string, any>) => ipcRenderer.invoke('skills:create', input),
  updateSkill: (skillId: string, input: Record<string, any>) =>
    ipcRenderer.invoke('skills:update', { skillId, input }),
  toggleSkill: (skillId: string, enabled: boolean) =>
    ipcRenderer.invoke('skills:toggle', { skillId, enabled }),
  deleteSkill: (skillId: string, deleteFiles?: boolean) =>
    ipcRenderer.invoke('skills:delete', { skillId, deleteFiles }),
  pickSkillPath: (kind: 'folder' | 'file') => ipcRenderer.invoke('skills:pick-path', { kind }),
  importSkill: (sourcePath: string, mode: 'copy' | 'link', singleFile?: boolean) =>
    ipcRenderer.invoke('skills:import', { sourcePath, mode, singleFile }),
  scanExternalSkills: (projectPath?: string) =>
    ipcRenderer.invoke('skills:scan-external', { projectPath }),
  openSkillsFolder: () => ipcRenderer.invoke('skills:open-dir'),
  importGitHubSkill: (url: string) => ipcRenderer.invoke('skills:import-github', { url }),
  listPluginCatalog: () => ipcRenderer.invoke('plugins:catalog'),
  installLibraryPlugin: (id: string) => ipcRenderer.invoke('plugins:install', { id }),
  createPlugin: (input: { name: string; description: string; skillName: string; instructions: string }) => ipcRenderer.invoke('plugins:create', input),
  importPluginFolder: () => ipcRenderer.invoke('plugins:import-folder'),
  importGitHubPlugin: (url: string) => ipcRenderer.invoke('plugins:import-github', { url }),
  togglePlugin: (id: string, enabled: boolean) => ipcRenderer.invoke('plugins:toggle', { id, enabled }),
  savePluginEnv: (id: string, envValues: Record<string, string>) =>
    ipcRenderer.invoke('plugins:save-env', { id, envValues }),
  getPluginEnvMcpStatus: (id: string) => ipcRenderer.invoke('plugins:env-mcp-status', { id }),
  authPluginMcp: (serverKey: string) =>
    ipcRenderer.invoke('plugins:auth-mcp', { serverKey }),
  browserLoginPlugin: (pluginId: string) =>
    ipcRenderer.invoke('plugins:browser-login', { pluginId }),
  onPluginBrowserLoginEvent: (cb: (payload: any) => void) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on('plugins:browser-login-event', listener);
    return () => ipcRenderer.removeListener('plugins:browser-login-event', listener);
  },
  getPluginMcpAuthStatus: () => ipcRenderer.invoke('plugins:mcp-auth-status'),
  onPluginMcpAuthChanged: (cb: (payload: { serverKey: string; authorized: boolean }) => void) => {
    const listener = (_: unknown, payload: { serverKey: string; authorized: boolean }) =>
      cb(payload);
    ipcRenderer.on('plugins:mcp-auth-changed', listener);
    return () => ipcRenderer.removeListener('plugins:mcp-auth-changed', listener);
  },
  removePlugin: (id: string) => ipcRenderer.invoke('plugins:remove', { id }),
  openPluginFolder: (id: string) => ipcRenderer.invoke('plugins:open-folder', { id }),
  copyPluginSkill: (pluginId: string, name: string) => ipcRenderer.invoke('plugins:copy-skill', { pluginId, name }),

  // Rules
  listRules: () => ipcRenderer.invoke('rules:list'),

  // Memory & Auto-Learning
  getMemorySnapshot: () => ipcRenderer.invoke('memory:get'),
  upsertMemory: (input: {
    id?: string;
    kind: 'user' | 'memory' | 'project';
    content: string;
    projectId?: string;
    tags?: string[];
  }) => ipcRenderer.invoke('memory:upsert', input),
  deleteMemory: (id: string) => ipcRenderer.invoke('memory:delete', { id }),
  clearAllMemories: () => ipcRenderer.invoke('memory:clear'),
  learnRecentMemories: (forceRescan?: boolean) =>
    ipcRenderer.invoke('memory:learn-recent', { forceRescan }),
  syncExternalCliMemories: () => ipcRenderer.invoke('memory:sync-external-clis'),
  openMemoryFolder: () => ipcRenderer.invoke('memory:open-dir'),

  // Built-in Browser
  getBrowserState: () => ipcRenderer.invoke('browser:get-state'),
  getBrowserControlState: (threadId?: string) => ipcRenderer.invoke('browser:control-state', threadId),
  makeBrowserPairCode: () => ipcRenderer.invoke('browser:make-pair-code'),
  revokeBrowserProfile: (id: string) => ipcRenderer.invoke('browser:revoke-profile', id),
  showBrowserExtension: () => ipcRenderer.invoke('browser:show-extension'),
  registerBrowserGuest: (guestId: number, panelId: string) => ipcRenderer.invoke('browser:register-guest', { guestId, panelId }),
  selectBrowserTarget: (threadId: string, tabId: string | null, expectedUrl?: string) => ipcRenderer.invoke('browser:select-target', { threadId, tabId, expectedUrl }),
  onActivateBrowserGuest: (cb: (panelId: string) => void) => {
    const listener = (_: unknown, panelId: string) => cb(panelId);
    ipcRenderer.on('browser:activate-guest', listener);
    return () => ipcRenderer.removeListener('browser:activate-guest', listener);
  },
  onBrowserStateChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('browser:state-changed', listener);
    return () => ipcRenderer.removeListener('browser:state-changed', listener);
  },
  pickBrowserDownloadDir: () => ipcRenderer.invoke('browser:pick-download-dir'),
  recordBrowserHistory: (entry: { url: string; title?: string }) =>
    ipcRenderer.invoke('browser:record-history', entry),
  clearBrowserHistory: () => ipcRenderer.invoke('browser:clear-history'),
  upsertRule: (input: Record<string, any>) => ipcRenderer.invoke('rules:upsert', input),
  deleteRule: (id: string) => ipcRenderer.invoke('rules:delete', { id }),

  // Voice STT: Local Paraformer Live Stream & Custom Whisper/SenseVoice API
  getVoiceCapabilities: () => ipcRenderer.invoke('voice:capabilities'),
  installLocalVoiceModel: () => ipcRenderer.invoke('voice:install-local'),
  onLocalVoiceInstallProgress: (cb: (payload: unknown) => void) => {
    const listener = (_: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on('voice:model-progress', listener);
    return () => ipcRenderer.removeListener('voice:model-progress', listener);
  },
  warmupLocalVoice: () => ipcRenderer.invoke('voice:warmup-local'),
  transcribeAudio: (input: { audioBase64: string; mimeType?: string; language?: string }) =>
    ipcRenderer.invoke('voice:transcribe', input),
  startLocalVoiceStream: () => ipcRenderer.invoke('voice:stream-start'),
  sendLocalVoicePcm: (pcmBase64: string) => ipcRenderer.send('voice:stream-pcm', pcmBase64),
  stopLocalVoiceStream: () => ipcRenderer.invoke('voice:stream-stop'),
  onVoiceStreamEvent: (cb: (payload: any) => void) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on('voice:stream-event', listener);
    return () => ipcRenderer.removeListener('voice:stream-event', listener);
  },

  // Workspace FS & Git
  listWorkspaceFiles: (rootPath: string) => ipcRenderer.invoke('workspace:tree', { rootPath }),
  readWorkspaceFile: (filePath: string, projectPath?: string) =>
    ipcRenderer.invoke('workspace:read-file', { filePath, projectPath }),
  getGitStatus: (projectId: string) => ipcRenderer.invoke('workspace:git-status', { projectId }),
  getGitDiff: (projectId: string, filePath?: string) =>
    ipcRenderer.invoke('workspace:git-diff', { projectId, filePath }),
  getTurnChanges: (threadId: string) =>
    ipcRenderer.invoke('workspace:turn-changes', { threadId }),
  getTurnDiff: (threadId: string, filePath?: string, recordId?: string) =>
    ipcRenderer.invoke('workspace:turn-diff', { threadId, filePath, recordId }),
  getCodeReviewRefs: (projectId: string) => ipcRenderer.invoke('workspace:code-review-refs', { projectId }),
  prepareCodeReview: (projectId: string, threadId: string | undefined, engine: import('./types').AgentEngine, target: import('./types').CodeReviewTarget, instructions?: string) =>
    ipcRenderer.invoke('workspace:prepare-code-review', { projectId, threadId, engine, target, instructions }),
  onTurnChanges: (cb: (payload: { threadId: string }) => void) => {
    const listener = (_: unknown, payload: { threadId: string }) => cb(payload);
    ipcRenderer.on('workspace:turn-changes', listener);
    return () => ipcRenderer.removeListener('workspace:turn-changes', listener);
  },

  // Automations
  upsertAutomation: (item: Record<string, any>) => ipcRenderer.invoke('automations:upsert', item),
  removeAutomation: (id: string) => ipcRenderer.invoke('automations:remove', { id }),
  markAutomationRun: (id: string) => ipcRenderer.invoke('automations:mark-run', { id }),

  // Media generation (@image / @video)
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
  }) => ipcRenderer.invoke('media:generate', req),
  cancelMediaGeneration: (threadId: string) =>
    ipcRenderer.invoke('media:cancel', { threadId }),
  onMediaProgress: (
    cb: (payload: {
      threadId: string;
      kind: 'image' | 'video';
      modelName: string;
      status: 'running' | 'completed' | 'error' | 'cancelled';
      percent: number;
      message: string;
    }) => void
  ) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on('media:progress', listener);
    return () => ipcRenderer.removeListener('media:progress', listener);
  },

  // Pi Global Config (~/.pi/agent/*.json) & OAuth
  readPiConfigFiles: () => ipcRenderer.invoke('pi-config:read-all'),
  writePiConfigFile: (
    fileName: 'settings.json' | 'models.json' | 'mcp.json' | 'auth.json' | 'project-trust.json',
    content: string
  ) => ipcRenderer.invoke('pi-config:write-file', { fileName, content }),
  openPiAgentDir: () => ipcRenderer.invoke('pi-config:open-dir'),
  fetchProviderModels: (input: FetchProviderModelsRequest) =>
    ipcRenderer.invoke('pi-config:fetch-provider-models', input),
  testProviderModel: (input: {
    baseUrl: string;
    apiKey?: string;
    api?: string;
    modelId: string;
    authHeader?: boolean;
  }) => ipcRenderer.invoke('pi-config:test-model', input),
  startOAuthLogin: (provider: string, noBrowser?: boolean) =>
    ipcRenderer.invoke('pi-auth:oauth-login', { provider, noBrowser }),
  respondPiOAuthPrompt: (promptId: string, value: string) =>
    ipcRenderer.invoke('pi-auth:oauth-respond', { promptId, value }),
  cancelPiOAuthLogin: () => ipcRenderer.invoke('pi-auth:oauth-cancel'),
  onPiOAuthEvent: (cb: (payload: any) => void) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on('pi-auth:oauth-event', listener);
    return () => ipcRenderer.removeListener('pi-auth:oauth-event', listener);
  },
  logoutProvider: (provider: string) => ipcRenderer.invoke('pi-auth:logout', { provider }),
  exportPiConfigBundle: () => ipcRenderer.invoke('pi-config:export-bundle'),
  importPiConfigBundle: () => ipcRenderer.invoke('pi-config:import-bundle'),
};

contextBridge.exposeInMainWorld('piDesktop', api);

export type PiDesktopApi = typeof api;
