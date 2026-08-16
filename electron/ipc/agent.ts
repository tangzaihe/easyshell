/**
 * Agent IPC —— Agent 对话(流式事件推送 + 会话/记忆系统)
 * 事件经 webContents.send('agent:event', ...) 推送到渲染进程
 */
import { BrowserWindow, dialog, IpcMain, OpenDialogOptions, shell } from 'electron';
import { DatabaseManager } from '../db/manager';
import { SSHPool } from '../../src/ssh/manager';
import { AgentEngine } from '../../src/agent/engine';
import { ContextCompressor } from '../context/compressor';
import { registerBuiltinTools } from '../../src/tools/builtin';
import {
  AgentMessage,
  ConfirmAction,
  ConfirmRequest,
  LLMConfig,
  PrivilegeAction,
} from '../../src/types';
import { PRIVILEGE_USER_TIMEOUT_MS } from '../../src/safety/privilege';
import { toUserErrorMessage } from '../../src/errors/user-message';
import { serverRecordToProfile, serverRecordToSSHConfig } from '../util';
import { shouldArchiveOps, summarizeOpsEvent } from '../memory/ops-summarizer';
import { ensureServerProfile, upsertProfileFromSysInfo } from '../memory/profile-collector';
import { runPrivilegedInTerminal } from './privilege-runner';
import { buildToolStepEnvelope, toolContentForLlm } from '../../src/chat/tool-timeline';
import { composeUserInput } from '../../src/transfer/attachments';
import { MAX_ATTACHMENTS } from '../../src/transfer/limits';
import { TransferBroker } from '../transfer/broker';
import { resolveTransferSettings } from './settings';

registerBuiltinTools();

export interface AgentStartParams {
  sessionId?: string;
  serverId: number | null;
  input: string;
  attachmentIds?: string[];
}

export interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'message'
    | 'done'
    | 'error'
    | 'confirm_required'
    | 'privilege_required'
    | 'transfer_progress'
    | 'transfer_done';
  sessionId: string;
  iteration?: number;
  tool?: string;
  args?: Record<string, unknown>;
  result?: { success: boolean; output?: string; error?: string };
  durationMs?: number;
  content?: string;
  error?: string;
  requestId?: string;
  ruleId?: string;
  reason?: string;
  command?: string;
  serverId?: number | null;
  source?: string;
  transferId?: string;
  kind?: 'upload' | 'download';
  name?: string;
  serverName?: string;
  remotePath?: string;
  localPath?: string;
  transferred?: number;
  total?: number;
  status?: 'success' | 'error' | 'cancelled';
}

