import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toolRegistry } from '../../src/tools/registry';
import { registerBuiltinTools } from '../../src/tools/builtin';
import { MockSSHManager } from '../helpers/mock-ssh';

describe('工具修准 + docker_manage', () => {
  beforeEach(() => {
    toolRegistry.reset();
    registerBuiltinTools();
  });

  afterEach(() => {
    toolRegistry.reset();
  });

  it('内置工具含 docker_manage，ssh_exec 描述引导走专用工具', () => {
    expect(toolRegistry.has('docker_manage')).toBe(true);
    expect(toolRegistry.has('log_analyze')).toBe(true);
    const sshExec = toolRegistry.get('ssh_exec')?.definition.description ?? '';
    expect(sshExec).toMatch(/docker_manage/);
    expect(sshExec).toMatch(/仅当没有更具体/);
    const sys = toolRegistry.get('sys_info')?.definition.description ?? '';
    expect(sys).toMatch(/禁止默认 all/);
  });

  it('log_analyze 文件不存在时按退出码失败', async () => {
    const ssh = new MockSSHManager({
      execMap: { tail: { code: 1, stderr: 'No such file' } },
    });
    const r = await toolRegistry.execute(
      'log_analyze',
      { log_path: '/var/log/missing.log', mode: 'tail' },
      { sshManager: ssh },
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/退出码 1/);
  });

  it('log_analyze grep 转义关键字，空匹配不算失败', async () => {
    const ssh = new MockSSHManager({
      execMap: { grep: { code: 1, stdout: '' } },
    });
    const r = await toolRegistry.execute(
      'log_analyze',
      { log_path: '/var/log/app.log', mode: 'grep', keyword: `foo"; rm -rf /` },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(ssh.execCalls[0]).toContain(`'foo"; rm -rf /'`);
    expect(ssh.execCalls[0]).not.toMatch(/grep -n -- foo"; rm/);
  });

  it('log_analyze journal 使用 unit 而不是乱猜文件路径', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'journal line' });
    const r = await toolRegistry.execute(
      'log_analyze',
      { source: 'journal', unit: 'nginx', mode: 'tail', lines: 20 },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(ssh.execCalls[0]).toMatch(/journalctl -u 'nginx'/);
    expect(ssh.execCalls[0]).not.toMatch(/\/var\/log\/messages/);
  });

  it('network_trace 的 port 只过滤 ports，不覆盖 latency', async () => {
    const bad = await toolRegistry.execute(
      'network_trace',
      { target: 'latency', host: '8.8.8.8', port: 80 },
      { sshManager: new MockSSHManager() },
    );
    expect(bad.success).toBe(false);
    expect(bad.error).toMatch(/port 仅用于/);

    const ssh = new MockSSHManager({ defaultStdout: ':443' });
    const ok = await toolRegistry.execute(
      'network_trace',
      { target: 'ports', port: 443 },
      { sshManager: ssh },
    );
    expect(ok.success).toBe(true);
    expect(ssh.execCalls[0]).toMatch(/ss -tlnp/);
    expect(ssh.execCalls[0]).toMatch(/grep -- ':443'/);
  });

  it('service_manage status 对 inactive(退出码 3)仍成功', async () => {
    const ssh = new MockSSHManager({
      execMap: { systemctl: { code: 3, stdout: 'inactive' } },
    });
    const r = await toolRegistry.execute(
      'service_manage',
      { service: 'nginx', action: 'status' },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(r.output).toContain('inactive');
    expect(ssh.execCalls[0]).toContain(`systemctl status 'nginx'`);
  });

  it('docker_manage ps 成功；logs 缺 name 失败；不接受任意子命令', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'CONTAINER' });
    const ps = await toolRegistry.execute('docker_manage', { action: 'ps' }, { sshManager: ssh });
    expect(ps.success).toBe(true);
    expect(ssh.execCalls[0]).toMatch(/docker ps/);

    const logs = await toolRegistry.execute(
      'docker_manage',
      { action: 'logs' },
      { sshManager: ssh },
    );
    expect(logs.success).toBe(false);
    expect(logs.error).toMatch(/name/);

    const raw = await toolRegistry.execute(
      'docker_manage',
      { action: 'rm' },
      { sshManager: ssh },
    );
    expect(raw.success).toBe(false);
    expect(raw.error).toMatch(/不支持的 action/);
  });

  it('docker_manage logs 转义容器名', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'log' });
    const r = await toolRegistry.execute(
      'docker_manage',
      { action: 'logs', name: 'web_1', lines: 20 },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(ssh.execCalls[0]).toMatch(/docker logs --tail 20 'web_1'/);
  });
});
