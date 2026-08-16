/**
 * 补齐「assistant tool_calls 后缺少 tool 结果」的会话，避免下一轮 LLM 400，
 * 也避免模型在不知情时把同一条真实命令再下发一遍。
 */
import { AgentMessage, ToolCall } from '../types';
import { parseStoredToolCalls } from './tool-timeline';

export const ABORTED_TOOL_CONTENT = '工具执行已中止，未返回结果。不要重试同一条命令，先向用户说明并等待指示。';

export interface MissingToolResult {
  toolCallId: string;
  toolName: string;
}

/** 找出 assistant.tool_calls 里还没有对应 tool 消息的调用（含被用户消息插队的情况）。 */
export function findMissingToolResults(messages: AgentMessage[]): MissingToolResult[] {
  const missing: MissingToolResult[] = [];
  const answered = new Set<string>();
  for (const m of messages) {
    if (m.role === 'tool' && m.toolCallId) answered.add(m.toolCallId);
  }
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.toolCalls?.length) continue;
    for (const tc of m.toolCalls) {
      if (!answered.has(tc.id)) {
        missing.push({ toolCallId: tc.id, toolName: tc.function.name });
      }
    }
  }
  return missing;
}

/**
 * 把缺失的 tool 结果插到对应 assistant 之后，并把错位的 tool 消息挪回 tool_calls 后面。
 * 用户消息保持相对顺序，但不会夹在 tool_calls 与 tool 之间。
 */
export function repairToolCallHistory(messages: AgentMessage[]): AgentMessage[] {
  const result: AgentMessage[] = [];
  const consumed = new Set<number>();

  for (let i = 0; i < messages.length; i++) {
    if (consumed.has(i)) continue;
    const m = messages[i];
    if (m.role !== 'assistant' || !m.toolCalls?.length) {
      result.push(m);
      continue;
    }

    result.push(m);
    const needed = m.toolCalls.map((tc) => tc.id);
    const found = new Map<string, AgentMessage>();

    for (let j = i + 1; j < messages.length; j++) {
      if (consumed.has(j)) continue;
      const n = messages[j];
      if (n.role === 'assistant' && n.toolCalls?.length) break;
      if (n.role === 'tool' && n.toolCallId && needed.includes(n.toolCallId) && !found.has(n.toolCallId)) {
        found.set(n.toolCallId, n);
        consumed.add(j);
      }
      if (found.size === needed.length) break;
    }

    for (const tc of m.toolCalls) {
      const existing = found.get(tc.id);
      result.push(existing ?? syntheticAbortedTool(tc));
    }
  }

  return result;
}

function syntheticAbortedTool(tc: ToolCall): AgentMessage {
  return {
    role: 'tool',
    toolCallId: tc.id,
    content: ABORTED_TOOL_CONTENT,
  };
}

export function parseToolCallsFromRecord(toolCalls: string | null | undefined): ToolCall[] {
  return parseStoredToolCalls(toolCalls);
}
