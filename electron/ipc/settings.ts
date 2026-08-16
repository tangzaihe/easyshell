/**
 * 系统设置 IPC —— 外观 + 命令安全策略
 */
import { BrowserWindow, IpcMain, nativeTheme } from 'electron';
import { DatabaseManager } from '../db/manager';
import {
  applySafetyPolicyState,
  getSafetyPolicySnapshot,
  validateSafetyPolicyState,
  SafetyPolicyState,
} from '../../src/safety';
import { AppearanceSettings, ThemePreference } from '../../src/types';

function applyNativeTheme(theme: ThemePreference): void {
  nativeTheme.themeSource = theme;
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#f3f3f3';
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

  ipc.handle('settings:get', () => db.getAppearance());

  ipc.handle('settings:set', (_e, patch: Partial<AppearanceSettings>) => {
    const next = db.setAppearance(patch);
    applyNativeTheme(next.theme);
    broadcastNativeTheme();
    return next;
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
