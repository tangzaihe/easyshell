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
});
