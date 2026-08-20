/**
 * 关于 / 使用说明 / Windows 更新
 */
import { app, BrowserWindow, IpcMain, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { describeUpdateError } from '../../src/errors/update-message';
import { getAppLogDir, logError } from '../log/app-log';

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdateStatus {
  state: UpdateState;
  message: string;
  version?: string;
  percent?: number;
}

function userGuidePath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'user-guide.md');
  return path.join(app.getAppPath(), 'docs', 'user-guide.md');
}

interface AutoUpdaterHandle {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  checkForUpdates: () => Promise<{ updateInfo?: { version?: string } } | null | undefined>;
  quitAndInstall: () => void;
}

export function registerAppIpc(ipc: IpcMain, getWindow: () => BrowserWindow | null): void {
  const send = (status: UpdateStatus) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('app:update', status);
  };

  let updater: AutoUpdaterHandle | null = null;
  let updaterFailed: unknown = null;

  const loadUpdater = async (): Promise<AutoUpdaterHandle> => {
    if (updater) return updater;
    if (updaterFailed) throw updaterFailed;
    try {
      const mod = await import('electron-updater');
      const au = mod.autoUpdater;
      au.autoDownload = true;
      au.autoInstallOnAppQuit = true;
      au.allowPrerelease = /-(SNAPSHOT|alpha|beta|rc)/i.test(app.getVersion());
      au.on('checking-for-update', () => {
        send({ state: 'checking', message: '正在检查更新…' });
      });
      au.on('update-available', (info) => {
        send({
          state: 'available',
          message: `发现新版本 ${info.version}，正在下载…`,
          version: info.version,
        });
      });
      au.on('update-not-available', () => {
        send({
          state: 'not-available',
          message: `当前已是最新版本（${app.getVersion()}）。`,
          version: app.getVersion(),
        });
      });
      au.on('download-progress', (p) => {
        send({
          state: 'downloading',
          message: '正在下载更新…',
          percent: p.percent,
        });
      });
      au.on('update-downloaded', (info) => {
        send({
          state: 'downloaded',
          message: `新版本 ${info.version} 已下载，重启后安装。`,
          version: info.version,
        });
      });
      au.on('error', (err) => {
        logError('updater', err);
        send({ state: 'error', message: describeUpdateError(err) });
      });
      const wired = au as unknown as AutoUpdaterHandle;
      updater = wired;
      return wired;
    } catch (err) {
      updaterFailed = err;
      throw err;
    }
  };

  const checkForUpdates = async (): Promise<UpdateStatus> => {
    if (!app.isPackaged) {
      const status: UpdateStatus = {
        state: 'error',
        message: '开发模式不检查更新。打包并配置 publish 后可用。',
      };
      send(status);
      return status;
    }
    try {
      const au = await loadUpdater();
      send({ state: 'checking', message: '正在检查更新…' });
      const result = await au.checkForUpdates();
      const version = result?.updateInfo?.version;
      if (!result || !version || version === app.getVersion()) {
        const status: UpdateStatus = {
          state: 'not-available',
          message: `当前已是最新版本（${app.getVersion()}）。`,
          version: app.getVersion(),
        };
        send(status);
        return status;
      }
      const status: UpdateStatus = {
        state: 'available',
        message: `发现新版本 ${version}，正在下载…`,
        version,
      };
      send(status);
      return status;
    } catch (err) {
      logError('updater', err);
      const status: UpdateStatus = { state: 'error', message: describeUpdateError(err) };
      send(status);
      return status;
    }
  };

  ipc.handle('app:getVersion', () => app.getVersion());

  ipc.handle('app:openUserGuide', async () => {
    const file = userGuidePath();
    if (!fs.existsSync(file)) {
      throw new Error('找不到使用说明文件。');
    }
    const err = await shell.openPath(file);
    if (err) throw new Error(err);
    return { ok: true };
  });

  ipc.handle('app:openLogs', async () => {
    const dir = getAppLogDir();
    if (!dir) throw new Error('日志目录尚未初始化');
    const err = await shell.openPath(dir);
    if (err) throw new Error(err);
    return { ok: true };
  });

  ipc.handle('app:checkUpdate', () => checkForUpdates());

  ipc.handle('app:quitAndInstall', async () => {
    try {
      const au = await loadUpdater();
      au.quitAndInstall();
      return { ok: true };
    } catch (err) {
      throw new Error(describeUpdateError(err));
    }
  });

  if (app.isPackaged) {
    setTimeout(() => {
      void checkForUpdates();
    }, 10_000);
  }
}
