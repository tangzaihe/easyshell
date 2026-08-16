/**
 * Agent IPC —— Agent 对话(流式事件推送 + 会话/记忆系统)
 * 事件经 webContents.send('agent:event', ...) 推送到渲染进程
 */
import { BrowserWindow, IpcMain } from 'electron';
import { DatabaseManager } from '../db/manager';
import { SSHPool } from '../../src/ssh/manager';
import { AgentEngine } from '../../src/agent/engine';
import { ContextCompressor } from '../context/compressor';
import { registerSSHTools } from '../../src/tools/ssh-tools';
import { registerDiagnosticsTools } from '../../src/tools/diagnostics';
import { AgentMessage, ConfirmAction, ConfirmRequest, LLMConfig } from '../../src/types';
import { serverRecordToProfile, serverRecordToSSHConfig } from '../util';
import { shouldArchiveOps, summarizeOpsEvent } from '../memory/ops-summarizer';
import { ensureServerProfile, upsertProfileFromSysInfo } from '../memory/profile-collector';

registerSSHTools();
registerDiagnosticsTools();

export interface AgentStartParams {
  sessionId?: string;
  serverId: number | null;
  input: string;
}

export interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'message'
    | 'done'
    | 'error'
    | 'confirm_required';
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
}

export function registerAgentIpc(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
  pool: SSHPool,
): void {
  let currentEngine: AgentEngine | null = null;
  const pendingConfirms = new Map<string, (action: ConfirmAction) => void>();

  const settleConfirm = (requestId: string, action: ConfirmAction) => {
    const resolve = pendingConfirms.get(requestId);
    if (!resolve) return false;
    pendingConfirms.delete(requestId);
    resolve(action);
    return true;
  };

  const denyAllConfirms = () => {
    for (const [id, resolve] of pendingConfirms) {
      resolve('deny');
      pendingConfirms.delete(id);
    }
  };

  const sendEvent = (event: AgentEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:event', event);
  };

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

    // 5. 引擎
    const engine = new AgentEngine(
      llmConfig,
      {
        maxIterations: 10,
        tools: undefined,
        onThinking: (iteration) =>
          sendEvent({ type: 'thinking', sessionId: sessionId!, iteration }),
        onToolCall: (tool, args) =>
          sendEvent({ type: 'tool_call', sessionId: sessionId!, tool, args }),
        onToolResult: (tool, result, args, durationMs) => {
          sendEvent({
            type: 'tool_result',
            sessionId: sessionId!,
            tool,
            args,
            result: { success: result.success, output: result.output, error: result.error },
            durationMs,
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
      },
      { server: server ? serverRecordToProfile(server) : undefined, sshManager },
    );

    currentEngine = engine;
    db.insertMessage({ sessionId, role: 'user', content: params.input });

    // 6. 异步执行,事件流式推送
    engine
      .run(params.input, compressed.messages, joinKnowledge(compressed.summary, knowledge))
      .then(() => sendEvent({ type: 'done', sessionId }))
      .catch((err) =>
        sendEvent({
          type: 'error',
          sessionId,
          error: err instanceof Error ? err.message : String(err),
        }),
      )
      .finally(() => {
        denyAllConfirms();
        if (currentEngine === engine) currentEngine = null;
      });

    return { sessionId };
  });

  ipc.handle('agent:abort', () => {
    currentEngine?.abort();
    denyAllConfirms();
    return { ok: true };
  });

  ipc.handle(
    'agent:confirm',
    (_e, payload: { requestId: string; action: 'approve' | 'deny' }) => {
      const ok = settleConfirm(payload.requestId, payload.action === 'approve' ? 'approve' : 'deny');
      return { ok };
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
  if (!active) throw new Error('未配置 LLM 模型,请先在设置中添加并激活');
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
    content: m.content ?? null,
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