export function registerAgentIpc(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
  pool: SSHPool,
): void {
  let currentEngine: AgentEngine | null = null;
  const pendingConfirms = new Map<string, (action: ConfirmAction) => void>();
  const pendingPrivileges = new Map<string, (action: PrivilegeAction) => void>();

  const settleConfirm = (requestId: string, action: ConfirmAction) => {
    const resolve = pendingConfirms.get(requestId);
    if (!resolve) return false;
    pendingConfirms.delete(requestId);
    resolve(action);
    return true;
  };

  const settlePrivilege = (requestId: string, action: PrivilegeAction) => {
    const resolve = pendingPrivileges.get(requestId);
    if (!resolve) return false;
    pendingPrivileges.delete(requestId);
    resolve(action);
    return true;
  };

  const denyAllConfirms = () => {
    for (const [id, resolve] of pendingConfirms) {
      resolve('deny');
      pendingConfirms.delete(id);
    }
  };

  const denyAllPrivileges = () => {
    for (const [id, resolve] of pendingPrivileges) {
      resolve('deny');
      pendingPrivileges.delete(id);
    }
  };

  const sendEvent = (event: AgentEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', event);
  };

  const broker = new TransferBroker({
    sendEvent,
    getSettings: () => resolveTransferSettings(db.getTransferStored()),
  });

  const stageMany = (paths: string[]) => {
    const attachments: Array<{ id: string; name: string; size: number }> = [];
    const errors: string[] = [];
    for (const p of paths) {
      if (attachments.length >= MAX_ATTACHMENTS) {
        errors.push(`最多附加 ${MAX_ATTACHMENTS} 个文件`);
        break;
      }
      const staged = broker.stageFile(p);
      if (staged.ok) attachments.push(staged.attachment);
      else errors.push(staged.error);
    }
    return { attachments, errors };
  };

  ipc.handle('agent:pickFiles', async () => {
    const win = getWindow();
    const options: OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      title: '选择要上传的文件',
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return { attachments: [], errors: [] };
    return stageMany(result.filePaths);
  });

  ipc.handle('agent:stagePaths', (_e, paths: string[]) => {
    if (!Array.isArray(paths) || paths.length === 0) return { attachments: [], errors: [] };
    return stageMany(paths.map(String));
  });

  ipc.handle('agent:cancelTransfer', (_e, transferId: string) => ({
    ok: broker.cancel(String(transferId ?? '')),
  }));

  ipc.handle('agent:openPath', async (_e, localPath: string) => {
    const abs = String(localPath ?? '');
    if (!broker.isRevealAllowed(abs)) throw new Error('路径不在允许范围内');
    const err = await shell.openPath(abs);
    if (err) throw new Error(err);
    return { ok: true };
  });

  ipc.handle('agent:revealPath', (_e, localPath: string) => {
    const abs = String(localPath ?? '');
    if (!broker.isRevealAllowed(abs)) throw new Error('路径不在允许范围内');
    shell.showItemInFolder(abs);
    return { ok: true };
  });

  ipc.handle('agent:start', async (_e, params: AgentStartParams) => {
    const server = params.serverId ? db.getServerById(params.serverId) : undefined;

    // 1. 会话管理(无 sessionId 则创建新会话)
    let sessionId = params.sessionId;
    if (!sessionId) {
      const session = db.createSession(server?.id ?? null, params.input.slice(0, 40) || '新对话');
      sessionId = session.id;
    }

    // 2. LLM 配置
    const llmConfig = resolveActiveLLMConfig(db);

    // 3. 工具上下文
    const sshManager = server ? pool.acquire(serverRecordToSSHConfig(server)) : undefined;

    // 3.5 画像:缺失或过期时后台采集(不阻塞首轮对话)
    if (server && sshManager) {
      void ensureServerProfile(db, server.id, sshManager);
    }

    // 4. 历史压缩 + 服务器记忆
    const rawHistory = db.listMessages(sessionId).map(toAgentMessage);
    const compressor = new ContextCompressor();
    const compressed = compressor.compress(rawHistory);
    const knowledge = server ? db.getKnowledgeSummary(server.id) : undefined;

    const attachments = broker.resolveIds(params.attachmentIds ?? []);
    if ((params.attachmentIds?.length ?? 0) > 0 && attachments.length !== params.attachmentIds!.length) {
      throw new Error('部分附件已失效，请重新选择文件');
    }
    const userText = composeUserInput(params.input, attachments);
    broker.setContext(sessionId, server?.name ?? 'server');

    // 5. 引擎
    const engine = new AgentEngine(
      llmConfig,
      {
        maxIterations: 10,
        tools: undefined,
        onThinking: (iteration) =>
          sendEvent({ type: 'thinking', sessionId: sessionId!, iteration }),
        onToolCall: (tool, args, info) => {
          sendEvent({ type: 'tool_call', sessionId: sessionId!, tool, args });
          if (info && info.batch[0]?.id === info.toolCallId) {
            db.insertMessage({
              sessionId: sessionId!,
              role: 'assistant',
              content: null,
              toolCalls: JSON.stringify(info.batch),
            });
          }
        },
        onToolResult: (tool, result, args, durationMs, info) => {
          sendEvent({
            type: 'tool_result',
            sessionId: sessionId!,
            tool,
            args,
            result: { success: result.success, output: result.output, error: result.error },
            durationMs,
          });
          db.insertMessage({
            sessionId: sessionId!,
            role: 'tool',
            toolCallId: info?.toolCallId,
            content: buildToolStepEnvelope({ tool, args, result, durationMs }),
          });
          db.insertToolCallLog({
            sessionId,
            serverId: server?.id,
            toolName: tool,
            arguments: JSON.stringify(args),
            resultOutput: result.output,
            success: result.success,
            durationMs,
          });

          if (server) {
            if (tool === 'sys_info') {
              upsertProfileFromSysInfo(db, server.id, args, result);
            }
            if (shouldArchiveOps(tool)) {
              db.addOpsLog(
                server.id,
                summarizeOpsEvent({ tool, args, result, sessionId }),
                'agent',
              );
              db.cleanOldOpsLogs(server.id, 30);
            }
          }
        },
        onAssistantMessage: (content) => {
          sendEvent({ type: 'message', sessionId: sessionId!, content });
          db.insertMessage({ sessionId: sessionId!, role: 'assistant', content });
        },
        onConfirmRequired: (req: ConfirmRequest) => {
          sendEvent({
            type: 'confirm_required',
            sessionId: sessionId!,
            requestId: req.id,
            tool: req.tool,
            args: req.args,
            ruleId: req.ruleId,
            reason: req.reason,
          });
          return new Promise<ConfirmAction>((resolve) => {
            pendingConfirms.set(req.id, resolve);
          });
        },
        onPrivilegeHandoff: async (req) => {
          sendEvent({
            type: 'privilege_required',
            sessionId: sessionId!,
            requestId: req.id,
            tool: req.tool,
            args: { command: req.command },
            command: req.command,
            reason: req.reason,
            ruleId: req.source,
            source: req.source,
            serverId: server?.id ?? null,
          });
          const action = await new Promise<PrivilegeAction>((resolve) => {
            const timer = setTimeout(() => {
              if (!pendingPrivileges.has(req.id)) return;
              pendingPrivileges.delete(req.id);
              resolve('timeout');
            }, PRIVILEGE_USER_TIMEOUT_MS);
            pendingPrivileges.set(req.id, (next) => {
              clearTimeout(timer);
              resolve(next);
            });
          });
          if (action !== 'run_in_terminal') {
            return { action, success: false };
          }
          if (server?.id == null) {
            return {
              action: 'run_in_terminal',
              success: false,
              error: '当前对话未绑定服务器，无法写入中间终端',
            };
          }
          return runPrivilegedInTerminal({
            serverId: server.id,
            command: req.command,
            requestId: req.id,
          });
        },
      },
      { server: server ? serverRecordToProfile(server) : undefined, sshManager, transfers: server
        ? broker.buildRuntime(server.name)
        : undefined },
    );

    currentEngine = engine;
    db.insertMessage({ sessionId, role: 'user', content: userText });

    // 6. 异步执行,事件流式推送
    engine
      .run(userText, compressed.messages, joinKnowledge(compressed.summary, knowledge))
      .then(() => sendEvent({ type: 'done', sessionId }))
      .catch((err) =>
        sendEvent({
          type: 'error',
          sessionId,
          error: toUserErrorMessage(err, 'llm'),
        }),
      )
      .finally(() => {
        denyAllConfirms();
        denyAllPrivileges();
        if (currentEngine === engine) currentEngine = null;
      });

    return { sessionId };
  });

  ipc.handle('agent:abort', () => {
    currentEngine?.abort();
    denyAllConfirms();
    denyAllPrivileges();
    broker.cancelAll();
    return { ok: true };
  });

  ipc.handle(
    'agent:confirm',
    (
      _e,
      payload: {
        requestId: string;
        action: 'approve' | 'deny' | 'run_in_terminal' | 'skip';
      },
    ) => {
      const { requestId, action } = payload;
      if (action === 'approve') {
        return { ok: settleConfirm(requestId, 'approve') };
      }
      if (action === 'run_in_terminal') {
        return { ok: settlePrivilege(requestId, 'run_in_terminal') };
      }
      if (action === 'skip') {
        return { ok: settlePrivilege(requestId, 'skip') };
      }
      if (settleConfirm(requestId, 'deny')) return { ok: true };
      if (settlePrivilege(requestId, 'deny')) return { ok: true };
      return { ok: false };
    },
  );

  ipc.handle('agent:history', (_e, sessionId: string) => db.listMessages(sessionId));

  ipc.handle('agent:sessions', () => db.listSessions());

  ipc.handle('agent:deleteSession', (_e, sessionId: string) => {
    db.deleteSession(sessionId);
    return { ok: true };
  });
}

