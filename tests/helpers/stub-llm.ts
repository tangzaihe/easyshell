/**
 * Stub LLM —— 按预设队列返回 tool_calls / 文本,驱动 AgentEngine 契约测试
 */
import { AgentMessage, LLMChat, LLMResponse, ToolDefinition } from '../../src/types';

export type StubTurn =
  | { type: 'text'; content: string }
  | {
      type: 'tools';
      content?: string | null;
      calls: Array<{ name: string; args?: Record<string, unknown>; id?: string }>;
    };

export class StubLLM implements LLMChat {
  readonly seen: AgentMessage[][] = [];
  private queue: StubTurn[];
  private cursor = 0;

  constructor(turns: StubTurn[]) {
    this.queue = turns;
  }

  async chat(messages: AgentMessage[], _tools?: ToolDefinition[]): Promise<LLMResponse> {
    this.seen.push(messages.map((m) => ({ ...m })));
    const turn = this.queue[this.cursor] ?? { type: 'text' as const, content: '(stub 耗尽)' };
    this.cursor += 1;

    if (turn.type === 'text') {
      return { content: turn.content, toolCalls: undefined, finishReason: 'stop' };
    }

    return {
      content: turn.content ?? null,
      toolCalls: turn.calls.map((c, i) => ({
        id: c.id ?? `call_${this.cursor}_${i}`,
        type: 'function' as const,
        function: {
          name: c.name,
          arguments: JSON.stringify(c.args ?? {}),
        },
      })),
      finishReason: 'tool_calls',
    };
  }
}
