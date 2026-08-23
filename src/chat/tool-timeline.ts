/**
 * 聊天时间线：把 messages 里的 tool 过程收成可折叠步骤，并给 LLM 解包信封。
 */
import { ToolCall, ToolResult } from '../types';
import { extractToolPurpose } from './tool-purpose';

export const TOOL_ENVELOPE_VERSION = 1;
/** 落库上限，避免 sys_info 一类把会话撑爆 */
export const TOOL_OUTPUT_STORE_CHARS = 8000;
/** 聊天框展开后展示上限 */
export const TOOL_OUTPUT_PREVIEW_CHARS = 2000;
export const TOOL_ARGS_SUMMARY_CHARS = 96;

export interface ToolStepEnvelope {
  v: typeof TOOL_ENVELOPE_VERSION;
  tool: string;
  args: Record<string, unknown>;
  /** 模型填写的作用简述（用户审查用） */
  purpose?: string;
  success: boolean;
  durationMs?: number;
  output?: string;
  error?: string;
  privilege?: string;
}

export interface ChatMessageLike {
  id?: number | string;
  role: string;
  content?: string | null;
  toolCallId?: string;
  toolCalls?: string | null;
}

export interface ToolTimelineStep {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  /** 原始参数摘要（如命令截断） */
  summary: string;
  /** 作用描述（优先展示） */
  purpose: string;
  success?: boolean;
  durationMs?: number;
  output?: string;
  error?: string;
  privilege?: string;
  pending?: boolean;
}

export type ChatTimelineBlock =
  | { type: 'user'; message: ChatMessageLike }
  | { type: 'assistant'; message: ChatMessageLike }
  | { type: 'tools'; steps: ToolTimelineStep[] };

export function truncateChars(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n…(已截断 ${text.length} → ${limit} 字符)`;
}

export function summarizeToolArgs(tool: string, args: Record<string, unknown>): string {
  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (command) return clip(command, TOOL_ARGS_SUMMARY_CHARS);
  if (tool === 'process_manage') {
    const action = String(args.action ?? 'list');
    const pid = args.pid != null ? ` pid=${args.pid}` : '';
    const name = args.name ? ` ${args.name}` : '';
    return clip(`${action}${pid}${name}`, TOOL_ARGS_SUMMARY_CHARS);
  }
  if (tool === 'service_manage') {
    return clip(`${String(args.action ?? '')} ${String(args.service ?? '')}`.trim(), TOOL_ARGS_SUMMARY_CHARS);
  }
  const json = JSON.stringify(args);
  if (!json || json === '{}') return '';
  return clip(json, TOOL_ARGS_SUMMARY_CHARS);
}

export function previewToolOutput(text: string, limit = TOOL_OUTPUT_PREVIEW_CHARS): {
  text: string;
  truncated: boolean;
} {
  if (text.length <= limit) return { text, truncated: false };
  return { text: truncateChars(text, limit), truncated: true };
}

export function privilegeLabel(privilege?: string): string | undefined {
  if (privilege === 'ran') return '终端授权';
  if (privilege === 'skipped') return '已跳过';
  if (privilege === 'denied') return '已拒绝';
  if (privilege === 'timeout') return '授权超时';
  return undefined;
}

export function formatDurationMs(ms?: number): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s`;
}

export function buildToolStepEnvelope(input: {
  tool: string;
  args: Record<string, unknown>;
  result: ToolResult;
  durationMs?: number;
  purpose?: string;
}): string {
  const privilege = readPrivilege(input.result);
  const rawOutput = input.result.success
    ? (input.result.output ?? '').trim() || '(无输出)'
    : (input.result.output ?? '').trim();
  const purpose = input.purpose || extractToolPurpose(input.args);
  const env: ToolStepEnvelope = {
    v: TOOL_ENVELOPE_VERSION,
    tool: input.tool,
    args: input.args,
    purpose: purpose || undefined,
    success: input.result.success,
    durationMs: input.durationMs,
    output: truncateChars(rawOutput, TOOL_OUTPUT_STORE_CHARS),
    error: input.result.error,
    privilege,
  };
  return JSON.stringify(env);
}

