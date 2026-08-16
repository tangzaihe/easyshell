import { describe, expect, it } from 'vitest';
import { ABORTED_TOOL_CONTENT, findMissingToolResults, repairToolCallHistory } from '../../src/chat/repair-history';
import { AgentMessage } from '../../src/types';

describe('repairToolCallHistory', () => {
  it('补齐 assistant tool_calls 后缺失的 tool 结果', () => {
    const messages: AgentMessage[] = [
      {
        role: 'assistant',
        toolCalls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ssh_exec', arguments: '{"command":"sudo tee"}' },
          },
        ],
      },
      { role: 'user', content: '为什么报错' },
    ];
    expect(findMissingToolResults(messages)).toEqual([
      { toolCallId: 'call_1', toolName: 'ssh_exec' },
    ]);
    const repaired = repairToolCallHistory(messages);
    expect(repaired[1]).toMatchObject({
      role: 'tool',
      toolCallId: 'call_1',
      content: ABORTED_TOOL_CONTENT,
    });
    expect(repaired[2]).toMatchObject({ role: 'user', content: '为什么报错' });
  });

  it('把夹在中间的 tool 结果挪回 tool_calls 后面', () => {
    const messages: AgentMessage[] = [
      {
        role: 'assistant',
        toolCalls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ssh_exec', arguments: '{}' },
          },
        ],
      },
      { role: 'user', content: '追问' },
      { role: 'tool', toolCallId: 'call_1', content: 'timeout' },
    ];
    const repaired = repairToolCallHistory(messages);
    expect(repaired.map((m) => m.role)).toEqual(['assistant', 'tool', 'user']);
    expect(repaired[1].content).toBe('timeout');
  });
});
