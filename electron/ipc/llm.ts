/**
 * LLM IPC —— LLM 配置 CRUD
 */
import { BrowserWindow, IpcMain } from 'electron';
import { DatabaseManager, LLMConfigInput } from '../db/manager';

export function registerLlmIpc(
  ipc: IpcMain,
  _getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
): void {
  ipc.handle('llm:list', () => db.listLLMConfigs());

  ipc.handle('llm:create', (_e, data: LLMConfigInput) => db.insertLLMConfig(data));

  ipc.handle('llm:update', (_e, id: number, data: Partial<LLMConfigInput>) => {
    db.updateLLMConfig(id, data);
    return db.listLLMConfigs().find((c) => c.id === id);
  });

  ipc.handle('llm:delete', (_e, id: number) => {
    db.deleteLLMConfig(id);
    return { ok: true };
  });

  ipc.handle('llm:activate', (_e, id: number) => {
    db.activateLLMConfig(id);
    return db.getActiveLLMConfig();
  });

  ipc.handle('llm:active', () => db.getActiveLLMConfig());
}
