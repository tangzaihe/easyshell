import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toolRegistry } from '../../src/tools/registry';
import { registerSSHTools } from '../../src/tools/ssh-tools';
import { MockSSHManager } from '../helpers/mock-ssh';
import { shouldArchiveOps, summarizeOpsEvent } from '../../electron/memory/ops-summarizer';

describe('tools + registry (mock SSH)', () => {
  beforeEach(() => {
    toolRegistry.reset();
    registerSSHTools();
  });

  afterEach(() => {
    toolRegistry.reset();
  });

  it('注册表包含核心 SSH 工具', () => {
    expect(toolRegistry.has('ssh_exec')).toBe(true);
    expect(toolRegistry.has('sys_info')).toBe(true);
    expect(toolRegistry.list().length).toBeGreaterThanOrEqual(7);
  });

  it('ssh_exec 无 SSH 时失败', async () => {
    const r = await toolRegistry.execute('ssh_exec', { command: 'true' }, {});
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/SSH/);
  });

  it('ssh_exec 经 mock 成功', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'hello' });
    const r = await toolRegistry.execute(
      'ssh_exec',
      { command: 'echo hello' },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(r.output).toContain('hello');
  });

  it('I-DB-05 契约: 白名单归档策略与摘要', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'ok' });
    const result = await toolRegistry.execute(
      'ssh_exec',
      { command: 'uname -a' },
      { sshManager: ssh },
    );
    expect(shouldArchiveOps('ssh_exec')).toBe(true);
    const line = summarizeOpsEvent({
      tool: 'ssh_exec',
      args: { command: 'uname -a' },
      result,
    });
    expect(line).toMatch(/ok \| uname -a/);

    const read = await toolRegistry.execute(
      'ssh_read_file',
      { path: '/tmp/x' },
      {
        sshManager: new MockSSHManager({ files: { '/tmp/x': 'data' } }),
      },
    );
    expect(read.success).toBe(true);
    expect(shouldArchiveOps('ssh_read_file')).toBe(false);
  });

  it('未知工具返回失败而非抛错', async () => {
    const r = await toolRegistry.execute('no_such_tool', {}, {});
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/未知工具/);
  });
});
