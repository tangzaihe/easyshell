/**
 * 系统设置 IPC —— 外观 + 文件传输 + 命令安全策略
 */
import { app, BrowserWindow, dialog, IpcMain, nativeTheme, OpenDialogOptions } from 'electron';
import * as path from 'path';
import { DatabaseManager } from '../db/manager';
import {
  applySafetyPolicyState,
  getSafetyPolicySnapshot,
  validateSafetyPolicyState,
  SafetyPolicyState,
} from '../../src/safety';
import {
  AppSettings,
  AppearanceSettings,
  DEFAULT_TRANSFER_FOLDER,
  EditorSettings,
  ThemePreference,
  TransferSettings,
  TransferSettingsStored,
  AgentSettings,
} from '../../src/types';
import { parseAllowedExtensions } from '../../src/transfer/extensions';
import { clampMaxIterations } from '../../src/agent/constants';

function applyNativeTheme(theme: ThemePreference): void {
  nativeTheme.themeSource = theme;
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#f3f3f3';
}

export function defaultDownloadRoot(): string {
  return path.join(app.getPath('downloads'), DEFAULT_TRANSFER_FOLDER);
}

export function resolveTransferSettings(stored: TransferSettingsStored): TransferSettings {
  const custom = stored.downloadRoot.trim();
  return {
    downloadRoot: custom || defaultDownloadRoot(),
    downloadRootIsDefault: !custom,
    maxFileSizeMB: stored.maxFileSizeMB,
    allowedExtensions: stored.allowedExtensions.map((x) =>
      String(x).replace(/^\.+/, '').toLowerCase(),
    ).filter(Boolean),
  };
}

function readAppSettings(db: DatabaseManager): AppSettings {
  return {
    appearance: db.getAppearance(),
    transfer: resolveTransferSettings(db.getTransferStored()),
    editor: db.getEditor(),
    agent: db.getAgent(),
  };
}

export function loadPersistedRuntimeState(db: DatabaseManager): void {
  const appearance = db.getAppearance();
  applyNativeTheme(appearance.theme);
  applySafetyPolicyState(db.getSafetyPolicy());
}

export function registerSettingsIpc(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
): void {
  loadPersistedRuntimeState(db);

  const broadcastNativeTheme = () => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(windowBackground());
      win.webContents.send('settings:nativeThemeChanged', nativeTheme.shouldUseDarkColors);
    }
  };

  nativeTheme.on('updated', broadcastNativeTheme);

  ipc.handle('settings:get', () => readAppSettings(db));

  ipc.handle(
    'settings:set',
    (
      _e,
      patch: {
        appearance?: Partial<AppearanceSettings>;
        transfer?: Partial<{
          downloadRoot: string;
          maxFileSizeMB: number;
          allowedExtensions: string[];
        }>;
        editor?: Partial<EditorSettings>;
        agent?: Partial<AgentSettings>;
      },
    ) => {
      if (patch.appearance) {
        const next = db.setAppearance(patch.appearance);
        applyNativeTheme(next.theme);
        broadcastNativeTheme();
      }
      if (patch.transfer) {
        const nextPatch: Partial<TransferSettingsStored> = {};
        if (patch.transfer.downloadRoot !== undefined) {
          nextPatch.downloadRoot = patch.transfer.downloadRoot.trim();
        }
        if (patch.transfer.maxFileSizeMB != null) {
          nextPatch.maxFileSizeMB = patch.transfer.maxFileSizeMB;
        }
        if (patch.transfer.allowedExtensions) {
          nextPatch.allowedExtensions = parseAllowedExtensions(patch.transfer.allowedExtensions);
        }
        db.setTransferStored(nextPatch);
      }
      if (patch.editor) {
        db.setEditor(patch.editor);
      }
      if (patch.agent) {
        const agentPatch: Partial<AgentSettings> = {};
        if (patch.agent.maxIterations != null) {
          agentPatch.maxIterations = clampMaxIterations(patch.agent.maxIterations);
        }
        db.setAgent(agentPatch);
      }
      return readAppSettings(db);
    },
  );

  ipc.handle('settings:pickDirectory', async () => {
    const win = getWindow();
    const options: OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      title: '选择下载目录',
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return { canceled: true as const };
    return { canceled: false as const, path: result.filePaths[0] };
  });

  ipc.handle('settings:nativeTheme', () => ({
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
  }));

  ipc.handle('safety:get', () => getSafetyPolicySnapshot(db.getSafetyPolicy()));

  ipc.handle('safety:save', (_e, payload: SafetyPolicyState) => {
    const normalized: SafetyPolicyState = {
      userRules: payload.userRules ?? [],
      disabledConfirmIds: payload.disabledConfirmIds ?? [],
    };
    const err = validateSafetyPolicyState(normalized);
    if (err) throw new Error(err);
    const saved = db.saveSafetyPolicy(normalized);
    applySafetyPolicyState(saved);
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('safety:changed', getSafetyPolicySnapshot(saved));
    }
    return getSafetyPolicySnapshot(saved);
  });
}
