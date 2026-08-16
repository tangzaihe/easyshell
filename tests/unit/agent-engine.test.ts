import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentEngine } from '../../src/agent/engine';
import { toolRegistry } from '../../src/tools/registry';
import { StubLLM } from '../helpers/stub-llm';
import { TEST_LLM_CONFIG } from '../helpers/fixtures';
import { MockSSHManager } from '../helpers/mock-ssh';

describe('AgentEngine (stub LLM)', () => {
  beforeEach(() => {
    toolRegistry.reset();
    toolRegistry.register(
      'ssh_exec',
      {
        name: 'ssh_exec',
        description: 'exec',
        parameters: { type: 'object', properties: { command: { type: 'string' } } },
      },
      async (args, ctx) => {
        const ssh = ctx.sshManager;
        if (!ssh) return { success: false, error: 'no ssh' };
        const r = await ssh.exec(String(args.command ?? ''));
        return { success: r.code === 0, output: r.stdout };
      },
    );
  });

  afterEach(() => {
    toolRegistry.reset();
  });

  it('工具调用一轮后文本结束,并注入 knowledge', async () => {
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'uname -a' } }],
      },
      { type: 'text', content: '系统为 Linux' },
    ]);
    const ssh = new MockSSHManager({ defaultStdout: 'Linux test' });
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      { maxIterations: 5, llm: stub, tools: ['ssh_exec'] },
      { sshManager: ssh },
    );

    const result = await engine.run('看看系统', undefined, '## 用户备注\n- 勿重启');
    expect(result.response).toBe('系统为 Linux');
    expect(result.toolCallLog).toHaveLength(1);
    expect(result.toolCallLog[0].tool).toBe('ssh_exec');
    expect(ssh.execCalls.some((c) => c.includes('uname'))).toBe(true);

    const firstPrompt = stub.seen[0];
    expect(firstPrompt.some((m) => m.role === 'system' && m.content?.includes('勿重启'))).toBe(
      true,
    );
  });

  it('abort 可中断后续迭代', async () => {
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'sleep' } }],
      },
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'again' } }],
      },
    ]);
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      {
        maxIterations: 5,
        llm: stub,
        tools: ['ssh_exec'],
        onToolResult: () => {
          engine.abort();
        },
      },
      { sshManager: new MockSSHManager() },
    );

    await expect(engine.run('go')).rejects.toThrow(/中止/);
  });

  it('abort 发生在 llm.chat 返回之后不再发出回复', async () => {
    let release!: (value: { content: string }) => void;
    const llm = {
      chat: async () =>
        new Promise<{ content: string }>((resolve) => {
          release = resolve;
        }),
    };
    const texts: string[] = [];
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      { maxIterations: 3, llm, onAssistantMessage: (c) => texts.push(c) },
    );
    const p = engine.run('hi');
    engine.abort();
    release({ content: 'should-not-emit' });
    await expect(p).rejects.toThrow(/中止/);
    expect(texts).toEqual([]);
  });

  it('confirm 未批准时不调用 SSH', async () => {
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'rm -rf /tmp/x' } }],
      },
      { type: 'text', content: '已取消删除' },
    ]);
    const ssh = new MockSSHManager({ defaultStdout: 'gone' });
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      {
        maxIterations: 5,
        llm: stub,
        tools: ['ssh_exec'],
        onConfirmRequired: async () => 'deny',
      },
      { sshManager: ssh },
    );
    const result = await engine.run('删掉缓存');
    expect(ssh.execCalls).toHaveLength(0);
    expect(result.toolCallLog[0].result.success).toBe(false);
    expect(result.toolCallLog[0].result.error).toMatch(/拒绝/);
    expect(result.response).toBe('已取消删除');
  });

  it('confirm 批准后执行 SSH', async () => {
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'rm -rf /tmp/x' } }],
      },
      { type: 'text', content: '已删除' },
    ]);
    const ssh = new MockSSHManager({ defaultStdout: 'ok' });
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      {
        maxIterations: 5,
        llm: stub,
        tools: ['ssh_exec'],
        onConfirmRequired: async () => 'approve',
      },
      { sshManager: ssh },
    );
    const result = await engine.run('删掉缓存');
    expect(ssh.execCalls.length).toBeGreaterThan(0);
    expect(result.toolCallLog[0].result.success).toBe(true);
  });

  it('sudo 命令走 privilege handoff 而不是 SSH exec', async () => {
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'sudo kill 1' } }],
      },
      { type: 'text', content: '已在终端完成提权操作' },
    ]);
    const ssh = new MockSSHManager({ defaultStdout: 'nope' });
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      {
        maxIterations: 5,
        llm: stub,
        tools: ['ssh_exec'],
        onPrivilegeHandoff: async (req) => ({
          action: 'run_in_terminal',
          success: true,
          exitCode: 0,
          output: `done ${req.command}`,
        }),
      },
      { sshManager: ssh },
    );
    const result = await engine.run('杀掉该进程');
    expect(ssh.execCalls).toHaveLength(0);
    expect(result.toolCallLog[0].result.success).toBe(true);
    expect(result.response).toBe('已在终端完成提权操作');
  });

  it('onToolCall 带上 toolCallId 供会话落库', async () => {
    const ids: string[] = [];
    const stub = new StubLLM([
      {
        type: 'tools',
        calls: [{ name: 'ssh_exec', args: { command: 'uname' }, id: 'tc_uname' }],
      },
      { type: 'text', content: 'ok' },
    ]);
    const engine = new AgentEngine(
      TEST_LLM_CONFIG,
      {
        maxIterations: 5,
        llm: stub,
        tools: ['ssh_exec'],
        onToolCall: (_t, _a, info) => {
          if (info?.toolCallId) ids.push(info.toolCallId);
        },
      },
      { sshManager: new MockSSHManager({ defaultStdout: 'Linux' }) },
    );
    await engine.run('看看系统');
    expect(ids).toEqual(['tc_uname']);
  });
});
