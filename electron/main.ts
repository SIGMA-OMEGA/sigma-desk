import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  screen,
  session,
  shell,
  Tray,
  webContents,
  type IpcMainInvokeEvent,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import { AppUpdates } from './app-updates';
import { DiagnosticsLog, diagnosticReason } from './diagnostics';
import { installVoiceRuntime, voiceRuntimeRelease, type VoiceModelProgress } from './voice-runtime-installer';
import { localImagePath, stageImageFile, type ImageFileSource } from './image-files';
import {
  cancelMediaGeneration,
  hasActiveMediaGeneration,
  resolveMediaBaseUrl,
  resolveMediaModelApiKey,
  runMediaGeneration,
  type MediaGenRequest,
} from './media-gen';
import { mediaProviderFamily, MINIMAX_MEDIA_MODELS } from './media-provider';
import { AppStore } from './store';
import { checkDirectoriesExist } from './process-utils';
import { readPiSessionTranscript, readSessionTranscript } from './session-transcript';
import { SkillsManager, expandMentionedRules } from './skills-manager';
import { ensureBuiltinMetaSkills } from './builtin-skills';
import { prepareCodeReviewPrompt, prepareHistoricalReview } from './code-review';
import { DeskBridgeServer } from './desk-bridge';
import { MemoryManager, normalizeMemorySettings } from './memory-manager';
import { PluginsManager } from './plugins-manager';
import { BrowserCompanion } from './browser-companion';
import { BrowserControl } from './browser-control';
import { safeBrowserUrl } from './browser-protocol';
import { PiRpcManager } from './pi-rpc';
import { modelImportFields } from './model-import';
import { serverBaseUrl } from './model-discovery';
import { discoverLanModels } from './local-models';
import { PI_CLI_NOT_FOUND, resolvePiLaunchSpec, resolvePiPackageIndexPath } from './pi-launch';
import { AgyAcpManager } from './agy-acp';
import { CodexRpcManager } from './codex-rpc';
import {
  getVoiceCapabilities,
  pushLocalVoicePcm,
  shutdownLocalParaformer,
  startLocalVoiceStream,
  stopLocalVoiceStream,
  transcribeAudioBuffer,
  warmupLocalParaformer,
} from './voice';
import {
  cancelCliLoginSession,
  checkAllCliEngines,
  CLI_PROVIDER_CATALOG,
  findProviderConfig,
  launchCliEngineInstall,
  launchCliEngineLogin,
  logoutCliEngine,
  saveCliEngineApiKey,
  scanLocalCliCatalog,
  submitCliLoginCode,
  type CliLoginEventPayload,
} from './cli-engines';
import type { AgentEngine, CliProtocolKind, CodeReviewTarget, FetchProviderModelsRequest } from './types';
import { collectCliQuotas, computeUsageAnalytics, type UsageTimeRange } from './usage-stats';
import { updateOfficialModelPricing } from './usage-pricing';
import {
  enableWorkspaceGit,
  getGitFileDiff,
  getGitReviewChanges,
  getGitReviewRefs,
  getGitStatus,
  listWorkspaceTree,
  readWorkspaceFilePreview,
} from './workspace-fs';
import { WorkspaceChangesTracker } from './workspace-changes';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sigma-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let appUpdates: AppUpdates | undefined;
let store: AppStore;
let diagnostics: DiagnosticsLog;
let skillsManager: SkillsManager;
let memoryManager: MemoryManager;
let pluginsManager: PluginsManager;
let deskBridge: DeskBridgeServer | null = null;
let browserControl: BrowserControl;
let autoLearnTimer: NodeJS.Timeout | null = null;
let rpcManager: PiRpcManager;
let agyManager: AgyAcpManager;
let codexManager: CodexRpcManager;
let workspaceChangesTracker: WorkspaceChangesTracker;

const activeSilentAuthProcs = new Map<string, ChildProcessWithoutNullStreams>();
const pendingBrowserConfirmations = new Map<string, { threadId: string; finish: (confirmed: boolean) => void }>();
let browserStateNotifyTimer: NodeJS.Timeout | null = null;

function sendBrowserConfirmEvent(threadId: string, event: Record<string, any>) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pi:event', { threadId, event });
  }
}

function notifyBrowserStateChanged() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (browserStateNotifyTimer) return;
  browserStateNotifyTimer = setTimeout(() => {
    browserStateNotifyTimer = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('browser:state-changed');
    }
  }, 150);
}

function cancelPendingBrowserConfirmations() {
  for (const pending of [...pendingBrowserConfirmations.values()]) {
    pending.finish(false);
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
}

function createTray(): void {
  if (tray) return;
  const iconPath = path.join(__dirname, '..', 'assets', 'sigma-desk.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip('Sigma Desk');
  const contextMenu = Menu.buildFromTemplate([
    {
      label: '打开 Sigma Desk',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    {
      label: '退出 Sigma Desk',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      showMainWindow();
      return;
    }
    if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
}

function stripAnsiCodes(text: string): string {
  return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function extractFirstHttpUrl(text: string): string | undefined {
  const clean = stripAnsiCodes(text);
  const match = clean.match(/https?:\/\/[^\s"'<>()[\]]+/i);
  if (!match) return undefined;
  return match[0].replace(/[.,;:!?]+$/, '');
}

let activePiOAuth: { proc: ChildProcessWithoutNullStreams; provider: string } | null = null;

function emitPiOAuthEvent(payload: Record<string, any>): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pi-auth:oauth-event', payload);
  }
}

function cancelActivePiOAuth(): void {
  const current = activePiOAuth;
  if (!current) return;
  activePiOAuth = null;
  try {
    if (!current.proc.stdin.destroyed) {
      current.proc.stdin.write(JSON.stringify({ type: 'cancel' }) + '\n');
    }
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      if (!current.proc.killed) current.proc.kill();
    } catch {
      // ignore
    }
  }, 250);
}

function startPiOAuthWorker(
  provider: string,
  noBrowser: boolean,
  authPath: string,
  modelsPath: string,
  onSuccess?: () => void
): Promise<{ started: boolean; provider: string; authUrl?: string; error?: string }> {
  cancelActivePiOAuth();

  const resolved = resolvePiPackageIndexPath(store.getSettings().piBinaryPath);
  if (!resolved) {
    return Promise.resolve({
      started: false,
      provider,
      error: '未找到本机 @earendil-works/pi-coding-agent 包，请确认已安装 Pi CLI（npm i -g @earendil-works/pi-coding-agent）。',
    });
  }

  const workerPath = path.join(__dirname, 'pi-oauth-worker.mjs');
  const proc = spawn(resolved.nodeBin, [workerPath], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...(resolved.envExtra ?? {}),
      SIGMA_PI_INDEX_PATH: resolved.indexPath,
      SIGMA_PI_AUTH_PATH: authPath,
      SIGMA_PI_MODELS_PATH: modelsPath,
      SIGMA_PI_PROVIDER: provider,
      SIGMA_PI_NO_BROWSER: noBrowser ? '1' : '0',
    },
  });
  activePiOAuth = { proc, provider };
  emitPiOAuthEvent({ type: 'starting', provider });

  return new Promise((resolve) => {
    let settled = false;
    let stdoutBuf = '';
    let stderrText = '';
    let openedUrl: string | undefined;

    const finish = (result: { started: boolean; provider: string; authUrl?: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ started: true, provider, authUrl: openedUrl });
    }, 4000);

    const handleMessage = (msg: Record<string, any>) => {
      const type = String(msg.type || '');
      if (type === 'auth_url') {
        const url = typeof msg.url === 'string' ? msg.url : '';
        if (url && safeBrowserUrl(url)) {
          openedUrl = url;
          if (!noBrowser) {
            void shell.openExternal(url).catch(() => {});
          }
        }
        emitPiOAuthEvent({ provider, ...msg });
        finish({ started: true, provider, authUrl: openedUrl });
      } else if (type === 'device_code') {
        const uri = typeof msg.verificationUri === 'string' ? msg.verificationUri : '';
        if (uri && safeBrowserUrl(uri)) {
          openedUrl = uri;
          if (!noBrowser && msg.openBrowser !== false) {
            void shell.openExternal(uri).catch(() => {});
          }
        }
        emitPiOAuthEvent({ provider, ...msg });
        finish({ started: true, provider, authUrl: openedUrl });
      } else if (type === 'prompt' || type === 'prompt_cancelled' || type === 'info') {
        emitPiOAuthEvent({ provider, ...msg });
        if (type === 'prompt') finish({ started: true, provider, authUrl: openedUrl });
      } else if (type === 'success') {
        try {
          onSuccess?.();
        } catch {
          // ignore
        }
        emitPiOAuthEvent({ provider, ...msg });
        finish({ started: true, provider, authUrl: openedUrl });
      } else if (type === 'cancelled') {
        emitPiOAuthEvent({ provider, ...msg });
        finish({ started: false, provider, error: '已取消登录' });
      } else if (type === 'error') {
        const error = String(msg.message || 'OAuth 登录失败');
        emitPiOAuthEvent({ provider, type: 'error', message: error });
        finish({ started: false, provider, error });
      }
    };

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf-8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line) {
          try {
            handleMessage(JSON.parse(line));
          } catch {
            // ignore non-JSON diagnostic output
          }
        }
        nl = stdoutBuf.indexOf('\n');
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrText += stripAnsiCodes(chunk.toString('utf-8'));
    });

    proc.on('error', (err) => {
      if (activePiOAuth?.proc === proc) activePiOAuth = null;
      emitPiOAuthEvent({ provider, type: 'error', message: err.message });
      finish({ started: false, provider, error: err.message });
    });

    proc.on('exit', (code) => {
      if (activePiOAuth?.proc === proc) activePiOAuth = null;
      if (code !== 0 && !settled) {
        const errMsg = stderrText.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || `OAuth 登录进程异常退出（exit ${code ?? -1}）`;
        emitPiOAuthEvent({ provider, type: 'error', message: errMsg });
        finish({ started: false, provider, error: errMsg });
      }
    });
  });
}

function launchSilentPiAuth(
  sessionKey: string,
  args: string[],
  onSuccess?: () => void
): Promise<{ started: boolean; authUrl?: string; error?: string }> {
  const prev = activeSilentAuthProcs.get(sessionKey);
  if (prev) {
    activeSilentAuthProcs.delete(sessionKey);
    try {
      prev.kill();
    } catch {
      // ignore
    }
  }

  const spec = resolvePiLaunchSpec(store.getSettings().piBinaryPath);
  if (spec.missing) return Promise.resolve({ started: false, error: PI_CLI_NOT_FOUND });
  const proc = spawn(spec.command, [...spec.prefixArgs, ...args], {
    shell: spec.shell,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...(spec.envExtra ?? {}) },
  });
  activeSilentAuthProcs.set(sessionKey, proc);

  return new Promise((resolve) => {
    let output = '';
    let authUrl: string | undefined;
    let openedFallback = false;
    let settled = false;

    const finish = (result: { started: boolean; authUrl?: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ started: true, authUrl });
    }, 2400);

    const handleChunk = (chunk: Buffer) => {
      const text = stripAnsiCodes(chunk.toString('utf-8'));
      output += text;
      const foundUrl = extractFirstHttpUrl(output);
      if (foundUrl && !authUrl) {
        authUrl = foundUrl;
      }
      // Pi natively opens the browser via rundll32 on Windows. Only call shell.openExternal
      // as fallback if Pi explicitly reports browser launch failed or requires manual open.
      if (
        authUrl &&
        !openedFallback &&
        /(could not open|failed to open|open this url|open in your browser|visit\s+http)/i.test(output)
      ) {
        openedFallback = true;
        void shell.openExternal(authUrl).catch(() => {});
      }
      if (authUrl && !settled) {
        // Wait briefly to ensure process didn't immediately fail before resolving with authUrl
        setTimeout(() => {
          finish({ started: true, authUrl });
        }, 450);
      }
    };

    proc.stdout.on('data', handleChunk);
    proc.stderr.on('data', handleChunk);

    proc.on('error', (err) => {
      if (activeSilentAuthProcs.get(sessionKey) === proc) {
        activeSilentAuthProcs.delete(sessionKey);
      }
      finish({ started: false, error: err.message });
    });

    proc.on('exit', (code) => {
      if (activeSilentAuthProcs.get(sessionKey) === proc) {
        activeSilentAuthProcs.delete(sessionKey);
      }
      if (code === 0) {
        try {
          onSuccess?.();
        } catch {
          // ignore
        }
        finish({ started: true, authUrl });
      } else {
        const lastLine =
          output
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .at(-1) || `授权命令执行失败 (code=${code ?? 'null'})`;
        finish({ started: false, authUrl, error: lastLine });
      }
    });
  });
}

function getThreadProtocol(threadId: string): CliProtocolKind {
  const engineId = store.getThread(threadId)?.engine ?? 'pi';
  return findProviderConfig(store, engineId).protocol;
}

async function stopAnyThreadRuntime(threadId: string): Promise<void> {
  await Promise.all([
    rpcManager?.stopRuntime(threadId),
    agyManager?.stopRuntime(threadId),
    codexManager?.stopRuntime(threadId),
  ]);
}

interface SavedWindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized?: boolean;
}

function getWindowStatePath(): string {
  return path.join(store.getBaseDir(), 'window-state.json');
}

