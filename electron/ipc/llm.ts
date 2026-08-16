/**
 * LLM IPC —— LLM 配置 CRUD
 */
import { BrowserWindow, IpcMain } from 'electron';
import { DatabaseManager, LLMConfigInput } from '../db/manager';
import { LLMProvider } from '../../src/llm/provider';
import { probeToolCalling } from '../../src/llm/probe-tools';
import { toUserErrorMessage } from '../../src/errors/user-message';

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

  ipc.handle('llm:probeTools', async (_e, id?: number) => {
    const rec =
      typeof id === 'number'
        ? db.listLLMConfigs().find((c) => c.id === id)
        : db.getActiveLLMConfig();
    if (!rec) {
      return {
        ok: false,
        supportsTools: false,
        message: toUserErrorMessage(new Error('未配置 LLM 模型,请先在设置中添加并激活'), 'llm'),
      };
    }
    const llm = new LLMProvider({
      provider: rec.provider,
      baseURL: rec.baseURL,
      apiKey: rec.apiKey || '',
      model: rec.model,
      temperature: rec.temperature,
      maxTokens: rec.maxTokens,
    });
    return probeToolCalling({
      chat: (messages, tools) => llm.chat(messages, tools, { toolChoice: 'required' }),
    });
  });
}