function resolveActiveLLMConfig(db: DatabaseManager): LLMConfig {
  const active = db.getActiveLLMConfig();
  if (!active) {
    throw new Error(toUserErrorMessage(new Error('未配置 LLM 模型,请先在设置中添加并激活'), 'llm'));
  }
  return {
    provider: active.provider,
    baseURL: active.baseURL,
    apiKey: active.apiKey || '',
    model: active.model,
    temperature: active.temperature,
    maxTokens: active.maxTokens,
  };
}

function toAgentMessage(m: {
  role: string;
  content?: string | null;
  toolCallId?: string;
  toolCalls?: string | null;
}): AgentMessage {
  const msg: AgentMessage = {
    role: m.role as AgentMessage['role'],
    content: m.role === 'tool' ? toolContentForLlm(m.content) : (m.content ?? null),
  };
  if (m.role === 'tool') msg.toolCallId = m.toolCallId;
  if (m.toolCallId) msg.toolCallId = m.toolCallId;
  if (m.toolCalls) {
    try {
      msg.toolCalls = JSON.parse(m.toolCalls);
    } catch {
      /* ignore */
    }
  }
  return msg;
}

function joinKnowledge(summary: string, knowledge?: string): string {
  const parts: string[] = [];
  if (knowledge) parts.push(knowledge);
  if (summary) parts.push(summary);
  return parts.join('\n\n');
}