export function parseToolEnvelope(content: string | null | undefined): ToolStepEnvelope | null {
  if (!content) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as ToolStepEnvelope;
    if (parsed?.v !== TOOL_ENVELOPE_VERSION || typeof parsed.tool !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 给 LLM / 压缩器：解包信封，兼容旧的纯文本 tool 消息 */
export function toolContentForLlm(content: string | null | undefined): string {
  const env = parseToolEnvelope(content);
  if (!env) return content ?? '';
  if (!env.success) {
    return `工具执行失败: ${env.error ?? '未知错误'}`;
  }
  return env.output || '(无输出)';
}

export function parseStoredToolCalls(raw: string | null | undefined): ToolCall[] {
  return parseStoredAssistantToolPayload(raw).calls;
}

export function parseStoredAssistantToolPayload(raw: string | null | undefined): {
  calls: ToolCall[];
  reasoningContent?: string;
} {
  if (!raw) return { calls: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return { calls: parsed as ToolCall[] };
    if (parsed && typeof parsed === 'object') {
      const rec = parsed as { calls?: ToolCall[]; reasoningContent?: unknown };
      const calls = Array.isArray(rec.calls) ? rec.calls : [];
      const reasoningContent =
        typeof rec.reasoningContent === 'string' && rec.reasoningContent
          ? rec.reasoningContent
          : undefined;
      return { calls, reasoningContent };
    }
    return { calls: [] };
  } catch {
    return { calls: [] };
  }
}

export function serializeAssistantToolCalls(
  calls: ToolCall[],
  reasoningContent?: string | null,
): string {
  if (reasoningContent) {
    return JSON.stringify({ v: 1, reasoningContent, calls });
  }
  return JSON.stringify(calls);
}

export function parseToolCallArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function groupMessagesForChat(messages: ChatMessageLike[]): ChatTimelineBlock[] {
  const blocks: ChatTimelineBlock[] = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (m.role === 'system') {
      i += 1;
      continue;
    }
    if (m.role === 'user') {
      blocks.push({ type: 'user', message: m });
      i += 1;
      continue;
    }
    if (m.role === 'assistant') {
      const calls = parseStoredToolCalls(m.toolCalls);
      if (calls.length > 0) {
        const steps = calls.map((call) => stepFromCall(call));
        i += 1;
        while (i < messages.length && messages[i].role === 'tool') {
          mergeToolResult(steps, messages[i]);
          i += 1;
        }
        blocks.push({ type: 'tools', steps });
        continue;
      }
      blocks.push({ type: 'assistant', message: m });
      i += 1;
      continue;
    }
    if (m.role === 'tool') {
      blocks.push({ type: 'tools', steps: [orphanToolStep(m)] });
      i += 1;
      continue;
    }
    i += 1;
  }
  return blocks;
}

export function liveToolCallsToSteps(
  calls: Array<{
    tool: string;
    args: Record<string, unknown>;
    result?: { success: boolean; output?: string; error?: string };
    durationMs?: number;
  }>,
): ToolTimelineStep[] {
  return calls.map((tc, i) => {
    const privilege = undefined;
    return {
      id: `live-${i}`,
      tool: tc.tool,
      args: tc.args,
      summary: summarizeToolArgs(tc.tool, tc.args),
      purpose: extractToolPurpose(tc.args),
      success: tc.result?.success,
      durationMs: tc.durationMs,
      output: tc.result?.output,
      error: tc.result?.error,
      privilege,
      pending: !tc.result,
    };
  });
}

function clip(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= limit ? one : `${one.slice(0, limit - 1)}…`;
}

function readPrivilege(result: ToolResult): string | undefined {
  const data = result.data;
  if (!data || typeof data !== 'object') return undefined;
  const privilege = (data as { privilege?: unknown }).privilege;
  return typeof privilege === 'string' ? privilege : undefined;
}

function stepFromCall(call: ToolCall): ToolTimelineStep {
  const args = parseToolCallArgs(call.function.arguments);
  return {
    id: call.id,
    tool: call.function.name,
    args,
    summary: summarizeToolArgs(call.function.name, args),
    purpose: extractToolPurpose(args),
    pending: true,
  };
}

function mergeToolResult(steps: ToolTimelineStep[], message: ChatMessageLike): void {
  const patch = orphanToolStep(message);
  const idx = steps.findIndex((s) => s.id === message.toolCallId);
  if (idx >= 0) {
    steps[idx] = {
      ...steps[idx],
      ...patch,
      id: steps[idx].id,
      tool: steps[idx].tool || patch.tool,
      purpose: patch.purpose || steps[idx].purpose,
      summary: patch.summary || steps[idx].summary,
    };
    return;
  }
  steps.push(patch);
}

function orphanToolStep(message: ChatMessageLike): ToolTimelineStep {
  const env = parseToolEnvelope(message.content);
  if (env) {
    const args = env.args ?? {};
    return {
      id: message.toolCallId || String(message.id ?? 'tool'),
      tool: env.tool,
      args,
      summary: summarizeToolArgs(env.tool, args),
      purpose: (env.purpose && String(env.purpose).trim()) || extractToolPurpose(args),
      success: env.success,
      durationMs: env.durationMs,
      output: env.output,
      error: env.error,
      privilege: env.privilege,
      pending: false,
    };
  }
  const text = message.content ?? '';
  const failed = text.includes('工具执行失败') || text.includes('失败');
  return {
    id: message.toolCallId || String(message.id ?? 'tool'),
    tool: 'tool',
    args: {},
    summary: '',
    purpose: '',
    success: !failed,
    output: text,
    pending: false,
  };
}