function loadInitialWindowBounds(): SavedWindowState {
  const primary = screen.getPrimaryDisplay().workArea;
  const defaultWidth = Math.max(860, Math.min(1120, Math.round(primary.width * 0.76)));
  const defaultHeight = Math.max(580, Math.min(720, Math.round(primary.height * 0.82)));
  const fallback: SavedWindowState = {
    width: defaultWidth,
    height: defaultHeight,
    x: primary.x + Math.round((primary.width - defaultWidth) / 2),
    y: primary.y + Math.round((primary.height - defaultHeight) / 2),
    isMaximized: false,
  };

  try {
    const file = getWindowStatePath();
    if (!fs.existsSync(file)) return fallback;
    const saved = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedWindowState>;
    const w = typeof saved.width === 'number' && saved.width >= 840 ? Math.min(saved.width, primary.width) : fallback.width;
    const h = typeof saved.height === 'number' && saved.height >= 560 ? Math.min(saved.height, primary.height) : fallback.height;

    let x = fallback.x;
    let y = fallback.y;
    if (typeof saved.x === 'number' && typeof saved.y === 'number') {
      const visibleOnAnyDisplay = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return saved.x! + 120 > b.x && saved.x! < b.x + b.width - 120 && saved.y! >= b.y && saved.y! < b.y + b.height - 80;
      });
      if (visibleOnAnyDisplay) {
        x = saved.x;
        y = saved.y;
      }
    }

    return {
      width: w,
      height: h,
      x,
      y,
      isMaximized: Boolean(saved.isMaximized),
    };
  } catch {
    return fallback;
  }
}

function createWindow(): void {
  const initial = loadInitialWindowBounds();
  let lastNormalBounds = {
    width: initial.width,
    height: initial.height,
    x: initial.x,
    y: initial.y,
  };

  const persistWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMaximized = mainWindow.isMaximized();
    if (!isMaximized && !mainWindow.isMinimized()) {
      const b = mainWindow.getBounds();
      lastNormalBounds = { width: b.width, height: b.height, x: b.x, y: b.y };
    }
    try {
      fs.writeFileSync(
        getWindowStatePath(),
        JSON.stringify({ ...lastNormalBounds, isMaximized }, null, 2),
        'utf-8'
      );
    } catch {
      // ignore persistence errors
    }
  };

  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(persistWindowState, 250);
  };

  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, '..', 'assets', 'sigma-desk.png'),
    width: initial.width,
    height: initial.height,
    x: initial.x,
    y: initial.y,
    minWidth: 840,
    minHeight: 560,
    frame: false,
    backgroundColor: '#F6F7F9',
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  });

  mainWindow.webContents.on('will-attach-webview', (event, preferences, params) => {
    if (!safeBrowserUrl(params.src)) { event.preventDefault(); return; }
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
    preferences.allowRunningInsecureContent = false;
    preferences.webviewTag = false;
  });

  if (initial.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('resize', scheduleSave);
  mainWindow.on('move', scheduleSave);
  mainWindow.on('close', (event) => {
    persistWindowState();
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true);
    scheduleSave();
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false);
    scheduleSave();
  });

  // Immediately release idle Pi runtimes when the user leaves/hides Sigma Desk so Windows
  // never reports "文件夹正在使用" when deleting or renaming project folders in Explorer.
  const releaseIdleHandles = () => {
    void rpcManager?.releaseIdleRuntimes().catch(() => {});
  };
  mainWindow.on('blur', releaseIdleHandles);
  mainWindow.on('hide', releaseIdleHandles);
  mainWindow.on('minimize', releaseIdleHandles);

  // Never let clicked links (file://, https://, generated PNGs, etc.) navigate the main Electron window away from the app!
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devOrigin = process.env.VITE_DEV_SERVER_URL
      ? new URL(process.env.VITE_DEV_SERVER_URL).origin
      : null;
    try {
      const parsed = new URL(targetUrl);
      if (devOrigin && parsed.origin === devOrigin) return;
      if (!devOrigin && parsed.protocol === 'file:' && targetUrl.toLowerCase().endsWith('dist/index.html')) {
        return;
      }
    } catch {
      // block malformed URLs
    }
    event.preventDefault();
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function recordThreadActivity(threadId: string): void {
  try {
    if (store.recordThreadActivity(threadId) && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('store:changed', { reason: `thread:activity:${threadId}` });
    }
  } catch (err) {
    // A timestamp write failure shouldn't swallow a completed reply or media result.
    console.warn('[thread:activity] failed to save run timestamp:', err);
  }
}

