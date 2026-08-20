/**
 * EasyShell 主进程入口
 * 1. 初始化数据库(easyshell.db；开发态在 easyshell-dev，安装包在默认 userData)
 * 2. 创建窗口(1400x900,最小 800x500,暗色背景)
 * 3. 注册 IPC 处理器(server / llm / terminal / agent)
 * 4. 开发/生产模式切换
 * 5. 退出清理(关闭 SSH 连接与数据库)
 */
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import * as path from 'path';
import { DatabaseManager } from './db/manager';
import { SSHPool } from '../src/ssh/manager';
import { registerServerIpc } from './ipc/server';
import { registerTerminalIpc } from './ipc/terminal';
import { registerAgentIpc } from './ipc/agent';
import { registerLlmIpc } from './ipc/llm';
import { registerSettingsIpc } from './ipc/settings';
import { registerAppIpc } from './ipc/app';
import { initAppLog, logError } from './log/app-log';

/** 必须在 ready 之前：开发 / E2E 与安装包分开 AppData，避免共用 easyshell.db */
if (!app.isPackaged) {
  const folder = process.env.NODE_ENV === 'test' ? 'easyshell-e2e' : 'easyshell-dev';
  app.setPath('userData', path.join(app.getPath('appData'), folder));
}

let mainWindow: BrowserWindow | null = null;
let db: DatabaseManager | null = null;
const sshPool = new SSHPool();

process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
});
process.on('unhandledRejection', (reason) => {
  logError('unhandledRejection', reason);
});

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#1e1e1e',
    title: 'EasyShell',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // 外链用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
    // E2E / NODE_ENV=test 时不自动打开 DevTools，避免多窗口干扰 Playwright
    if (process.env.NODE_ENV !== 'test') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../renderer/dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  const getWindow = () => mainWindow;
  if (!db) return;
  registerServerIpc(ipcMain, getWindow, db, sshPool);
  registerTerminalIpc(ipcMain, getWindow, db, sshPool);
  registerAgentIpc(ipcMain, getWindow, db, sshPool);
  registerLlmIpc(ipcMain, getWindow, db);
  registerSettingsIpc(ipcMain, getWindow, db);
  registerAppIpc(ipcMain, getWindow);
}

app.whenReady().then(() => {
  initAppLog(path.join(app.getPath('userData'), 'logs'));
  const dbPath = path.join(app.getPath('userData'), 'easyshell.db');
  db = new DatabaseManager(dbPath);
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('terminal:killAll');
  }
  sshPool.closeAll();
  db?.close();
  db = null;
});
