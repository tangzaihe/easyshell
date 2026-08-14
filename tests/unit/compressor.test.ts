import { describe, expect, it } from 'vitest';
import { ContextCompressor } from '../../electron/context/compressor';
import { AgentMessage } from '../../src/types';

function toolMsg(id: string, content: string): AgentMessage {
  return { role: 'tool', toolCallId: id, content };
}

function buildHistory(toolCount: number): AgentMessage[] {
  const msgs: AgentMessage[] = [];
  for (let i = 0; i < toolCount; i++) {
    msgs.push({ role: 'user', content: `q${i}` });
    msgs.push({
      role: 'assistant',
      content: null,
      toolCalls: [
        {
          id: `c${i}`,
          type: 'function',
          function: { name: 'ssh_exec', arguments: '{}' },
        },
      ],
    });
    msgs.push(toolMsg(`c${i}`, `TOOL_BODY_${i}_` + 'payload '.repeat(5)));
  }
  return msgs;
}

describe('ContextCompressor', () => {
  it('U-CP-01/02: 窗口内最近 keepRecentToolFull 条保留原文,更早的单行化', () => {
    const compressor = new ContextCompressor({
      maxWindowSize: 40,
      keepRecentToolFull: 8,
    });
    const result = compressor.compress(buildHistory(12));
    const tools = result.messages.filter((m) => m.role === 'tool');
    expect(tools.length).toBeGreaterThanOrEqual(8);

    const recent = tools.slice(-8);
    const olderInWindow = tools.slice(0, Math.max(0, tools.length - 8));

    for (const m of recent) {
      expect(m.content).toMatch(/TOOL_BODY_/);
      expect(m.content).not.toMatch(/^\[工具结果/);
    }
    for (const m of olderInWindow) {
      expect(m.content).toMatch(/^\[工具结果/);
    }
  });

  it('U-CP-03: 超出窗口产生早期摘要', () => {
    const compressor = new ContextCompressor({ maxWindowSize: 10, keepRecentToolFull: 2 });
    const result = compressor.compress(buildHistory(10));
    expect(result.summary).toContain('早期对话的压缩摘要');
  });

  it('U-CP-04: keep 集合内超长 tool 仅 L1 截断', () => {
    const long = 'HEAD'.padEnd(2500, 'A') + 'TAIL';
    const compressor = new ContextCompressor({
      maxWindowSize: 20,
      maxToolOutputChars: 2000,
      keepRecentToolFull: 3,
    });
    const result = compressor.compress([
      { role: 'user', content: 'q' },
      toolMsg('c1', long),
    ]);
    const tool = result.messages.find((m) => m.role === 'tool')!;
    expect(tool.content).toContain('输出已截断');
    expect(tool.content).not.toMatch(/^\[工具结果/);
  });

  it('U-CP-05: 空历史', () => {
    const result = new ContextCompressor().compress([]);
    expect(result.messages).toEqual([]);
    expect(result.summary).toBe('');
    expect(result.stats.savedPercent).toBe(0);
  });
});
