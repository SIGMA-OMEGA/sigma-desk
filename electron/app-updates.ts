import type { AppUpdater } from 'electron-updater';
import { diagnosticReason, type DiagnosticEvent } from './diagnostics';

type UpdateClient = Pick<AppUpdater, 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall' | 'autoDownload' | 'autoInstallOnAppQuit' | 'autoRunAppAfterInstall' | 'allowPrerelease' | 'allowDowngrade' | 'disableWebInstaller' | 'on'>;

interface UpdateUI {
  onVersion?: (version: string | null) => void;
  show: (options: {
    message: string;
    detail?: string;
    buttons?: [cancel: string, proceed: string];
    type?: 'info' | 'question' | 'warning';
  }) => Promise<boolean>;
  showProgress: (fraction: number) => void;
  hasActiveWork: () => boolean;
  record?: (event: DiagnosticEvent) => void;
}

export class AppUpdates {
  availableVersion: string | null = null;
  private pending: Promise<void> | null = null;
  private downloadedVersion: string | null = null;
  private downloading = false;
  private installing = false;

  constructor(private readonly updater: UpdateClient, private readonly ui: UpdateUI) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.autoRunAppAfterInstall = true;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.on('download-progress', ({ percent }) => {
      if (this.downloading && Number.isFinite(percent)) ui.showProgress(Math.max(0, Math.min(1, percent / 100)));
    });
    updater.on('error', (error: Error) => {
      if (!this.installing) return;
      this.installing = false;
      ui.record?.({ action: 'update-install', result: 'failed', reason: diagnosticReason(error) });
      console.warn('[updates] Installer could not be started:', error.name);
      void this.ui.show({ type: 'warning', message: '无法启动更新安装程序', detail: '请从 GitHub Releases 下载新版安装包。' });
    });
  }

  check(manual = false): Promise<void> {
    if (this.installing) return Promise.resolve();
    this.pending ??= this.checkAndPrompt(manual).finally(() => { this.pending = null; });
    return this.pending;
  }

  private async checkAndPrompt(manual: boolean): Promise<void> {
    let downloadRequested = false;
    let phase: DiagnosticEvent['action'] = 'update-check';
    let phaseStarted = Date.now();
    try {
      if (!this.downloadedVersion) {
        const result = await this.updater.checkForUpdates();
        if (!result?.isUpdateAvailable) {
          if (result) {
            this.availableVersion = null;
            this.ui.onVersion?.(null);
          }
          this.ui.record?.({ action: 'update-check', result: 'ok', elapsedMs: Date.now() - phaseStarted });
          if (manual) await this.ui.show({ message: '当前已是最新版本' });
          return;
        }

        const { version, files } = result.updateInfo;
        const installer = `Sigma-Desk-${version}-windows-x64-setup.exe`;
        if (!/^\d+\.\d+\.\d+$/.test(version) || files.length !== 1 || files[0].url !== installer || !/^[A-Za-z0-9+/]{86}==$/.test(files[0].sha512)) {
          throw new Error('Unexpected update manifest');
        }
        this.ui.record?.({ action: 'update-check', result: 'ok', elapsedMs: Date.now() - phaseStarted });
        this.availableVersion = version;
        this.ui.onVersion?.(version);
        downloadRequested = await this.ui.show({
          type: 'question',
          message: `Sigma Desk ${version} 可以更新了`,
          detail: '下载期间可以继续使用软件。',
          buttons: ['稍后再说', '下载更新'],
        });
        if (!downloadRequested) return;

        this.downloading = true;
        phase = 'update-download';
        phaseStarted = Date.now();
        this.ui.showProgress(0);
        try {
          await this.updater.downloadUpdate();
          this.downloadedVersion = version;
          this.ui.record?.({ action: 'update-download', result: 'ok', elapsedMs: Date.now() - phaseStarted });
        } finally {
          this.downloading = false;
          this.ui.showProgress(-1);
        }
      }

      const restart = await this.ui.show({
        type: 'question',
        message: `Sigma Desk ${this.downloadedVersion} 已下载`,
        detail: '可从「帮助 → 检查更新」重新打开此提示。',
        buttons: ['稍后安装', '重启并安装'],
      });
      if (!restart) return;
      if (this.ui.hasActiveWork()) {
        await this.ui.show({ type: 'info', message: '还有任务正在运行', detail: '任务结束后，请从「帮助 → 检查更新」重新安装。' });
        return;
      }
      this.installing = true;
      phase = 'update-install';
      phaseStarted = Date.now();
      this.ui.record?.({ action: 'update-install', result: 'started' });
      this.updater.quitAndInstall(false, true);
    } catch (error) {
      this.installing = false;
      this.ui.record?.({ action: phase, result: 'failed', reason: diagnosticReason(error), elapsedMs: Date.now() - phaseStarted });
      console.warn('[updates] Update request failed:', error instanceof Error ? error.name : 'Unknown error');
      if (manual || downloadRequested) {
        await this.ui.show({
          type: 'warning',
          message: downloadRequested ? '更新下载失败' : '暂时无法检查更新',
          detail: '请稍后重试，或到 GitHub Releases 下载新版安装包。',
        });
      }
    }
  }
}