function registerIpcHandlers(): void {
  const pendingGitSetup = new Set<string>();
  const requireGitProject = (projectId: string) => {
    const project = store.getProject(projectId);
    if (!project) throw new Error('找不到该项目。');
    if (!project.gitEnabled) throw new Error('请先在项目菜单启用 Git。');
    return project;
  };
  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false);
  ipcMain.handle('app:get-version', () => app.getVersion());
  const diagnosticsWindow = (event: IpcMainInvokeEvent) => mainWindow &&
    event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame ? mainWindow : null;
  ipcMain.handle('diagnostics:report', (event) => diagnosticsWindow(event) ? diagnostics.report() : null);
  ipcMain.handle('diagnostics:export', async (event) => {
    const window = diagnosticsWindow(event);
    if (!window) return false;
    const report = diagnostics.report();
    const result = await dialog.showSaveDialog(window, {
      title: '导出诊断日志',
      defaultPath: `Sigma-Desk-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`,
      filters: [{ name: '文本文件', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await fs.promises.writeFile(result.filePath, report.text, 'utf8');
    return true;
  });
  ipcMain.handle('diagnostics:feedback', async (event) => {
    const window = diagnosticsWindow(event);
    if (!window) return false;
    const report = diagnostics.report();
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      message: '在 GitHub 反馈诊断日志？',
      detail: '报告会复制到剪贴板。GitHub 问题是公开的，请在那里查看、粘贴并确认提交。',
      buttons: ['取消', '复制报告并打开 GitHub'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (response !== 1) return false;
    clipboard.writeText(report.text);
    await shell.openExternal('https://github.com/SIGMA-OMEGA/sigma-desk/issues/new?title=Sigma%20Desk%20diagnostics');
    return true;
  });
  ipcMain.handle('app:update-version', () => appUpdates?.availableVersion ?? null);
  ipcMain.handle('app:check-for-updates', async (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return;
    if (appUpdates) {
      await appUpdates.check(true);
    } else {
      await dialog.showMessageBox(mainWindow, {
        type: 'info', title: '检查更新', message: '应用内更新适用于 Windows x64 安装版',
        detail: `当前版本 ${app.getVersion()}`, buttons: ['确定'],
      });
    }
  });

  // Store & Settings
  ipcMain.handle('store:get', () => store.getSnapshot());
  ipcMain.handle('usage:get-report', (_, { range, forceRefresh }: { range?: UsageTimeRange; forceRefresh?: boolean } = {}) =>
    computeUsageAnalytics(store, range ?? 'all', { forceRefresh })
  );
  let pricingUpdateInProgress = false;
  ipcMain.handle('usage:update-official-pricing', async (_, { range }: { range: UsageTimeRange }) => {
    if (pricingUpdateInProgress) throw new Error('正在查询官网单价');
    if (!['all', '30d', '7d', 'today'].includes(range)) throw new Error('无效的统计时间范围');
    pricingUpdateInProgress = true;
    try {
      return await updateOfficialModelPricing(store, range);
    } finally {
      pricingUpdateInProgress = false;
    }
  });
  ipcMain.handle('usage:get-cli-quotas', async (_, { forceRefresh }: { forceRefresh?: boolean } = {}) => {
    const codexLive = await codexManager.readLiveRateLimits({ forceRefresh }).catch(() => null);
    return collectCliQuotas(store, codexLive, { forceRefresh });
  });
  ipcMain.handle('settings:update', async (_, patch) => {
    const prev = store.getSettings();
    const updated = store.updateSettings(patch);
    if (patch && typeof patch === 'object' && 'browser' in patch) {
      notifyBrowserStateChanged();
    }
    const teamConfigChanged =
      prev.disableExtensions !== updated.disableExtensions ||
      prev.agentTeamEnabled !== updated.agentTeamEnabled ||
      prev.agentTeamAllowDynamicModels !== updated.agentTeamAllowDynamicModels ||
      JSON.stringify(prev.agentTeamRoleModels ?? {}) !==
        JSON.stringify(updated.agentTeamRoleModels ?? {});
    if (teamConfigChanged) {
      // Reconnect idle Pi runtimes only when the launch configuration differs.
      // Streaming runtimes pick up the settings on the next turn.
      void rpcManager.restartAllActiveForSkillsChange(false).catch(() => {});
    }
    return updated;
  });

  // Projects
  ipcMain.handle('project:pick-folder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择项目文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('project:resolve-dropped-folders', (_, rawPaths: string[]) => {
    const folders: string[] = [];
    let ignoredCount = 0;
    for (const p of Array.isArray(rawPaths) ? rawPaths : []) {
      if (!p || typeof p !== 'string') continue;
      try {
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
          folders.push(p);
        } else {
          ignoredCount++;
        }
      } catch {
        ignoredCount++;
      }
    }
    return { folders, ignoredCount };
  });

  ipcMain.handle('project:add', (_, { folderPath, name, createSubfolder }) => {
    let targetPath = folderPath;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (createSubfolder && trimmedName && folderPath) {
      const safeFolderName = trimmedName
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/[. ]+$/, '')
        .trim();
      if (safeFolderName) {
        const currentBase = path.basename(folderPath.replace(/[\\/]+$/, ''));
        if (currentBase.toLowerCase() !== safeFolderName.toLowerCase()) {
          targetPath = path.join(folderPath, safeFolderName);
        }
        fs.mkdirSync(targetPath, { recursive: true });
      }
    }
    return store.addProject(targetPath, trimmedName || undefined);
  });

  ipcMain.handle('project:update', async (_, { id, patch }) => {
    const prev = store.getSnapshot().projects.find((p) => p.id === id);
    const changes = { ...patch };
    delete changes.gitEnabled;
    const updated = store.updateProject(id, changes);
    if (patch?.path && prev && updated && prev.path !== updated.path) {
      const threads = store.getSnapshot().threads.filter((t) => t.projectId === id);
      for (const t of threads) {
        await stopAnyThreadRuntime(t.id);
      }
    }
    if (patch?.skillOverrides !== undefined) {
      await rpcManager.restartAllActiveForSkillsChange();
    }
    return updated;
  });

  ipcMain.handle('project:set-git-enabled', async (_, { id, enabled }) => {
    const project = store.getProject(id);
    if (!project) throw new Error('找不到该项目。');
    if (typeof enabled !== 'boolean') throw new Error('无法识别 Git 开关状态。');
    if (pendingGitSetup.has(id)) throw new Error('此项目正在设置 Git。');
    if (!enabled) return store.updateProject(id, { gitEnabled: false });

    const checkProjectPath = () => {
      if (store.getProject(id)?.path !== project.path) throw new Error('项目目录已变化，请重新启用 Git。');
    };
    pendingGitSetup.add(id);
    try {
      const ready = await enableWorkspaceGit(project.path, async () => {
        if (!mainWindow || mainWindow.isDestroyed()) return false;
        const { response } = await dialog.showMessageBox(mainWindow, {
          type: 'question',
          title: '初始化 Git',
          message: `为「${project.name}」初始化本地 Git 仓库？`,
          detail: project.path,
          buttons: ['取消', '初始化并启用'],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) return false;
        checkProjectPath();
        return true;
      });
      checkProjectPath();
      return ready ? store.updateProject(id, { gitEnabled: true }) : project;
    } finally {
      pendingGitSetup.delete(id);
    }
  });

  ipcMain.handle('project:create-subfolder', async (_, { id }) => {
    const project = store.getSnapshot().projects.find((p) => p.id === id);
    if (!project) return null;
    const safeFolderName = (project.name || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/, '')
      .trim();
    if (!safeFolderName) return project;

    const currentBase = path.basename(project.path.replace(/[\\/]+$/, ''));
    const targetPath =
      currentBase.toLowerCase() === safeFolderName.toLowerCase()
        ? project.path
        : path.join(project.path, safeFolderName);

    fs.mkdirSync(targetPath, { recursive: true });
    const updated = store.updateProject(id, { path: targetPath });

    const threads = store.getSnapshot().threads.filter((t) => t.projectId === id);
    for (const t of threads) {
      await stopAnyThreadRuntime(t.id);
    }
    return updated;
  });

  ipcMain.handle('project:check-existence', () => {
    const projects = store.getSnapshot().projects;
    return checkDirectoriesExist(projects.map((p) => ({ id: p.id, path: p.path })));
  });

  ipcMain.handle('project:remove', async (_, { id }) => {
    const threads = store.getSnapshot().threads.filter((t) => t.projectId === id);
    for (const t of threads) {
      await stopAnyThreadRuntime(t.id);
      workspaceChangesTracker.clearThread(t.id);
    }
    store.removeProject(id);
    return true;
  });

  ipcMain.handle('shell:open-path', async (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return false;
    const err = await shell.openPath(targetPath);
    return !err;
  });

  ipcMain.handle('shell:show-in-folder', (_, targetPath: string) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('shell:open-with-dialog', async (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return false;
    if (process.platform === 'win32') {
      try {
        const child = spawn('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', path.resolve(targetPath)], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return true;
      } catch {
        const err = await shell.openPath(targetPath);
        return !err;
      }
    }
    const err = await shell.openPath(targetPath);
    return !err;
  });

  ipcMain.handle('shell:save-file-as', async (_, targetPath: string) => {
    try {
      const resolved = String(targetPath || '').trim();
      if (!resolved || !fs.existsSync(resolved)) {
        return { ok: false, error: '源文件不存在' };
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        return { ok: false, error: '当前路径不是文件' };
      }
      const baseName = path.basename(resolved);
      const ext = path.extname(resolved).replace(/^\./, '');
      const filters = ext
        ? [
            { name: `${ext.toUpperCase()} 文件`, extensions: [ext] },
            { name: '所有文件', extensions: ['*'] },
          ]
        : [{ name: '所有文件', extensions: ['*'] }];
      const saveOpts = {
        title: '另存为',
        defaultPath: path.join(app.getPath('downloads'), baseName),
        filters,
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { ok: false, cancelled: true };
      }
      await fs.promises.copyFile(resolved, res.filePath);
      return { ok: true, savedPath: res.filePath };
    } catch (err: any) {
      return { ok: false, error: err?.message || '另存为失败' };
    }
  });

  ipcMain.handle('shell:copy-file-content', async (_, targetPath: string) => {
    try {
      const resolved = String(targetPath || '').trim();
      if (!resolved || !fs.existsSync(resolved)) {
        return { ok: false, error: '文件不存在' };
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        clipboard.writeText(resolved);
        return { ok: true, kind: 'path' as const };
      }
      const ext = path.extname(resolved).toLowerCase();
      if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'].includes(ext)) {
        const img = nativeImage.createFromPath(resolved);
        if (!img.isEmpty()) {
          clipboard.writeImage(img);
          return { ok: true, kind: 'image' as const };
        }
      }
      const maxTextBytes = 2 * 1024 * 1024;
      if (stat.size <= maxTextBytes) {
        const buf = await fs.promises.readFile(resolved);
        const probeLen = Math.min(buf.length, 4096);
        let isBinary = false;
        for (let i = 0; i < probeLen; i += 1) {
          if (buf[i] === 0) {
            isBinary = true;
            break;
          }
        }
        if (!isBinary) {
          clipboard.writeText(buf.toString('utf8'));
          return { ok: true, kind: 'text' as const };
        }
      }
      // Binary file (Excel, PowerPoint, PDF, ZIP, etc.): on Windows copy as file object for Ctrl+V
      if (process.platform === 'win32') {
        const escaped = path.resolve(resolved).replace(/'/g, "''");
        await new Promise<void>((resolve, reject) => {
          const child = spawn(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -LiteralPath '${escaped}'`],
            { windowsHide: true, stdio: 'ignore' }
          );
          child.once('error', reject);
          child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
        });
        return { ok: true, kind: 'file' as const };
      }
      clipboard.writeText(resolved);
      return { ok: true, kind: 'path' as const };
    } catch (err: any) {
      return { ok: false, error: err?.message || '复制文件内容失败' };
    }
  });

  ipcMain.handle('shell:check-files-exist', (_, paths: string[]) => {
    const out: Record<string, boolean> = {};
    if (!Array.isArray(paths)) return out;
    for (const raw of paths.slice(0, 60)) {
      const p = String(raw || '').trim();
      if (!p) continue;
      try {
        out[p] = fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        out[p] = false;
      }
    }
    return out;
  });

  ipcMain.handle('media:show-image-in-folder', (_, source: ImageFileSource) => {
    try {
      shell.showItemInFolder(localImagePath(source) || stageImageFile(source));
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.on('media:drag-image', (event, source: ImageFileSource) => {
    try {
      // Stage a copy so a drop can never move the user's original image.
      const file = stageImageFile(source);
      const image = nativeImage.createFromPath(file);
      const icon = image.isEmpty() ? image : image.resize({ width: Math.min(72, image.getSize().width) });
      event.sender.startDrag({ file, icon });
    } catch (error) {
      console.warn('Unable to drag image', error);
    }
  });

  ipcMain.handle('media:download-image-url', (event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) event.sender.downloadURL(url);
  });

  ipcMain.handle('media:read-local-image', (_, rawPath: string) => {
    try {
      let cleaned = String(rawPath || '').trim();
      if (!cleaned) return { ok: false, error: '空路径' };
      if (/^file:\/\//i.test(cleaned)) {
        cleaned = decodeURIComponent(cleaned.replace(/^file:\/+/i, ''));
        if (process.platform === 'win32' && !/^[A-Za-z]:/.test(cleaned) && cleaned.startsWith('/')) {
          cleaned = cleaned.slice(1);
        }
        if (process.platform !== 'win32' && !cleaned.startsWith('/')) {
          cleaned = `/${cleaned}`;
        }
      }
      // Strip optional #L1-L2 or ?query fragments
      cleaned = cleaned.replace(/[#?].*$/, '').trim();
      const resolved = path.resolve(cleaned);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        return { ok: false, error: '图片文件不存在' };
      }
      const ext = path.extname(resolved).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.bmp': 'image/bmp',
        '.svg': 'image/svg+xml',
      };
      const mimeType = mimeMap[ext];
      if (!mimeType) {
        return { ok: false, error: '不支持的图片格式' };
      }
      const stat = fs.statSync(resolved);
      if (stat.size > 30 * 1024 * 1024) {
        return { ok: false, error: '图片超过 30MB 限制' };
      }
      const buf = fs.readFileSync(resolved);
      return {
        ok: true,
        dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
        mimeType,
        filePath: resolved,
        fileName: path.basename(resolved),
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('shell:open-external', async (_, url: string) => {
    const trimmed = String(url || '').trim();
    if (/^https?:\/\//i.test(trimmed)) {
      await shell.openExternal(trimmed);
      return true;
    }
    return false;
  });

  ipcMain.handle('shell:open-vscode', async (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return false;
    try {
      const child = spawn(process.platform === 'win32' ? 'code.cmd' : 'code', [targetPath], {
        detached: true,
        stdio: 'ignore',
        shell: process.platform === 'win32',
        windowsHide: true,
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('shell:open-git-bash', async (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return false;
    try {
      if (process.platform === 'win32') {
        const candidates = [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'git-bash.exe'),
          path.join(
            process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
            'Git',
            'git-bash.exe'
          ),
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'git-bash.exe'),
        ];

        try {
          const whereOut = execFileSync('where', ['git'], {
            encoding: 'utf-8',
            windowsHide: true,
            timeout: 2000,
          });
          for (const line of whereOut.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            // Typically ...\Git\cmd\git.exe or ...\Git\bin\git.exe
            const candidate = path.resolve(path.dirname(trimmed), '..', 'git-bash.exe');
            if (!candidates.includes(candidate)) candidates.push(candidate);
          }
        } catch {
          // ignore where failure
        }

        const gitBashExe = candidates.find((p) => p && fs.existsSync(p));
        if (!gitBashExe) return false;

        const child = spawn(gitBashExe, [`--cd=${targetPath}`], {
          cwd: targetPath,
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
        return true;
      }

      if (process.platform === 'darwin') {
        const child = spawn('open', ['-a', 'Terminal', targetPath], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
        return true;
      }

      const child = spawn('x-terminal-emulator', ['--working-directory', targetPath], {
        cwd: targetPath,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  });

  // Threads
  ipcMain.handle('thread:create', (_, { projectId, title, permissionMode, engine }) => {
    return store.createThread(projectId, title, permissionMode, engine);
  });

  ipcMain.handle('thread:update', async (_, { id, patch }) => {
    const prev = store.getThread(id);
    if (prev?.codeReview && patch?.permissionMode && patch.permissionMode !== 'readonly') {
      throw new Error('代码审查会话使用只读权限。');
    }
    const prevEngine = prev?.engine ?? 'pi';
    const prevProto = findProviderConfig(store, prevEngine).protocol;
    const isEngineSwitch = Boolean(prev && patch?.engine && prevEngine !== patch.engine);
    const updated = store.updateThread(
      id,
      isEngineSwitch ? { ...patch, externalSessionId: undefined } : patch
    );
    if (isEngineSwitch) {
      const nextProto = findProviderConfig(store, patch.engine).protocol;
      // Stop the previous runtime in background when switching protocol (don't block the new CLI spawn!)
      if (prevProto !== nextProto) {
        if (prevProto === 'acp') void agyManager.stopRuntime(id).catch(() => {});
        else if (prevProto === 'codex-app-server') void codexManager.stopRuntime(id).catch(() => {});
        else void rpcManager.stopRuntime(id).catch(() => {});
      } else if (prevProto === 'acp') {
        // Switching between two different ACP providers (e.g. Antigravity -> DeepSeek)
        await agyManager.stopRuntime(id).catch(() => {});
      }
      return updated;
    }
    if (prev && patch?.permissionMode && prev.permissionMode !== patch.permissionMode) {
      const proto = getThreadProtocol(id);
      if (proto === 'acp') {
        await agyManager.ensureRuntime(id, true).catch(() => {});
      } else if (proto === 'codex-app-server') {
        await codexManager.ensureRuntime(id, true).catch(() => {});
      } else {
        await rpcManager.ensureRuntime(id, true).catch(() => {});
      }
    }
    return updated;
  });

  ipcMain.handle('thread:archive', async (_, { id }) => {
    await stopAnyThreadRuntime(id);
    return store.archiveThread(id);
  });

  ipcMain.handle('thread:unarchive', (_, { id }) => store.unarchiveThread(id));

  ipcMain.handle('thread:remove', async (_, { id }) => {
    await stopAnyThreadRuntime(id);
    workspaceChangesTracker.clearThread(id);
    store.removeThread(id);
    return true;
  });

  ipcMain.handle('thread:read-cached-messages', (_, { threadId }) => {
    const thread = store.getThread(threadId);
    return { messages: readSessionTranscript(thread?.sessionFile) ?? [] };
  });

  ipcMain.handle('thread:branch-to-new', (_, { threadId, messageTimestamp }) => {
    const source = store.getThread(threadId);
    if (!source) throw new Error('找不到源会话');
    const project = store.getProject(source.projectId);
    if (!project) throw new Error('找不到所属项目');

    // Codex-style numeric suffix: "Title" -> "Title (2)" -> "Title (3)"
    const baseTitle = source.title
      .replace(/\s*\(\d+\)$/, '')
      .replace(/\s*\(分支(?:\s*\d+)?\)$/, '')
      .trim();
    const existingTitles = new Set(
      store
        .getSnapshot()
        .threads.filter((t) => t.projectId === source.projectId)
        .map((t) => t.title)
    );
    let branchNum = 2;
    while (existingTitles.has(`${baseTitle} (${branchNum})`)) {
      branchNum++;
    }

    const newThread = store.createThread(
      source.projectId,
      `${baseTitle} (${branchNum})`,
      source.permissionMode,
      source.engine
    );

    if (fs.existsSync(source.sessionFile)) {
      const rawLines = fs
        .readFileSync(source.sessionFile, 'utf-8')
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0);

      if (rawLines.length > 0) {
        const parsedLines = rawLines.map((line) => {
          try {
            return { raw: line, obj: JSON.parse(line) };
          } catch {
            return { raw: line, obj: null };
          }
        });

        let cutIndex = parsedLines.length - 1;
        if (typeof messageTimestamp === 'number' && messageTimestamp > 0) {
          let exactIdx = -1;
          let closestIdx = -1;
          for (let i = 1; i < parsedLines.length; i++) {
            const o = parsedLines[i].obj;
            if (o?.type === 'message' && o?.message?.role === 'assistant') {
              const ts = Number(o.message.timestamp || 0);
              if (ts === messageTimestamp) {
                exactIdx = i;
              } else if (ts > 0 && ts <= messageTimestamp + 2500) {
                closestIdx = i;
              }
            }
          }
          if (exactIdx >= 0) cutIndex = exactIdx;
          else if (closestIdx >= 0) cutIndex = closestIdx;

          // Ensure a multi-step tool-use assistant turn is NEVER cut in half:
          // advance through any toolResult / follow-up assistant messages of the same turn
          // until right before the next user message.
          while (cutIndex + 1 < parsedLines.length) {
            const nextObj = parsedLines[cutIndex + 1].obj;
            if (nextObj?.type === 'message' && nextObj?.message?.role === 'user') {
              break;
            }
            cutIndex++;
          }
        }

        const outLines: string[] = [];
        const firstObj = parsedLines[0].obj;
        if (firstObj && firstObj.type === 'session') {
          outLines.push(
            JSON.stringify({
              ...firstObj,
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              parentSession: source.sessionFile,
            })
          );
          for (let i = 1; i <= cutIndex; i++) {
            outLines.push(parsedLines[i].raw);
          }
        } else {
          for (let i = 0; i <= cutIndex; i++) {
            outLines.push(parsedLines[i].raw);
          }
        }

        fs.mkdirSync(path.dirname(newThread.sessionFile), { recursive: true });
        fs.writeFileSync(newThread.sessionFile, `${outLines.join('\n')}\n`, 'utf-8');
      }
    }

    return newThread;
  });

  ipcMain.handle(
    'thread:inspect-undo',
    async (_, { threadId, messageTimestamp }: { threadId: string; messageTimestamp: number }) => {
      if (!threadId || !Number.isFinite(messageTimestamp)) {
        return { reversibleFiles: [], unreversibleFiles: [] };
      }
      return await workspaceChangesTracker.inspectUndoChanges(threadId, messageTimestamp);
    }
  );

  ipcMain.handle(
    'thread:undo',
    async (
      _,
      {
        threadId,
        userMessageIndex,
        messageTimestamp,
        messageText,
        revertFiles,
      }: {
        threadId: string;
        userMessageIndex: number;
        messageTimestamp: number;
        messageText?: string;
        revertFiles?: boolean;
      }
    ) => {
      const thread = store.getThread(threadId);
      if (!thread) throw new Error('找不到目标会话');
      const proto = getThreadProtocol(threadId);

      if (proto === 'pi-rpc') {
        await rpcManager.sendCommand(threadId, { type: 'abort' }, 5000).catch(() => {});
        const forkRes = await rpcManager
          .sendCommand(threadId, { type: 'get_fork_messages' }, 10_000)
          .catch(() => null);
        const forkPoints: Array<{ entryId: string; text: string }> = Array.isArray(forkRes?.messages)
          ? forkRes.messages
          : [];

        let targetEntryId: string | undefined = forkPoints[userMessageIndex]?.entryId;
        if (!targetEntryId && forkPoints.length > 0 && messageText) {
          const origNorm = messageText.trim();
          for (let i = forkPoints.length - 1; i >= 0; i--) {
            if (String(forkPoints[i].text || '').trim() === origNorm) {
              targetEntryId = forkPoints[i].entryId;
              break;
            }
          }
        }

        if (targetEntryId) {
          const res = await rpcManager.sendCommand(
            threadId,
            { type: 'fork', entryId: targetEntryId },
            15_000
          );
          if (res?.cancelled) {
            return { cancelled: true, restoredCount: 0, deletedCount: 0, skippedCount: 0 };
          }
        } else if (userMessageIndex === 0) {
          await rpcManager.sendCommand(threadId, { type: 'new_session' }, 15_000);
        } else {
          throw new Error('未能定位该历史消息的撤回节点，请先刷新会话后重试');
        }
      } else {
        if (proto === 'acp') {
          await agyManager.stopRuntime(threadId).catch(() => {});
        } else {
          await codexManager.stopRuntime(threadId).catch(() => {});
        }
        if (thread.sessionFile && fs.existsSync(thread.sessionFile)) {
          const rawLines = fs
            .readFileSync(thread.sessionFile, 'utf-8')
            .split(/\r?\n/)
            .filter((l) => l.trim().length > 0);
          let seenUsers = 0;
          let cutIdx = -1;
          for (let i = 0; i < rawLines.length; i++) {
            try {
              const obj = JSON.parse(rawLines[i]);
              if (obj?.type === 'message' && obj?.message?.role === 'user') {
                const ts = Number(obj.message.timestamp || 0);
                if (
                  seenUsers === userMessageIndex ||
                  (messageTimestamp > 0 && ts > 0 && ts === messageTimestamp)
                ) {
                  cutIdx = i;
                  break;
                }
                seenUsers++;
              }
            } catch {
              // ignore malformed jsonl line
            }
          }
          if (cutIdx >= 0) {
            const kept = rawLines.slice(0, cutIdx);
            fs.writeFileSync(
              thread.sessionFile,
              kept.length > 0 ? `${kept.join('\n')}\n` : '',
              'utf-8'
            );
          }
        }
        if (thread.externalSessionId) {
          store.updateThread(threadId, { externalSessionId: '' });
        }
      }

      const revertResult = await workspaceChangesTracker.revertChangesSince(
        threadId,
        messageTimestamp,
        Boolean(revertFiles)
      );
      mainWindow?.webContents.send('workspace:turn-changes', { threadId });
      return { ok: true, cancelled: false, ...revertResult };
    }
  );

  // CLI Engines (Pi / OpenAI Codex CLI / Antigravity & All ACP CLIs)
  const emitCliLoginEvent = (payload: CliLoginEventPayload) => {
    mainWindow?.webContents.send('cli-engines:login-event', payload);
  };
  ipcMain.handle('cli-engines:check-all', async () => {
    const start = Date.now();
    diagnostics.record({ action: 'cli-check', result: 'started' });
    try {
      const result = await checkAllCliEngines(store);
      diagnostics.record(
        { action: 'cli-check', result: result.engines.some((item) => item.detectionFailed) ? 'failed' : 'ok', elapsedMs: Date.now() - start },
        ...result.engines.filter((item) => item.enabled).map((item) => ({
          action: 'cli-check' as const,
          result: item.detectionFailed || (!item.installed && item.diagnosticReason !== 'missing_command') ? 'failed' as const
            : item.installed ? 'ok' as const : 'missing' as const,
          reason: item.diagnosticReason,
          preset: item.presetId,
          customPath: Boolean(item.binaryPath),
          cliVersion: item.version,
        })),
      );
      return result;
    } catch (error) {
      diagnostics.record({ action: 'cli-check', result: 'failed', reason: diagnosticReason(error), elapsedMs: Date.now() - start });
      throw error;
    }
  });
  ipcMain.handle('cli-engines:scan-catalog', () => scanLocalCliCatalog(store));
  ipcMain.handle('cli-engines:login', (_, { engine }: { engine: AgentEngine }) =>
    launchCliEngineLogin(engine, store, emitCliLoginEvent)
  );
  ipcMain.handle(
    'cli-engines:login-submit',
    (_, { engine, code }: { engine: AgentEngine; code: string }) =>
      submitCliLoginCode(engine, code, emitCliLoginEvent)
  );
  ipcMain.handle('cli-engines:login-cancel', (_, { engine }: { engine: AgentEngine }) =>
    cancelCliLoginSession(engine, emitCliLoginEvent)
  );
  ipcMain.handle('cli-engines:logout', async (_, { engine }: { engine: AgentEngine }) =>
    logoutCliEngine(engine, store)
  );
  ipcMain.handle(
    'cli-engines:save-api-key',
    (_, { engine, apiKey }: { engine: AgentEngine; apiKey: string }) =>
      saveCliEngineApiKey(engine, apiKey, store)
  );
  ipcMain.handle('cli-engines:install', (_, { engine }: { engine: AgentEngine }) =>
    launchCliEngineInstall(engine, store)
  );
  ipcMain.handle('cli-engines:test', async (_, { engine }: { engine: AgentEngine }) => {
    const provider = findProviderConfig(store, engine);
    const start = Date.now();
    const preset = provider.presetId;
    try {
      const result = await (() => {
        if (provider.protocol === 'acp') return agyManager.testConnection(provider);
        if (provider.protocol === 'codex-app-server') return codexManager.testConnection(provider);
        const info = rpcManager.checkInstallation();
        return { ok: info.found, agentName: provider.displayName || 'Pi CLI', version: info.version ?? undefined, error: info.error };
      })();
      diagnostics.record({ action: 'cli-test', result: result.ok ? 'ok' : 'failed', preset,
        elapsedMs: Date.now() - start, cliVersion: result.version,
        reason: result.ok ? undefined : diagnosticReason(result.error) });
      return result;
    } catch (error) {
      diagnostics.record({ action: 'cli-test', result: 'failed', preset, elapsedMs: Date.now() - start, reason: diagnosticReason(error) });
      throw error;
    }
  });

  // Multi-Engine Runtime & RPC (routes transparently by thread's provider protocol)
  ipcMain.handle('pi:check-install', () => rpcManager.checkInstallation());
  ipcMain.handle('pi:list-available-models', () => rpcManager.listAvailableModels());
  ipcMain.handle('pi:discover-local-models', async (event, manual) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('只能由主窗口发起本机模型检测');
    }
    const result = await rpcManager.scanLocalModels(manual === true);
    if (manual === true && result.added) await rpcManager.releaseIdleRuntimes();
    return result;
  });
  ipcMain.handle('pi:discover-lan-models', async (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('只能由主窗口发起局域网模型扫描');
    }
    const extra = store.getSettings().localModelPorts ?? [];
    return discoverLanModels(extra);
  });
  ipcMain.handle('pi:connect', async (_, { threadId, forceRestart }) => {
    const proto = getThreadProtocol(threadId);
    const manager = proto === 'acp' ? agyManager : proto === 'codex-app-server' ? codexManager : rpcManager;
    const engine = store.getThread(threadId)?.engine;
    const start = Date.now();
    try {
      await manager.ensureRuntime(threadId, Boolean(forceRestart));
      return manager.getStatus(threadId);
    } catch (error) {
      diagnostics.record({ action: 'cli-connect', result: 'failed',
        preset: engine ? findProviderConfig(store, engine).presetId : undefined,
        elapsedMs: Date.now() - start, reason: diagnosticReason(error) });
      throw error;
    }
  });
  ipcMain.handle('pi:stop', async (_, { threadId }) => {
    await stopAnyThreadRuntime(threadId);
    return true;
  });
  ipcMain.handle('pi:status', (_, { threadId }) => {
    const proto = getThreadProtocol(threadId);
    if (proto === 'acp') return agyManager.getStatus(threadId);
    if (proto === 'codex-app-server') return codexManager.getStatus(threadId);
    return rpcManager.getStatus(threadId);
  });
  ipcMain.handle('pi:rpc', async (_, { threadId, command, timeoutMs }) => {
    const thread = store.getThread(threadId);
    let effectiveCmd = command;
    if (
      command &&
      (command.type === 'prompt' || command.type === 'steer' || command.type === 'follow_up') &&
      !thread?.codeReview &&
      typeof command.message === 'string' &&
      command.message.includes('@rule:')
    ) {
      const expanded = expandMentionedRules(store, thread?.projectId, command.message);
      if (expanded !== command.message) {
        effectiveCmd = { ...command, message: expanded };
      }
    }
    let startedBaselineHere = false;
    if (
      command &&
      command.type === 'prompt' &&
      !thread?.codeReview &&
      !command.streamingBehavior &&
      !workspaceChangesTracker.hasActiveTurn(threadId)
    ) {
      const project = thread ? store.getProject(thread.projectId) : null;
      if (project?.path) {
        startedBaselineHere = true;
        await workspaceChangesTracker.beginTurn(threadId, project.path).catch(() => {});
      }
    }
    const proto = getThreadProtocol(threadId);
    try {
      if (effectiveCmd?.type === 'get_transcript') {
        if (proto === 'pi-rpc') {
          const messages = await readPiSessionTranscript(
            () => rpcManager.sendCommand(threadId, { type: 'get_entries' }, timeoutMs),
            thread?.sessionFile,
          );
          return { messages };
        }
        // External adapters already serve their persisted transcript via get_messages.
        effectiveCmd = { type: 'get_messages' };
      }
      if (proto === 'acp') return await agyManager.sendCommand(threadId, effectiveCmd, timeoutMs);
      if (proto === 'codex-app-server') {
        return await codexManager.sendCommand(threadId, effectiveCmd, timeoutMs);
      }
      return await rpcManager.sendCommand(threadId, effectiveCmd, timeoutMs);
    } catch (err) {
      if (startedBaselineHere) {
        workspaceChangesTracker.cancelTurn(threadId);
      }
      throw err;
    }
  });
  ipcMain.handle('pi:extension-ui-response', (_, { threadId, response }) => {
    const browserConfirm = typeof response?.id === 'string'
      ? pendingBrowserConfirmations.get(response.id)
      : undefined;
    if (browserConfirm) {
      if (browserConfirm.threadId !== threadId) return false;
      browserConfirm.finish(Boolean(response?.confirmed));
      return true;
    }
    const proto = getThreadProtocol(threadId);
    if (proto === 'acp') return agyManager.sendExtensionUIResponse(threadId, response);
    if (proto === 'codex-app-server') return codexManager.sendExtensionUIResponse(threadId, response);
    return rpcManager.sendExtensionUIResponse(threadId, response);
  });

  ipcMain.handle('dialog:pick-attachments', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '附加图片或文件',
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled) return [];
    const attachments: Array<{
      name: string;
      path: string;
      kind: 'image' | 'file';
      mimeType?: string;
      base64?: string;
    }> = [];
    for (const filePath of res.filePaths) {
      const ext = path.extname(filePath).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
      };
      if (ext in mimeMap) {
        const buf = fs.readFileSync(filePath);
        attachments.push({
          name: path.basename(filePath),
          path: filePath,
          kind: 'image',
          mimeType: mimeMap[ext],
          base64: buf.toString('base64'),
        });
      } else {
        attachments.push({
          name: path.basename(filePath),
          path: filePath,
          kind: 'file',
        });
      }
    }
    return attachments;
  });

  // Skills (Universal + Per-CLI scoped registry)
  const syncActiveSkillsAcrossEngines = async () => {
    await rpcManager.restartAllActiveForSkillsChange();
    codexManager.refreshSkillsStatus();
    agyManager.refreshSkillsStatus();
  };
  ipcMain.handle('skills:list', () => skillsManager.listSkills());
  ipcMain.handle('skills:read', (_, { skillId }) => skillsManager.readSkill(skillId));
  ipcMain.handle('skills:create', async (_, input) => {
    const created = skillsManager.createSkill(input);
    await syncActiveSkillsAcrossEngines();
    return created;
  });
  ipcMain.handle('skills:update', async (_, { skillId, input }) => {
    const updated = skillsManager.updateSkill(skillId, input);
    await syncActiveSkillsAcrossEngines();
    return updated;
  });
  ipcMain.handle('skills:toggle', async (_, { skillId, enabled }) => {
    const updated = skillsManager.toggleSkill(skillId, enabled);
    await syncActiveSkillsAcrossEngines();
    return updated;
  });
  ipcMain.handle('skills:delete', async (_, { skillId, deleteFiles }) => {
    const ok = skillsManager.deleteSkill(skillId, deleteFiles ?? true);
    await syncActiveSkillsAcrossEngines();
    return ok;
  });
  ipcMain.handle('skills:pick-path', async (_, { kind }) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: kind === 'folder' ? '选择 Skill 文件夹（含 SKILL.md）' : '选择 SKILL.md 文件',
      properties: [kind === 'folder' ? 'openDirectory' : 'openFile'],
      filters: kind === 'file' ? [{ name: 'Markdown', extensions: ['md'] }] : undefined,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('skills:import', async (_, { sourcePath, mode, singleFile }) => {
    const imported = skillsManager.importFromPath(sourcePath, mode, { singleFile: singleFile === true });
    await syncActiveSkillsAcrossEngines();
    return imported;
  });
  ipcMain.handle('skills:scan-external', (_, { projectPath }) => {
    return skillsManager.scanExternalSkills(projectPath);
  });
  ipcMain.handle('skills:open-dir', async () => {
    await shell.openPath(store.getSkillsDir());
    return store.getSkillsDir();
  });
  ipcMain.handle('skills:import-github', (_, { url }) => skillsManager.importFromGitHub(url));

  ipcMain.handle('plugins:catalog', () => pluginsManager.listCatalog());
  ipcMain.handle('plugins:install', async (_, { id }) => {
    const installed = pluginsManager.installFromLibrary(id);
    await syncActiveSkillsAcrossEngines();
    return installed;
  });
  ipcMain.handle('plugins:create', async (_, input) => {
    const plugin = pluginsManager.create(input);
    await syncActiveSkillsAcrossEngines();
    return plugin;
  });
  ipcMain.handle('plugins:import-folder', async () => {
    if (!mainWindow) return null;
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '选择含 sigma-plugin.json 的插件文件夹',
      properties: ['openDirectory'],
    });
    return selection.canceled || !selection.filePaths[0] ? null : pluginsManager.importFolder(selection.filePaths[0]);
  });
  ipcMain.handle('plugins:import-github', (_, { url }) => pluginsManager.importGitHub(url));
  ipcMain.handle('plugins:toggle', async (_, { id, enabled }) => {
    const plugin = pluginsManager.toggle(id, enabled === true);
    await syncActiveSkillsAcrossEngines();
    return plugin;
  });
  ipcMain.handle('plugins:save-env', async (_, { id, envValues }) => {
    const result = pluginsManager.saveEnv(id, envValues ?? {});
    if (result.mcpSync === 'synced' || result.mcpSync === 'missing-required') {
      await syncActiveSkillsAcrossEngines().catch(() => {
        console.warn('[plugins] saved MCP configuration but could not refresh active runtimes');
      });
    }
    return result;
  });
  ipcMain.handle('plugins:env-mcp-status', (_, { id }) => pluginsManager.getEnvMcpStatus(id));
  ipcMain.handle('plugins:mcp-auth-status', () => pluginsManager.getMcpAuthStatusMap());
  ipcMain.handle('plugins:auth-mcp', async (_, { serverKey }: { serverKey: string }) => {
    const safeKey = String(serverKey || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeKey) throw new Error('无效的 MCP 服务标识');
    const result = await launchSilentPiAuth(`mcp:${safeKey}`, ['mcp', 'login', safeKey], () => {
      const authorized = pluginsManager.getMcpAuthStatusMap()[safeKey] === true;
      if (authorized) void syncActiveSkillsAcrossEngines();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('plugins:mcp-auth-changed', {
          serverKey: safeKey,
          authorized,
        });
      }
    });
    if (!result.started && result.error) {
      throw new Error(result.error);
    }
    return result;
  });

  ipcMain.handle('plugins:browser-login', async (_, { pluginId }: { pluginId: string }) => {
    const safeId = String(pluginId || '').trim();
    const catalogItem = pluginsManager.listCatalog().find((item) => item.id === safeId);
    const guide = catalogItem?.authGuide;
    if (!guide) {
      throw new Error('该插件暂不支持一键浏览器登录。');
    }

    const emitProgress = (payload: Record<string, any>) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('plugins:browser-login-event', { pluginId: safeId, ...payload });
      }
    };

    const findCli = (bin: string): string | null => {
      try {
        const isWin = process.platform === 'win32';
        const out = execFileSync(isWin ? 'where.exe' : 'which', [bin], {
          encoding: 'utf-8',
          windowsHide: true,
          timeout: 3000,
        });
        const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (isWin) {
          return lines.find((l) => /\.(exe|cmd)$/i.test(l)) ?? lines[0] ?? null;
        }
        return lines[0] ?? null;
      } catch {
        return null;
      }
    };

    if (guide.kind === 'github-browser') {
      const ghBin = findCli('gh');
      if (ghBin) {
        // 1. If already authenticated in local GitHub CLI, import token directly with zero clicks!
        try {
          const existingToken = execFileSync(ghBin, ['auth', 'token'], {
            encoding: 'utf-8',
            windowsHide: true,
            timeout: 4000,
          }).trim();
          if (existingToken && /^(gh[opusr]_|github_pat_)/i.test(existingToken)) {
            const saved = pluginsManager.saveEnv(safeId, { GITHUB_PERSONAL_ACCESS_TOKEN: existingToken });
            await syncActiveSkillsAcrossEngines().catch(() => {});
            emitProgress({ type: 'success', message: '已自动复用本机 GitHub 登录状态并同步配置！' });
            return {
              mode: 'imported',
              saved: true,
              mcpSync: saved.mcpSync,
              message: '已自动复用本机 GitHub 登录状态并同步配置！',
            };
          }
        } catch {
          // Not logged in yet; proceed to web device flow below.
        }

        // 2. Launch `gh auth login --web` device flow and open browser directly
        const sessionKey = `plugin-gh:${safeId}`;
        const prev = activeSilentAuthProcs.get(sessionKey);
        if (prev) {
          activeSilentAuthProcs.delete(sessionKey);
          try { prev.kill(); } catch { /* ignore */ }
        }
        const proc = spawn(
          ghBin,
          ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--scopes', 'repo,read:org,workflow'],
          {
            shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(ghBin),
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env },
          }
        );
        activeSilentAuthProcs.set(sessionKey, proc);

        return await new Promise((resolve) => {
          let settled = false;
          let buf = '';
          let userCode: string | undefined;
          let opened = false;
          let sentEnter = false;
          const deviceUrl = 'https://github.com/login/device';

          const finish = (res: Record<string, any>) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(res);
          };

          const timer = setTimeout(() => {
            if (!opened) {
              opened = true;
              void shell.openExternal(deviceUrl).catch(() => {});
            }
            finish({
              mode: 'device-flow',
              userCode,
              authUrl: deviceUrl,
              message: userCode
                ? `已在浏览器打开 GitHub 授权页，输入验证码 ${userCode} 后将自动保存。`
                : '已在浏览器打开 GitHub 授权页，完成授权后将自动保存。',
            });
          }, 3000);

          const onChunk = (chunk: Buffer) => {
            buf += stripAnsiCodes(chunk.toString('utf-8'));
            const codeMatch = buf.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
            if (codeMatch && !userCode) {
              userCode = codeMatch[1];
              emitProgress({ type: 'device_code', userCode, verificationUri: deviceUrl });
            }
            if (!sentEnter && /press enter/i.test(buf)) {
              sentEnter = true;
              try { proc.stdin.write('\n'); } catch { /* ignore */ }
            }
            if (userCode && !opened) {
              opened = true;
              void shell.openExternal(deviceUrl).catch(() => {});
              finish({
                mode: 'device-flow',
                userCode,
                authUrl: deviceUrl,
                message: `已在浏览器打开 GitHub 授权页，输入验证码 ${userCode} 后将自动保存。`,
              });
            }
          };

          proc.stdout.on('data', onChunk);
          proc.stderr.on('data', onChunk);
          proc.on('error', (err) => {
            if (activeSilentAuthProcs.get(sessionKey) === proc) activeSilentAuthProcs.delete(sessionKey);
            emitProgress({ type: 'error', message: err.message });
            finish({ mode: 'error', error: err.message });
          });
          proc.on('exit', async (code) => {
            if (activeSilentAuthProcs.get(sessionKey) === proc) activeSilentAuthProcs.delete(sessionKey);
            if (code === 0) {
              try {
                const token = execFileSync(ghBin, ['auth', 'token'], {
                  encoding: 'utf-8',
                  windowsHide: true,
                  timeout: 4000,
                }).trim();
                if (token) {
                  pluginsManager.saveEnv(safeId, { GITHUB_PERSONAL_ACCESS_TOKEN: token });
                  await syncActiveSkillsAcrossEngines().catch(() => {});
                  emitProgress({ type: 'success', message: '已完成 GitHub 浏览器登录并自动保存令牌！' });
                  finish({ mode: 'imported', saved: true, message: '已完成 GitHub 浏览器登录并自动保存令牌！' });
                  return;
                }
              } catch {
                // fall through
              }
            }
            const lastErr = buf.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0] || 'GitHub 登录未完成';
            emitProgress({ type: 'error', message: lastErr });
            finish({ mode: 'error', error: lastErr });
          });
        });
      }

      // 3. Fallback when `gh` is not installed: open pre-filled GitHub token page with required scopes checked!
      const targetUrl = guide.actionUrl || 'https://github.com/settings/tokens/new?description=Sigma+Desk&scopes=repo,read:org,workflow';
      await shell.openExternal(targetUrl);
      return {
        mode: 'web-prefilled',
        authUrl: targetUrl,
        message: '已在浏览器打开已预设好权限的 GitHub 令牌页面，拉到底部点击绿色「Generate token」，复制粘贴到下方保存即可。',
      };
    }

    if (guide.kind === 'cli-browser') {
      const isWin = process.platform === 'win32';
      let cmd = '';
      let args: string[] = [];
      let shellMode = false;
      if (guide.cliLoginId === 'firebase') {
        const fb = findCli('firebase');
        if (fb) {
          cmd = fb;
          args = ['login'];
          shellMode = isWin && /\.(cmd|bat)$/i.test(fb);
        } else {
          cmd = isWin ? 'cmd.exe' : 'npx';
          args = isWin ? ['/d', '/c', 'npx', '-y', 'firebase-tools@latest', 'login'] : ['-y', 'firebase-tools@latest', 'login'];
        }
      } else if (guide.cliLoginId === 'gmail-oauth') {
        const gmailDir = path.join(os.homedir(), '.gmail-mcp');
        const gmailKeysPath = path.join(gmailDir, 'gcp-oauth.keys.json');
        if (!fs.existsSync(gmailKeysPath)) {
          // 1. Try reusing an OAuth JSON already configured on another Google Workspace plugin
          let existingJsonPath: string | null = null;
          for (const p of store.getPlugins()) {
            const candidate =
              p.envValues?.GDRIVE_CREDENTIALS_PATH ||
              p.envValues?.GOOGLE_OAUTH_CREDENTIALS ||
              p.envValues?.CREDENTIALS_PATH;
            if (candidate && fs.existsSync(candidate)) {
              existingJsonPath = candidate;
              break;
            }
          }
          // 2. Otherwise let the user pick the downloaded Google OAuth JSON file directly
          if (!existingJsonPath && mainWindow && !mainWindow.isDestroyed()) {
            const picked = await dialog.showOpenDialog(mainWindow, {
              title: '选择从 Google Cloud 下载的 OAuth 凭证 JSON 文件',
              filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }],
              properties: ['openFile'],
            });
            if (picked.canceled || !picked.filePaths[0]) {
              return {
                mode: 'web-prefilled',
                authUrl: guide.actionUrl,
                message: '已取消选择凭证文件。若尚未下载，请先点击「前往 Google Cloud 下载凭证」。',
              };
            }
            existingJsonPath = picked.filePaths[0];
          }
          if (!existingJsonPath || !fs.existsSync(existingJsonPath)) {
            throw new Error('请先前往 Google Cloud 下载桌面应用 OAuth JSON 凭证文件，再点击授权。');
          }
          fs.mkdirSync(gmailDir, { recursive: true });
          fs.copyFileSync(existingJsonPath, gmailKeysPath);
        }
        cmd = isWin ? 'cmd.exe' : 'npx';
        args = isWin
          ? ['/d', '/c', 'npx', '-y', '@gongrzhe/server-gmail-autoauth-mcp', 'auth']
          : ['-y', '@gongrzhe/server-gmail-autoauth-mcp', 'auth'];
      } else if (guide.cliLoginId === 'gcloud-adc') {
        const gcloud = findCli('gcloud');
        if (!gcloud) {
          throw new Error('未检测到本机 gcloud CLI，请先安装 Google Cloud CLI 后再点击登录。');
        }
        cmd = gcloud;
        args = ['auth', 'application-default', 'login'];
        shellMode = isWin && /\.(cmd|bat)$/i.test(gcloud);
      } else {
        throw new Error('不支持的浏览器登录方式。');
      }

      const sessionKey = `plugin-cli:${safeId}`;
      const prev = activeSilentAuthProcs.get(sessionKey);
      if (prev) {
        activeSilentAuthProcs.delete(sessionKey);
        try { prev.kill(); } catch { /* ignore */ }
      }
      const proc = spawn(cmd, args, {
        shell: shellMode,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      });
      activeSilentAuthProcs.set(sessionKey, proc);

      return await new Promise((resolve) => {
        let settled = false;
        let out = '';
        let authUrl: string | undefined;
        let openedFallback = false;

        const finish = (res: Record<string, any>) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(res);
        };

        const timer = setTimeout(() => {
          finish({
            mode: 'cli-browser',
            authUrl,
            message: '已在浏览器中打开账号登录页面，完成授权后将自动生效。',
          });
        }, 3000);

        const onChunk = (chunk: Buffer) => {
          out += stripAnsiCodes(chunk.toString('utf-8'));
          const found = extractFirstHttpUrl(out);
          if (found && !authUrl && !/localhost|127\.0\.0\.1/i.test(found)) {
            authUrl = found;
          }
          if (authUrl && !openedFallback && /(open|visit|browser|navigate)/i.test(out)) {
            openedFallback = true;
            void shell.openExternal(authUrl).catch(() => {});
          }
          if (authUrl && !settled) {
            setTimeout(() => {
              finish({
                mode: 'cli-browser',
                authUrl,
                message: '已在浏览器中打开账号登录页面，完成授权后将自动生效。',
              });
            }, 400);
          }
        };

        proc.stdout.on('data', onChunk);
        proc.stderr.on('data', onChunk);
        proc.on('error', (err) => {
          if (activeSilentAuthProcs.get(sessionKey) === proc) activeSilentAuthProcs.delete(sessionKey);
          emitProgress({ type: 'error', message: err.message });
          finish({ mode: 'error', error: err.message });
        });
        proc.on('exit', async (code) => {
          if (activeSilentAuthProcs.get(sessionKey) === proc) activeSilentAuthProcs.delete(sessionKey);
          if (code === 0) {
            await syncActiveSkillsAcrossEngines().catch(() => {});
            emitProgress({ type: 'success', message: `已完成「${catalogItem?.name || safeId}」浏览器登录！` });
            finish({ mode: 'cli-browser', saved: true, message: `已完成「${catalogItem?.name || safeId}」浏览器登录！` });
          } else {
            const lastErr = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0] || '浏览器登录未完成';
            emitProgress({ type: 'error', message: lastErr });
            finish({ mode: 'error', error: lastErr });
          }
        });
      });
    }

    if (guide.actionUrl && safeBrowserUrl(guide.actionUrl)) {
      await shell.openExternal(guide.actionUrl);
      return {
        mode: 'web-prefilled',
        authUrl: guide.actionUrl,
        message: '已在浏览器中打开官方获取页面，按指引复制凭证并粘贴到下方保存即可。',
      };
    }

    throw new Error('该插件未配置浏览器登录入口。');
  });
  ipcMain.handle('plugins:remove', async (_, { id }) => {
    pluginsManager.remove(id);
    await syncActiveSkillsAcrossEngines();
  });
  ipcMain.handle('rules:list', () => store.getRules());
  ipcMain.handle('rules:upsert', async (_, input) => {
    const rule = store.upsertRule(input);
    await syncActiveSkillsAcrossEngines();
    return rule;
  });
  ipcMain.handle('rules:delete', async (_, { id }) => {
    const ok = store.removeRule(id);
    await syncActiveSkillsAcrossEngines();
    return ok;
  });
  ipcMain.handle('plugins:open-folder', async (_, { id }) => {
    const error = await shell.openPath(pluginsManager.getFolder(id));
    if (error) throw new Error(error);
  });
  ipcMain.handle('plugins:copy-skill', (_, { pluginId, name }) => {
    const plugin = store.getPlugins().find((item) => item.id === pluginId);
    const skill = plugin?.skills.find((item) => item.name === name);
    if (!skill) throw new Error('找不到该插件技能');
    if (store.getSkills().some((item) => item.name.toLowerCase() === skill.name)) {
      throw new Error(`「${skill.name}」已有独立版本，请在我的技能中编辑`);
    }
    return skillsManager.importFromPath(skill.path, 'copy', { enabled: false });
  });

  // Voice STT: Local Offline Paraformer Live Stream & Custom Whisper/SenseVoice API
  ipcMain.handle('voice:capabilities', () => getVoiceCapabilities(store));
  let voiceInstallation: Promise<{ ok: boolean; cancelled?: boolean; error?: string }> | null = null;
  ipcMain.handle('voice:install-local', (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return { ok: false };
    if (getVoiceCapabilities(store).hasLocalParaformer) return { ok: true };
    if (voiceInstallation) return voiceInstallation;
    const window = mainWindow;
    const report = (progress: VoiceModelProgress) => {
      if (!window.isDestroyed()) window.webContents.send('voice:model-progress', progress);
    };
    voiceInstallation = (async () => {
      const previewArchive = path.join(app.getAppPath(), 'release', voiceRuntimeRelease.asset);
      const previewAvailable = !app.isPackaged && fs.existsSync(previewArchive);
      const sizeMB = Math.round(voiceRuntimeRelease.size / 1_000_000);
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        message: '安装 Paraformer-zh 离线语音模型？',
        detail: previewAvailable
          ? `将使用项目里已经准备好的模型包（约 ${sizeMB} MB）。安装后可离线转写。`
          : `安装包约 ${sizeMB} MB，安装后可离线转写。你可以从 Sigma Desk 的 GitHub 发布页下载，或选择已有的本地安装包。`,
        buttons: ['稍后', previewAvailable ? '安装本地模型包' : '下载并安装', '选择本地安装包'],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
      });
      if (response === 0) return { ok: false, cancelled: true };
      let localArchive = previewAvailable ? previewArchive : undefined;
      if (response === 2) {
        const picked = await dialog.showOpenDialog(window, {
          title: '选择 Sigma Desk 离线模型安装包',
          properties: ['openFile'],
          filters: [{ name: '离线模型压缩包', extensions: ['gz'] }],
        });
        if (picked.canceled || !picked.filePaths[0]) return { ok: false, cancelled: true };
        localArchive = picked.filePaths[0];
      }
      report({ phase: 'download', percent: 0 });
      const start = Date.now();
      try {
        await installVoiceRuntime(app.getPath('userData'), report, (url, options) => net.fetch(url, options), localArchive);
        diagnostics.record({ action: 'voice-install', result: 'ok', elapsedMs: Date.now() - start });
      } catch (error) {
        diagnostics.record({ action: 'voice-install', result: 'failed', reason: diagnosticReason(error), elapsedMs: Date.now() - start });
        throw error;
      }
      report({ phase: 'complete' });
      return { ok: true };
    })().catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      .finally(() => {
        voiceInstallation = null;
        report({ phase: 'idle' });
      });
    return voiceInstallation;
  });
  ipcMain.handle('voice:warmup-local', async () => warmupLocalParaformer());
  ipcMain.handle('voice:transcribe', async (_, input) => {
    return transcribeAudioBuffer(store, input ?? { audioBase64: '' });
  });
  ipcMain.handle('voice:stream-start', () => {
    return startLocalVoiceStream((payload) => {
      mainWindow?.webContents.send('voice:stream-event', payload);
    });
  });
  ipcMain.on('voice:stream-pcm', (_, pcmBase64: string) => {
    pushLocalVoicePcm(pcmBase64);
  });
  ipcMain.handle('voice:stream-stop', () => {
    return stopLocalVoiceStream();
  });

  // Workspace FS & Git
  ipcMain.handle('workspace:tree', (_, { rootPath }) => listWorkspaceTree(rootPath));
  ipcMain.handle('workspace:read-file', (_, { filePath, projectPath }) =>
    readWorkspaceFilePreview(filePath, undefined, projectPath)
  );
  ipcMain.handle('workspace:git-status', (_, { projectId }) => getGitStatus(requireGitProject(projectId).path));
  ipcMain.handle('workspace:git-diff', (_, { projectId, filePath }) => getGitFileDiff(requireGitProject(projectId).path, filePath));
  ipcMain.handle('workspace:turn-changes', (_, { threadId }) =>
    workspaceChangesTracker.listTurnChanges(threadId)
  );
  ipcMain.handle('workspace:turn-diff', (_, { threadId, filePath, recordId }) =>
    workspaceChangesTracker.getTurnDiff(threadId, filePath, recordId)
  );
  ipcMain.handle('workspace:code-review-refs', (_, { projectId }) => {
    return getGitReviewRefs(requireGitProject(projectId).path);
  });
  ipcMain.handle('workspace:prepare-code-review', async (_, { projectId, threadId, engine, target, instructions }: {
    projectId: string;
    threadId?: string;
    engine: AgentEngine;
    target: CodeReviewTarget;
    instructions?: string;
  }) => {
    const project = requireGitProject(projectId);
    const source = threadId ? store.getThread(threadId) : undefined;
    if (threadId && source?.projectId !== projectId) throw new Error('来源会话与项目不匹配。');
    const focus = typeof instructions === 'string' ? instructions.trim().slice(0, 4000) : '';
    let prompt: string;
    if (target?.kind === 'turn' && source) {
      prompt = await prepareHistoricalReview(workspaceChangesTracker, source.id, target.recordId, focus);
    } else if (target?.kind === 'worktree' || target?.kind === 'base' || target?.kind === 'commit') {
      prompt = await prepareCodeReviewPrompt({ ...await getGitReviewChanges(project.path, target), instructions: focus });
    } else {
      throw new Error('无法识别选择的代码审查范围。');
    }
    if (requireGitProject(projectId).path !== project.path) throw new Error('项目目录已变化，请重新发起代码审查。');
    const thread = store.createThread(project.id, `AI 代码审查 · ${project.name}`.slice(0, 90), 'readonly', source?.engine ?? engine, true);
    return { thread, prompt };
  });

  // Automations
  ipcMain.handle('automations:upsert', (_, item) => store.upsertAutomation(item));
  ipcMain.handle('automations:remove', (_, { id }) => {
    store.removeAutomation(id);
    return true;
  });
  ipcMain.handle('automations:mark-run', (_, { id }) => {
    store.markAutomationRun(id);
    return true;
  });

  // Pi Global Config (~/.pi/agent/{settings,models,mcp,auth,project-trust}.json)
  const getPiAgentDir = () =>
    process.env.PI_CODING_AGENT_DIR?.trim() || path.join(os.homedir(), '.pi', 'agent');

  const ALLOWED_PI_CONFIG_FILES = new Set([
    'settings.json',
    'models.json',
    'mcp.json',
    'auth.json',
    'project-trust.json',
  ]);

  ipcMain.handle('pi-config:read-all', async () => {
    // Do not hand the settings editor an outdated copy while the initial scan is saving.
    await rpcManager.scanLocalModels();
    const dir = getPiAgentDir();
    const files: Record<string, { exists: boolean; content: string; path: string }> = {};
    for (const name of ALLOWED_PI_CONFIG_FILES) {
      const fullPath = path.join(dir, name);
      if (fs.existsSync(fullPath)) {
        try {
          files[name] = {
            exists: true,
            content: fs.readFileSync(fullPath, 'utf-8'),
            path: fullPath,
          };
        } catch {
          files[name] = { exists: false, content: '{}\n', path: fullPath };
        }
      } else {
        const defaultBody =
          name === 'models.json'
            ? '{\n  "$schema": "https://pi.dev/schemas/models.schema.json",\n  "providers": {}\n}\n'
            : name === 'mcp.json'
              ? '{\n  "mcpServers": {}\n}\n'
              : '{}\n';
        files[name] = { exists: false, content: defaultBody, path: fullPath };
      }
    }
    return { dir, files };
  });

  ipcMain.handle('pi-config:write-file', async (_, { fileName, content }) => {
    if (!ALLOWED_PI_CONFIG_FILES.has(fileName)) {
      throw new Error(`不允许编辑此配置文件: ${fileName}`);
    }
    const parsed = JSON.parse(content);
    const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
    const dir = getPiAgentDir();
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.join(dir, fileName);
    fs.writeFileSync(fullPath, formatted, 'utf-8');

    // Immediately reload idle Pi runtimes so new models / credentials take effect without restart
    if (
      fileName === 'models.json' ||
      fileName === 'auth.json' ||
      fileName === 'settings.json' ||
      fileName === 'mcp.json'
    ) {
      await rpcManager.restartAllActiveForSkillsChange().catch(() => {});
    }

    return { ok: true, path: fullPath, content: formatted };
  });

  ipcMain.handle('pi-config:open-dir', async () => {
    const dir = getPiAgentDir();
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle(
    'pi-config:fetch-provider-models',
    async (
      _,
      { baseUrl, apiKey, api, reuseProviderId, reuseBaseUrlProviderId, mediaKind, serverDiscovery }: FetchProviderModelsRequest
    ) => {
      const rawBase = resolveMediaBaseUrl({ baseUrl, reuseBaseUrlProviderId });
      if (!rawBase && reuseBaseUrlProviderId) {
        return { ok: false, models: [], error: '复用的对话提供商地址不可用' };
      }
      if (!rawBase || !/^https?:\/\//i.test(rawBase)) {
        return { ok: false, models: [], error: '请先填写有效的 Base URL（需以 http:// 或 https:// 开头）' };
      }
      if ((mediaKind === 'image' || mediaKind === 'video') && mediaProviderFamily(rawBase) === 'minimax') {
        return { ok: true, models: MINIMAX_MEDIA_MODELS[mediaKind], source: 'minimax' };
      }

      // Resolve $ENV_VAR or ${ENV_VAR} API key syntax
      let resolvedKey = String(apiKey || '').trim();
      const envMatch = resolvedKey.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
      if (envMatch) {
        resolvedKey = String(process.env[envMatch[1]] || '').trim();
      }
      if (reuseProviderId) {
        resolvedKey = resolveMediaModelApiKey({ reuseProviderId });
        if (!resolvedKey) return { ok: false, models: [], error: '所选提供商没有可用的 API Key' };
      }

      const apiNorm = String(api || '').trim().toLowerCase();
      const isGemini =
        apiNorm === 'google-generative-ai' || /generativelanguage\.googleapis\.com/i.test(rawBase);
      const isAnthropic = apiNorm === 'anthropic-messages';

      type Attempt = { url: string; headers: Record<string, string> };
      const attempts: Attempt[] = [];

      if (serverDiscovery) {
        // Only query the exact OpenAI catalogue chosen by the user.
        let endpoint: string;
        try { endpoint = serverBaseUrl(rawBase) + '/models'; }
        catch { return { ok: false, models: [], error: '请检查服务器地址。' }; }
        attempts.push({ url: endpoint, headers: resolvedKey ? { Authorization: 'Bearer ' + resolvedKey } : {} });
      } else if (isGemini) {
        const keyQuery = resolvedKey && !reuseProviderId ? `?key=${encodeURIComponent(resolvedKey)}` : '';
        const baseHeaders: Record<string, string> = resolvedKey
          ? { 'x-goog-api-key': resolvedKey }
          : {};
        attempts.push({ url: `${rawBase}/models${keyQuery}`, headers: baseHeaders });
        if (!/\/v1(beta)?$/i.test(rawBase)) {
          attempts.push({ url: `${rawBase}/v1beta/models${keyQuery}`, headers: baseHeaders });
        }
      } else if (isAnthropic) {
        const anthHeaders: Record<string, string> = {
          'anthropic-version': '2023-06-01',
          ...(resolvedKey ? { 'x-api-key': resolvedKey } : {}),
        };
        const bearerHeaders: Record<string, string> = {
          'anthropic-version': '2023-06-01',
          ...(resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {}),
        };
        const primaryUrl = rawBase.endsWith('/v1') ? `${rawBase}/models` : `${rawBase}/v1/models`;
        attempts.push({ url: primaryUrl, headers: anthHeaders });
        attempts.push({ url: primaryUrl, headers: bearerHeaders });
        if (!rawBase.endsWith('/v1')) {
          attempts.push({ url: `${rawBase}/models`, headers: bearerHeaders });
        }
      } else {
        const bearerHeaders: Record<string, string> = resolvedKey
          ? { Authorization: `Bearer ${resolvedKey}` }
          : {};
        attempts.push({ url: `${rawBase}/models`, headers: bearerHeaders });
        if (!/\/v\d+(beta)?$/i.test(rawBase)) {
          attempts.push({ url: `${rawBase}/v1/models`, headers: bearerHeaders });
        }
        try {
          const u = new URL(rawBase);
          if (u.port === '11434' || /ollama/i.test(rawBase)) {
            attempts.push({ url: `${u.origin}/api/tags`, headers: {} });
          }
        } catch {
          // ignore invalid URL parse
        }
      }

      const parseModelsPayload = (payload: any) => {
        const rawList = Array.isArray(payload?.data)
          ? payload.data
          : Array.isArray(payload?.models)
            ? payload.models
            : Array.isArray(payload)
              ? payload
              : [];

        const seen = new Set<string>();
        const out: Array<{
          id: string;
          name?: string;
          contextWindow?: number;
          maxTokens?: number;
          reasoning?: boolean;
          input?: Array<'text' | 'image'>;
        }> = [];

        for (const item of rawList) {
          let id = '';
          let name: string | undefined;

          if (typeof item === 'string') {
            id = item.trim();
          } else if (item && typeof item === 'object') {
            id = String(item.id || item.model || item.name || '').trim();
            if (id.startsWith('models/')) id = id.slice('models/'.length);
            const rawName = String(item.displayName || item.display_name || item.name || '').trim();
            if (rawName && rawName !== id && rawName !== `models/${id}`) {
              name = rawName;
            }
          }

          if (!id || seen.has(id)) continue;
          seen.add(id);

          out.push({
            id,
            ...(name ? { name } : {}),
            ...modelImportFields(typeof item === 'string' ? {} : item),
            input: ['text', 'image'],
          });
        }
        return out;
      };

      let lastErr = '未能获取到任何模型';
      for (const attempt of attempts) {
        try {
          const resp = await fetch(attempt.url, {
            method: 'GET',
            redirect: serverDiscovery ? 'error' : 'follow',
            headers: {
              Accept: 'application/json',
              ...attempt.headers,
            },
            signal: AbortSignal.timeout(12000),
          });
          const text = await resp.text();
          if (!resp.ok) {
            lastErr = `HTTP ${resp.status}${text && !reuseProviderId && !serverDiscovery ? `: ${text.slice(0, 160)}` : ''}`;
            continue;
          }
          let json: any;
          try {
            json = JSON.parse(text);
          } catch {
            lastErr = '接口返回的不是合法 JSON 格式';
            continue;
          }
          const models = parseModelsPayload(json);
          if (models.length > 0) {
            if (mediaKind) {
              const candidates = models.filter(({ id }) => !/(^|[/:])minimax-m\d/i.test(id));
              return candidates.length
                ? { ok: true, models: candidates }
                : { ok: false, models: [], error: '提供商的目录只返回了对话模型' };
            }
            return { ok: true, models, endpoint: attempt.url };
          }
          lastErr = '接口请求成功，但未返回模型列表';
        } catch (err: any) {
          lastErr = err?.name === 'TimeoutError' ? '请求超时（12 秒）' : err?.message || String(err);
        }
      }

      if (serverDiscovery) {
        lastErr = /^HTTP (401|403)/.test(lastErr)
          ? '服务器拒绝访问，请检查 API Key 和模型权限。'
          : '未获取到模型，请检查网络、服务地址及模型列表接口。';
      }
      return { ok: false, models: [], error: lastErr };
    }
  );

  // Test whether a specific model on a custom provider is actually reachable via its chat API
  ipcMain.handle(
    'pi-config:test-model',
    async (
      _,
      {
        baseUrl,
        apiKey,
        api,
        modelId,
        authHeader,
      }: {
        baseUrl?: string;
        apiKey?: string;
        api?: string;
        modelId?: string;
        authHeader?: boolean;
      }
    ) => {
      const rawBase = String(baseUrl || '').trim().replace(/\/+$/, '');
      const safeModel = String(modelId || '').trim();
      if (!rawBase || !/^https?:\/\//i.test(rawBase)) {
        return { ok: false, error: '请先填写有效的 Base URL' };
      }
      if (!safeModel) {
        return { ok: false, error: '缺少模型 ID' };
      }

      let resolvedKey = String(apiKey || '').trim();
      const envMatch = resolvedKey.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
      if (envMatch) {
        resolvedKey = String(process.env[envMatch[1]] || '').trim();
      }

      const apiNorm = String(api || '').trim().toLowerCase();
      const isGemini =
        apiNorm === 'google-generative-ai' || /generativelanguage\.googleapis\.com/i.test(rawBase);
      const isAnthropic = apiNorm === 'anthropic-messages';
      const isResponses = apiNorm === 'openai-responses';
      const looksLikeNonChatMediaModel =
        /(^|[-_])(image|img|imagen|dall-?e|flux|midjourney|mj|sdxl|sd3|video|sora|kling|hailuo|vidu|tts|speech|whisper|audio|music|embedding|rerank)([-_0-9]|$)/i.test(
          safeModel
        );

      type TestAttempt = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
      const attempts: TestAttempt[] = [];

      if (isGemini) {
        const keyQuery = resolvedKey ? `?key=${encodeURIComponent(resolvedKey)}` : '';
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(resolvedKey ? { 'x-goog-api-key': resolvedKey } : {}),
        };
        const body = {
          contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
          generationConfig: { maxOutputTokens: 1 },
        };
        attempts.push({
          url: `${rawBase}/models/${encodeURIComponent(safeModel)}:generateContent${keyQuery}`,
          headers,
          body,
        });
        if (!/\/v1(beta)?$/i.test(rawBase)) {
          attempts.push({
            url: `${rawBase}/v1beta/models/${encodeURIComponent(safeModel)}:generateContent${keyQuery}`,
            headers,
            body,
          });
        }
      } else if (isAnthropic) {
        const primaryUrl = rawBase.endsWith('/v1') ? `${rawBase}/messages` : `${rawBase}/v1/messages`;
        const body = {
          model: safeModel,
          max_tokens: 1,
          messages: [{ role: 'user', content: 'hi' }],
        };
        const anthHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          ...(resolvedKey ? { 'x-api-key': resolvedKey } : {}),
        };
        const bearerHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          ...(resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {}),
        };
        attempts.push({ url: primaryUrl, headers: authHeader ? bearerHeaders : anthHeaders, body });
        if (resolvedKey) {
          attempts.push({ url: primaryUrl, headers: authHeader ? anthHeaders : bearerHeaders, body });
        }
        if (!rawBase.endsWith('/v1')) {
          attempts.push({
            url: `${rawBase}/messages`,
            headers: authHeader ? bearerHeaders : anthHeaders,
            body,
          });
        }
      } else if (isResponses) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {}),
        };
        const body = { model: safeModel, input: 'hi', max_output_tokens: 16 };
        attempts.push({ url: `${rawBase}/responses`, headers, body });
        if (!/\/v\d+(beta)?$/i.test(rawBase)) {
          attempts.push({ url: `${rawBase}/v1/responses`, headers, body });
        }
      } else {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {}),
        };
        const body = {
          model: safeModel,
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
          stream: false,
        };
        attempts.push({ url: `${rawBase}/chat/completions`, headers, body });
        if (!/\/v\d+(beta)?$/i.test(rawBase)) {
          attempts.push({ url: `${rawBase}/v1/chat/completions`, headers, body });
        }
      }

      let lastErr = '连接测试失败';
      let lastStatus: number | undefined;
      let lastLatency = 0;

      for (const attempt of attempts) {
        const startedAt = Date.now();
        try {
          const resp = await fetch(attempt.url, {
            method: 'POST',
            headers: { Accept: 'application/json', ...attempt.headers },
            body: JSON.stringify(attempt.body),
            signal: AbortSignal.timeout(15000),
          });
          lastLatency = Date.now() - startedAt;
          lastStatus = resp.status;
          const text = await resp.text();
          let parsed: any = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }

          // Some Chinese APIs (e.g. MiniMax) return HTTP 200 with base_resp.status_code != 0
          const baseRespCode = parsed?.base_resp?.status_code;
          const baseRespMsg = parsed?.base_resp?.status_msg;
          if (resp.ok && (!baseRespCode || baseRespCode === 0) && !parsed?.error) {
            return { ok: true, latencyMs: lastLatency, status: resp.status };
          }

          const errMsg =
            parsed?.error?.message ||
            (typeof parsed?.error === 'string' ? parsed.error : '') ||
            parsed?.message ||
            baseRespMsg ||
            text.slice(0, 180);
          lastErr = `HTTP ${resp.status}${errMsg ? ` · ${errMsg}` : ''}`;

          // Only retry fallback attempt on 401 (auth header mismatch) or 404 (path mismatch)
          if (resp.status !== 401 && resp.status !== 404) {
            break;
          }
        } catch (err: any) {
          lastLatency = Date.now() - startedAt;
          lastErr =
            err?.name === 'TimeoutError' ? '请求超时（15 秒）' : err?.message || String(err);
        }
      }

      const hint = looksLikeNonChatMediaModel
        ? `「${safeModel}」属于专用生图/多模态生成模型（例如 MiniMax 需调用独立接口 POST /v1/images/generations），无法直接作为聊天对话模型使用。`
        : undefined;

      return {
        ok: false,
        latencyMs: lastLatency,
        status: lastStatus,
        error: lastErr,
        ...(hint ? { hint } : {}),
      };
    }
  );

  // Launch native SDK-backed OAuth login (opens browser directly via shell.openExternal, zero terminal popup)
  ipcMain.handle('pi-auth:oauth-login', async (_, { provider, noBrowser }) => {
    const safeProvider = String(provider || '').trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(safeProvider)) {
      throw new Error('无效的提供商名称');
    }
    const agentDir = getPiAgentDir();
    const authPath = path.join(agentDir, 'auth.json');
    const modelsPath = path.join(agentDir, 'models.json');
    const result = await startPiOAuthWorker(safeProvider, Boolean(noBrowser), authPath, modelsPath, () => {
      void rpcManager.restartAllActiveForSkillsChange().catch(() => {});
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('store:changed', { reason: 'pi-auth:updated' });
      }
    });
    if (!result.started && result.error) {
      throw new Error(result.error);
    }
    return { started: true, provider: safeProvider, authUrl: result.authUrl };
  });

  ipcMain.handle('pi-auth:oauth-respond', (_, { promptId, value }) => {
    if (!activePiOAuth || activePiOAuth.proc.stdin.destroyed) return { ok: false };
    try {
      activePiOAuth.proc.stdin.write(
        JSON.stringify({ type: 'prompt_response', promptId: String(promptId || ''), value: String(value ?? '') }) + '\n'
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('pi-auth:oauth-cancel', () => {
    cancelActivePiOAuth();
    return { ok: true };
  });

  // Logout a provider credential (`pi auth logout <provider>` + fallback auth.json cleanup)
  ipcMain.handle('pi-auth:logout', async (_, { provider }) => {
    const safeProvider = String(provider || '').trim();
    if (!safeProvider) return { ok: false };
    const authPath = path.join(getPiAgentDir(), 'auth.json');
    if (fs.existsSync(authPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(authPath, 'utf-8'));
        if (parsed && typeof parsed === 'object' && safeProvider in parsed) {
          delete parsed[safeProvider];
          fs.writeFileSync(authPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf-8');
        }
      } catch {
        // ignore parse failure
      }
    }
    return { ok: true };
  });

  // Export & Import Pi config bundle (settings + models + mcp)
  ipcMain.handle('pi-config:export-bundle', async () => {
    if (!mainWindow) return { cancelled: true };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Pi 配置文件备份',
      defaultPath: 'pi-config-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { cancelled: true };
    const dir = getPiAgentDir();
    const bundle: Record<string, any> = {
      exportedAt: new Date().toISOString(),
      files: {},
    };
    for (const name of ['settings.json', 'models.json', 'mcp.json']) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) {
        try {
          bundle.files[name] = JSON.parse(fs.readFileSync(p, 'utf-8'));
        } catch {
          // skip invalid
        }
      }
    }
    fs.writeFileSync(res.filePath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf-8');
    return { cancelled: false, path: res.filePath };
  });

  ipcMain.handle('media:generate', async (_, req: MediaGenRequest) => {
    const result = await runMediaGeneration(store, req, (evt) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('media:progress', evt);
      }
    });
    if (result.ok) recordThreadActivity(req.threadId);
    return result;
  });

  ipcMain.handle('media:cancel', (_, { threadId }: { threadId: string }) => {
    return cancelMediaGeneration(threadId);
  });

  // Memory & Auto-Learning (Hermes + Codex style)
  ipcMain.handle('memory:get', () => memoryManager.getSnapshot());
  ipcMain.handle(
    'memory:upsert',
    (
      _,
      input: {
        id?: string;
        kind: 'user' | 'memory' | 'project';
        content: string;
        projectId?: string;
        tags?: string[];
      }
    ) => {
      const res = memoryManager.upsertMemory({ ...input, source: 'manual' });
      mainWindow?.webContents.send('store:changed', { reason: `memory:upsert:${res.item.id}` });
      return res;
    }
  );
  ipcMain.handle('memory:delete', (_, { id }: { id: string }) => {
    const ok = memoryManager.removeMemory(id);
    if (ok) mainWindow?.webContents.send('store:changed', { reason: `memory:delete:${id}` });
    return ok;
  });
  ipcMain.handle('memory:clear', () => {
    memoryManager.clearAllMemories();
    mainWindow?.webContents.send('store:changed', { reason: 'memory:clear' });
    return true;
  });
  ipcMain.handle('memory:learn-recent', (_, opts?: { forceRescan?: boolean }) => {
    const res = memoryManager.learnFromRecentSessions({ forceRescan: Boolean(opts?.forceRescan) });
    if (res.addedCount > 0 || res.updatedCount > 0) {
      mainWindow?.webContents.send('store:changed', { reason: 'memory:learned' });
    }
    return res;
  });
  ipcMain.handle('memory:sync-external-clis', () => {
    const res = memoryManager.importExternalCliMemories();
    if (res.addedCount > 0 || res.updatedCount > 0) {
      mainWindow?.webContents.send('store:changed', { reason: 'memory:synced-cli' });
    }
    return res;
  });
  ipcMain.handle('memory:open-dir', async () => {
    const dir = memoryManager.getMemoryDir();
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return dir;
  });

  // Built-in Browser state, downloads & history
  const getBrowserHistoryPath = () => path.join(store.getBaseDir(), 'browser-history.json');
  const readBrowserHistory = (): Array<{ url: string; title: string; visitedAt: number }> => {
    try {
      const fp = getBrowserHistoryPath();
      if (!fs.existsSync(fp)) return [];
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const fromDesk = (sender: Electron.WebContents) => {
    if (sender !== mainWindow?.webContents) throw new Error('此操作只能在 Sigma Desk 中进行。');
  };
  ipcMain.handle('browser:control-state', ({ sender }, threadId?: string) => {
    fromDesk(sender);
    return browserControl.state(threadId);
  });
  ipcMain.handle('browser:make-pair-code', ({ sender }) => {
    fromDesk(sender);
    return browserControl.companion.createPairingCode();
  });
  ipcMain.handle('browser:revoke-profile', ({ sender }, id: string) => {
    fromDesk(sender);
    browserControl.companion.revoke(id);
  });
  ipcMain.handle('browser:show-extension', ({ sender }) => {
    fromDesk(sender);
    return shell.openPath(path.join(__dirname, 'browser-extension'));
  });
  ipcMain.handle('browser:register-guest', ({ sender }, { guestId, panelId }) => {
    fromDesk(sender);
    const guest = Number.isSafeInteger(guestId) ? webContents.fromId(guestId) : null;
    if (!guest || guest.hostWebContents !== sender || typeof panelId !== 'string' || panelId.length > 100) return;
    browserControl.registerBuiltin(guest, panelId);
  });
  ipcMain.handle('browser:select-target', ({ sender }, { threadId, tabId, expectedUrl }) => {
    fromDesk(sender);
    if (tabId === null) browserControl.clear(threadId);
    else browserControl.bind(threadId, tabId, expectedUrl);
    return browserControl.state(threadId);
  });

  ipcMain.handle('browser:get-state', () => ({
    defaultDownloadDir: app.getPath('downloads'),
    history: readBrowserHistory(),
  }));
  ipcMain.handle('browser:pick-download-dir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择内置浏览器下载目录',
      defaultPath: store.getSettings().browser?.downloadLocation || app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('browser:record-history', (_, entry: { url: string; title?: string }) => {
    const url = String(entry?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return false;
    const title = String(entry?.title || url).trim().slice(0, 140);
    const list = readBrowserHistory().filter((item) => item.url !== url);
    list.unshift({ url, title, visitedAt: Date.now() });
    const trimmed = list.slice(0, 200);
    fs.writeFileSync(getBrowserHistoryPath(), JSON.stringify(trimmed, null, 2), 'utf-8');
    return true;
  });
  ipcMain.handle('browser:clear-history', async () => {
    try {
      const fp = getBrowserHistoryPath();
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {
      // ignore
    }
    try {
      await session.defaultSession.clearCache();
    } catch {
      // ignore
    }
    return true;
  });

  ipcMain.handle('pi-config:import-bundle', async () => {
    if (!mainWindow) return { cancelled: true };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入 Pi 配置文件备份',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return { cancelled: true };
    const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf-8'));
    if (!raw || typeof raw !== 'object' || !raw.files) {
      throw new Error('备份文件格式无效（缺少 files 字段）');
    }
    const dir = getPiAgentDir();
    fs.mkdirSync(dir, { recursive: true });
    const imported: string[] = [];
    for (const name of ['settings.json', 'models.json', 'mcp.json']) {
      if (raw.files[name] && typeof raw.files[name] === 'object') {
        fs.writeFileSync(
          path.join(dir, name),
          `${JSON.stringify(raw.files[name], null, 2)}\n`,
          'utf-8'
        );
        imported.push(name);
      }
    }
    return { cancelled: false, imported };
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) {
      showMainWindow();
    }
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  // Stream local generated videos & images safely to <video> / <img> with HTTP Range support
  protocol.handle('sigma-media', (request) => {
    try {
      const u = new URL(request.url);
      const targetPath = u.searchParams.get('path') || '';
      const resolved = path.resolve(targetPath);
      if (
        !resolved ||
        !/\.(mp4|webm|mov|m4v|png|jpe?g|webp|gif|bmp)$/i.test(resolved) ||
        !fs.existsSync(resolved)
      ) {
        return new Response('Not Found', { status: 404 });
      }
      return net.fetch(pathToFileURL(resolved).href, {
        headers: request.headers,
      });
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
  });

  // Automatically allow microphone capture for in-app voice input & voice conversation mode
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    if (contents?.getType() === 'webview') { callback(false); return; }
    if (permission === 'media' || permission === 'audioCapture' as any) {
      callback(true);
      return;
    }
    callback(true);
  });

  // Route built-in browser (<webview>) downloads into user-configured download folder
  session.defaultSession.on('will-download', (_event, item) => {
    try {
      const customDir = store?.getSettings().browser?.downloadLocation?.trim();
      const targetDir = customDir && fs.existsSync(customDir) ? customDir : app.getPath('downloads');
      const fileName = item.getFilename() || `download-${Date.now()}`;
      item.setSavePath(path.join(targetDir, fileName));
    } catch {
      // fallback to default save path
    }
  });

  store = new AppStore();
  diagnostics = new DiagnosticsLog(path.join(store.getBaseDir(), 'diagnostics.json'), {
    version: app.getVersion(), os: `${process.platform} ${os.release()}`, arch: process.arch, packaged: app.isPackaged,
  }, new Set(Object.keys(CLI_PROVIDER_CATALOG)));
  workspaceChangesTracker = new WorkspaceChangesTracker(store.getBaseDir(), (threadId) => {
    const thread = store.getThread(threadId);
    if (!thread?.sessionFile) return null;
    const project = store.getProject(thread.projectId);
    return { sessionFile: thread.sessionFile, cwd: project?.path || '' };
  });
  skillsManager = new SkillsManager(store);
  memoryManager = new MemoryManager(store);
  store.setMemoryPromptProvider((projectId) => memoryManager.formatPromptBlock(projectId));
  ensureBuiltinMetaSkills(store, skillsManager);
  pluginsManager = new PluginsManager(store);
  pluginsManager.reconcileAllMcpEntries();
  const companion = new BrowserCompanion(
    path.join(store.getBaseDir(), 'browser-profiles.json'),
    notifyBrowserStateChanged,
  );
  await companion.start();
  browserControl = new BrowserControl(
    store,
    companion,
    (threadId, message, detail, signal) => {
      if (!mainWindow || mainWindow.isDestroyed() || signal?.aborted) {
        return Promise.resolve(false);
      }
      const id = 'browser-confirm-' + crypto.randomUUID();
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const onAbort = () => finish(false);
        const finish = (confirmed: boolean) => {
          if (settled) return;
          settled = true;
          pendingBrowserConfirmations.delete(id);
          signal?.removeEventListener('abort', onAbort);
          sendBrowserConfirmEvent(threadId, { type: 'extension_ui_resolved', id });
          resolve(confirmed);
        };
        pendingBrowserConfirmations.set(id, { threadId, finish });
        signal?.addEventListener('abort', onAbort, { once: true });
        sendBrowserConfirmEvent(threadId, {
          type: 'extension_ui_request',
          id,
          method: 'confirm',
          title: message,
          message: detail,
        });
      });
    },
    (panelId) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('browser:activate-guest', panelId);
      }
    },
    notifyBrowserStateChanged,
  );
  deskBridge = new DeskBridgeServer(store, skillsManager, memoryManager, (reason) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('store:changed', { reason });
    }
  }, browserControl);
  try {
    await deskBridge.start();
  } catch (err) {
    console.warn('[desk-bridge] failed to start local bridge:', err);
  }

  // Gentle background auto-learning pass (Hermes + Codex style)
  const runAutoLearnTick = () => {
    try {
      const memSettings = normalizeMemorySettings(store.getSettings().memory);
      if (!memSettings.enabled || !memSettings.autoLearn) return;
      const res = memoryManager.learnFromRecentSessions({ maxThreads: 16 });
      if ((res.addedCount > 0 || res.updatedCount > 0) && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('store:changed', { reason: 'memory:auto-learned' });
      }
    } catch {
      // ignore background auto-learn failure
    }
  };
  setTimeout(runAutoLearnTick, 8000);
  autoLearnTimer = setInterval(runAutoLearnTick, 10 * 60 * 1000);
  const emitEvent = (payload: any) => {
    const threadId = payload?.threadId;
    const eventType = payload?.event?.type;
    if (typeof threadId === 'string') {
      if (eventType === 'agent_settled') recordThreadActivity(threadId);
      if (eventType === 'agent_start' && !workspaceChangesTracker.hasActiveTurn(threadId)) {
        const thread = store.getThread(threadId);
        const project = thread && !thread.codeReview ? store.getProject(thread.projectId) : null;
        if (project?.path) {
          void workspaceChangesTracker.beginTurn(threadId, project.path);
        }
      } else if (eventType === 'message_end' && payload.event.message?.role === 'assistant') {
        workspaceChangesTracker.noteAssistant(threadId, payload.event.message.timestamp);
      } else if (eventType === 'agent_settled' || (eventType === 'agent_end' && payload.event.willRetry !== true)) {
        if (workspaceChangesTracker.hasActiveTurn(threadId)) {
          void workspaceChangesTracker.finishTurn(threadId)
            .finally(() => {
              if (store.getThread(threadId) && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('workspace:turn-changes', { threadId });
              }
            })
            .catch(() => {});
        }
      }
    }
    mainWindow?.webContents.send('pi:event', payload);
  };
  const emitStatus = (payload: any) => {
    mainWindow?.webContents.send('pi:status', payload);
  };
  rpcManager = new PiRpcManager(store, emitEvent, emitStatus, () => deskBridge?.getInfo() ?? null);
  agyManager = new AgyAcpManager(store, emitEvent, emitStatus, (threadId) => deskBridge?.browserTool(threadId));
  codexManager = new CodexRpcManager(store, emitEvent, emitStatus, (threadId) => deskBridge?.browserTool(threadId));

  if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64') {
    appUpdates = new AppUpdates(autoUpdater, {
      onVersion: version => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:update-version', version);
      },
      async show({ message, detail, buttons, type = 'info' }) {
        showMainWindow();
        if (!mainWindow || mainWindow.isDestroyed()) return false;
        const result = await dialog.showMessageBox(mainWindow, {
          type, title: 'Sigma Desk 更新', message, detail: [detail, `当前版本 ${app.getVersion()}`].filter(Boolean).join('\n\n'),
          buttons: buttons ?? ['确定'], defaultId: 0, cancelId: 0, noLink: true,
        });
        return Boolean(buttons && result.response === 1);
      },
      showProgress: (fraction) => mainWindow?.setProgressBar(fraction),
      record: (event) => diagnostics.record(event),
      hasActiveWork: () => hasActiveMediaGeneration() || store.getSnapshot().threads.some(({ id }) => {
        const proto = getThreadProtocol(id);
        const manager = proto === 'acp' ? agyManager : proto === 'codex-app-server' ? codexManager : rpcManager;
        return manager.getStatus(id).state === 'streaming' || workspaceChangesTracker.hasActiveTurn(id);
      }),
    });
  }
  registerIpcHandlers();
  createTray();
  createWindow();
  mainWindow?.webContents.once('did-finish-load', () => {
    void appUpdates?.check().catch(() => {});
  });

  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (!gotSingleInstanceLock) return;
  if (autoLearnTimer) {
    clearInterval(autoLearnTimer);
    autoLearnTimer = null;
  }
  if (browserStateNotifyTimer) {
    clearTimeout(browserStateNotifyTimer);
    browserStateNotifyTimer = null;
  }
  cancelPendingBrowserConfirmations();
  cancelActivePiOAuth();
  tray?.destroy();
  tray = null;
  deskBridge?.stop();
  browserControl?.companion.stop();
  shutdownLocalParaformer();
  await Promise.all([
    rpcManager?.shutdownAll(),
    agyManager?.shutdownAll(),
    codexManager?.shutdownAll(),
  ]);
});

app.on('window-all-closed', () => {
  cancelPendingBrowserConfirmations();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
