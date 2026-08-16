import { describe, expect, it } from 'vitest';
import { probeToolCalling } from '../../src/llm/probe-tools';
import { StubLLM } from '../helpers/stub-llm';

describe('probeToolCalling', () => {
  it('有 tool_calls 视为支持工具调用', async () => {
    const llm = new StubLLM([{ type: 'tools', calls: [{ name: 'easyshell_ping' }] }]);
    const r = await probeToolCalling(llm);
    expect(r).toMatchObject({ ok: true, supportsTools: true });
    expect(r.message).toMatch(/支持工具调用/);
  });

  it('仅文本视为不支持工具调用', async () => {
    const llm = new StubLLM([{ type: 'text', content: 'pong' }]);
    const r = await probeToolCalling(llm);
    expect(r).toMatchObject({ ok: true, supportsTools: false });
    expect(r.message).toMatch(/不支持工具调用/);
  });

  it('401 编成可读错误', async () => {
    const llm = {
      chat: async () => {
        throw Object.assign(new Error('Incorrect API key provided'), { status: 401 });
      },
    };
    const r = await probeToolCalling(llm);
    expect(r.ok).toBe(false);
    expect(r.supportsTools).toBe(false);
    expect(r.message).toMatch(/API Key/);
  });

  it('思考模式 tool_choice 400 时降级重试', async () => {
    let calls = 0;
    const llm = {
      chat: async (_m: unknown, _t: unknown, opts?: { disableThinking?: boolean }) => {
        calls += 1;
        if (!opts?.disableThinking) {
          throw Object.assign(new Error('Thinking mode does not support this tool_choice'), {
            status: 400,
          });
        }
        return {
          content: null,
          toolCalls: [
            { id: '1', type: 'function' as const, function: { name: 'easyshell_ping', arguments: '{}' } },
          ],
        };
      },
    };
    const r = await probeToolCalling(llm);
    expect(calls).toBe(2);
    expect(r).toMatchObject({ ok: true, supportsTools: true });
    expect(r.message).toMatch(/思考模式/);
  });
});
