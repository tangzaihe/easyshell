/**
 * Agent IPC —— Agent 对话(流式事件推送 + 会话/记忆系统)
 * 事件经 webContents.send('agent:event', ...) 推送到渲染进程
 */
import { BrowserWindow, dialog, IpcMain, OpenDialogOptions, shell } from 'electron';
import { DatabaseManager } from '../db/manager';
import { SSHPool } from '../../src/ssh/manager';
import { AgentEngine, AGENT_ABORT_MESSAGE, isAgentAbortError } from '../../src/agent/engine';
import { DEFAULT_MAX_ITERATIONS } from '../../src/agent/constants';
import { AgentRunCoordinator } from '../../src/agent/run-coordinator';
import { logError } from '../log/app-log';
import { ContextCompressor } from '../context/compressor';
import { registerBuiltinTools } from '../../src/tools/builtin';
import {
  AgentMessage,
  ConfirmRequest,
  LLMConfig,
} from '../../src/types';
import { PRIVILEGE_USER_TIMEOUT_MS } from '../../src/safety/privilege';
import { toUserErrorMessage } from '../../src/errors/user-message';
import { serverRecordToProfile, serverRecordToSSHConfig } from '../util';
import { shouldArchiveOps, summarizeOpsEvent } from '../memory/ops-summarizer';
import { ensureServerProfile, upsertProfileFromSysInfo } from '../memory/profile-collector';
import { abortPrivilegeRun, runPrivilegedInTerminal } from './privilege-runner';
import {
  buildToolStepEnvelope,
  serializeAssistantToolCalls,
  parseStoredAssistantToolPayload,
  toolContentForLlm,
} from '../../src/chat/tool-timeline';
import { extractToolPurpose } from '../../src/chat/tool-purpose';
import {
  ABORTED_TOOL_CONTENT,
  findMissingToolResults,
  repairToolCallHistory,
} from '../../src/chat/repair-history';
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
    | 'aborted'
    | 'confirm_required'
    | 'privilege_required'
    | 'transfer_progress'
    | 'transfer_done';
  sessionId: string;
  /** 本轮对话 id；渲染进程用它丢弃上一轮迟到的 done/aborted，避免把新消息刷掉 */
  runId?: number;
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
  const coordinator = new AgentRunCoordinator();

  const sendEvent = (event: AgentEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', event);
  };

  const isLive = (runId: number) => coordinator.isLive(runId);

  const sealIncompleteToolCalls = (sessionId: string) => {
    const history = db.listMessages(sessionId).map(toAgentMessage);
    const missing = findMissingToolResults(history);
    for (const m of missing) {
      db.insertMessage({
        sessionId,
        role: 'tool',
        toolCallId: m.toolCallId,
        content: buildToolStepEnvelope({
          tool: m.toolName,
          args: {},
          result: { success: false, error: ABORTED_TOOL_CONTENT },
        }),
      });
    }
  };

  const broker = new TransferBroker({
    sendEvent,
    getSettings: () => resolveTransferSettings(db.getTransferStored()),
  });
  coordinator.onAbort(() => {
    abortPrivilegeRun();
    broker.cancelAll();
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
    if (coordinator.runPromise) {
      coordinator.abortCurrent();
      await coordinator.runPromise.catch(() => undefined);
    }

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

    // 4. 历史压缩 + 服务器记忆（先补齐断裂的 tool_calls，避免把残命令再发给模型）
    sealIncompleteToolCalls(sessionId);
    const rawHistory = repairToolCallHistory(db.listMessages(sessionId).map(toAgentMessage));
    const compressor = new ContextCompressor();
    const compressed = compressor.compress(rawHistory);
    const knowledge = server ? db.getKnowledgeSummary(server.id) : undefined;

    const attachments = broker.resolveIds(params.attachmentIds ?? []);
    if ((params.attachmentIds?.length ?? 0) > 0 && attachments.length !== params.attachmentIds!.length) {
      throw new Error('部分附件已失效，请重新选择文件');
    }
    const userText = composeUserInput(params.input, attachments);
    broker.setContext(sessionId, server?.name ?? 'server');

    const { runId } = await coordinator.beginRun(sessionId);

    // 5. 引擎
    const maxIterations = db.getAgent().maxIterations || DEFAULT_MAX_ITERATIONS;
    const engine = new AgentEngine(
      llmConfig,
      {
        maxIterations,
        tools: undefined,
        onThinking: (iteration) => {
          if (!isLive(runId)) return;
          sendEvent({ type: 'thinking', sessionId: sessionId!, runId, iteration });
        },
        onToolCall: (tool, args, info) => {
          if (info && info.batch[0]?.id === info.toolCallId) {
            db.insertMessage({
              sessionId: sessionId!,
              role: 'assistant',
              content: null,
              toolCalls: serializeAssistantToolCalls(info.batch, info.reasoningContent),
            });
          }
          if (!isLive(runId)) return;
          sendEvent({ type: 'tool_call', sessionId: sessionId!, runId, tool, args });
        },
        onToolResult: (tool, result, args, durationMs, info) => {
          const purpose = extractToolPurpose(args);
          db.persistToolStep({
            sessionId: sessionId!,
            serverId: server?.id,
            toolName: tool,
            argsJson: JSON.stringify(args),
            purpose: purpose || null,
            envelope: buildToolStepEnvelope({ tool, args, result, durationMs, purpose }),
            toolCallId: info?.toolCallId,
            resultOutput: result.output,
            success: result.success,
            durationMs,
            opsLogContent:
              server && shouldArchiveOps(tool)
                ? summarizeOpsEvent({ tool, args, result, sessionId })
                : null,
          });

          if (server && tool === 'sys_info') {
            upsertProfileFromSysInfo(db, server.id, args, result);
          }
          if (server && shouldArchiveOps(tool)) {
            setImmediate(() => {
              try {
                db.cleanOldOpsLogs(server.id, 30);
              } catch {
                /* 清理失败不影响本轮 */
              }
            });
          }
          if (!isLive(runId)) return;
          sendEvent({
            type: 'tool_result',
            sessionId: sessionId!,
            runId,
            tool,
            args,
            result: { success: result.success, output: result.output, error: result.error },
            durationMs,
          });
        },
        onAssistantMessage: (content) => {
          db.insertMessage({ sessionId: sessionId!, role: 'assistant', content });
          if (!isLive(runId)) return;
          sendEvent({ type: 'message', sessionId: sessionId!, runId, content });
        },
        onConfirmRequired: (req: ConfirmRequest) => {
          if (!isLive(runId)) return Promise.resolve('deny' as const);
          sendEvent({
            type: 'confirm_required',
            sessionId: sessionId!,
            runId,
            requestId: req.id,
            tool: req.tool,
            args: req.args,
            ruleId: req.ruleId,
            reason: req.reason,
          });
          return coordinator.waitConfirm(req.id, runId);
        },
        onPrivilegeHandoff: async (req) => {
          if (isLive(runId)) {
            sendEvent({
              type: 'privilege_required',
              sessionId: sessionId!,
              runId,
              requestId: req.id,
              tool: req.tool,
              args: { command: req.command },
              command: req.command,
              reason: req.reason,
              ruleId: req.source,
              source: req.source,
              serverId: server?.id ?? null,
            });
          }
          const action = await coordinator.waitPrivilege(req.id, PRIVILEGE_USER_TIMEOUT_MS);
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
            signal: coordinator.engine?.getAbortSignal?.(),
            sshManager,
            stageWrite: req.stageWrite,
          });
        },
      },
      { server: server ? serverRecordToProfile(server) : undefined, sshManager, transfers: server
        ? broker.buildRuntime(server.name)
        : undefined },
    );

    db.insertMessage({ sessionId, role: 'user', content: userText });

    // 6. 异步执行,事件流式推送
    coordinator.track(
      engine,
      engine
        .run(userText, compressed.messages, joinKnowledge(compressed.summary, knowledge))
        .then(() => {
          if (!isLive(runId)) return;
          sendEvent({ type: 'done', sessionId, runId });
        })
        .catch((err: unknown) => {
          if (!isLive(runId)) return;
          if (isAgentAbortError(err) || (err instanceof Error && err.message === AGENT_ABORT_MESSAGE)) {
            sendEvent({ type: 'aborted', sessionId, runId });
            return;
          }
          logError('agent', err);
          sendEvent({
            type: 'error',
            sessionId,
            runId,
            error: toUserErrorMessage(err, 'llm'),
          });
        }),
    );

    return { sessionId, runId };
  });

  ipc.handle('agent:abort', async () => {
    const { abortedRunId, sessionId, pending } = coordinator.abortCurrent();
    if (pending) await pending.catch(() => undefined);
    if (sessionId) sealIncompleteToolCalls(sessionId);
    if (sessionId) {
      sendEvent({ type: 'aborted', sessionId, runId: abortedRunId });
    }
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
        return { ok: coordinator.settleConfirm(requestId, 'approve') };
      }
      if (action === 'run_in_terminal') {
        return { ok: coordinator.settlePrivilege(requestId, 'run_in_terminal') };
      }
      if (action === 'skip') {
        return { ok: coordinator.settlePrivilege(requestId, 'skip') };
      }
      if (coordinator.settleConfirm(requestId, 'deny')) return { ok: true };
      if (coordinator.settlePrivilege(requestId, 'deny')) return { ok: true };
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
  const payload = parseStoredAssistantToolPayload(m.toolCalls);
  const msg: AgentMessage = {
    role: m.role as AgentMessage['role'],
    content: m.role === 'tool' ? toolContentForLlm(m.content) : (m.content ?? null),
  };
  if (m.role === 'tool') msg.toolCallId = m.toolCallId;
  if (m.toolCallId) msg.toolCallId = m.toolCallId;
  if (payload.calls.length > 0) {
    msg.toolCalls = payload.calls;
    if (payload.reasoningContent) msg.reasoningContent = payload.reasoningContent;
  }
  return msg;
}

function joinKnowledge(summary: string, knowledge?: string): string {
  const parts: string[] = [];
  if (knowledge) parts.push(knowledge);
  if (summary) parts.push(summary);
  return parts.join('\n\n');
}
