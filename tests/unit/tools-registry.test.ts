import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toolRegistry } from '../../src/tools/registry';
import { registerSSHTools } from '../../src/tools/ssh-tools';
import { MockSSHManager } from '../helpers/mock-ssh';
import { shouldArchiveOps, summarizeOpsEvent } from '../../electron/memory/ops-summarizer';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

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
    const def = toolRegistry.getDefinitions().find((d) => d.name === 'ssh_exec');
    const props = (def?.parameters?.properties ?? {}) as Record<string, unknown>;
    expect(props.purpose).toBeTruthy();
  });

  it('ssh_exec 忽略 purpose 参数仍可执行', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'hello' });
    const r = await toolRegistry.execute(
      'ssh_exec',
      { command: 'echo hello', purpose: '打招呼' },
      { sshManager: ssh },
    );
    expect(r.success).toBe(true);
    expect(ssh.execCalls.some((c) => c.includes('echo hello'))).toBe(true);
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

  it('交互 sudo 不走 ssh_exec，改为 privilege handoff', async () => {
    const ssh = new MockSSHManager({ defaultStdout: 'should-not-run' });
    const r = await toolRegistry.execute(
      'ssh_exec',
      { command: 'sudo kill 3647264' },
      {
        sshManager: ssh,
        onPrivilegeHandoff: async (req) => {
          expect(req.command).toBe('sudo kill 3647264');
          expect(req.source).toBe('sudo');
          return {
            action: 'run_in_terminal',
            success: true,
            exitCode: 0,
            output: 'killed',
          };
        },
      },
    );
    expect(ssh.execCalls).toHaveLength(0);
    expect(r.success).toBe(true);
    expect(r.output).toContain('killed');
  });

  it('sudo -n 先 exec，权限失败后再交接', async () => {
    const ssh = new MockSSHManager({
      defaultCode: 1,
      defaultStdout: '',
      execMap: {
        'sudo -n': {
          code: 1,
          stderr: 'sudo: a password is required',
        },
      },
    });
    const r = await toolRegistry.execute(
      'ssh_exec',
      { command: 'sudo -n true' },
      {
        sshManager: ssh,
        onPrivilegeHandoff: async (req) => {
          expect(req.command).toBe('sudo true');
          expect(req.source).toBe('permission_denied');
          return { action: 'skip' };
        },
      },
    );
    expect(ssh.execCalls.some((c) => c.includes('sudo -n'))).toBe(true);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/跳过/);
  });

  it('无 handoff 回调时给出可手动执行的命令', async () => {
    const ssh = new MockSSHManager();
    const r = await toolRegistry.execute(
      'ssh_exec',
      { command: 'sudo id' },
      { sshManager: ssh },
    );
    expect(ssh.execCalls).toHaveLength(0);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/sudo id/);
  });

  it('ssh_upload 用 attachment_id 传到目录', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-up-'));
    const local = path.join(dir, 'app.jar');
    fs.writeFileSync(local, 'jar');
    const ssh = new MockSSHManager({ directories: ['/opt/app'] });
    const r = await toolRegistry.execute(
      'ssh_upload',
      { attachment_id: 'att_1', remote_path: '/opt/app/' },
      {
        sshManager: ssh,
        transfers: {
          resolveAttachment: (id) =>
            id === 'att_1' ? { id, name: 'app.jar', size: 3, localPath: local } : undefined,
          enforceLocalJail: true,
          isLocalPathAllowed: (p) => p === local,
        },
      },
    );
    expect(r.success).toBe(true);
    expect(ssh.uploads[0]?.remotePath).toBe('/opt/app/app.jar');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('桌面端拒绝未授权 local_path', async () => {
    const ssh = new MockSSHManager();
    const r = await toolRegistry.execute(
      'ssh_upload',
      { local_path: path.join(os.tmpdir(), 'secret.bin'), remote_path: '/opt/x' },
      {
        sshManager: ssh,
        transfers: { enforceLocalJail: true, isLocalPathAllowed: () => false },
      },
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/未授权/);
    expect(ssh.uploads).toHaveLength(0);
  });

  it('ssh_download 省略 local_path 写入 downloadDir', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-dl-'));
    const ssh = new MockSSHManager({ files: { '/var/log/error.log': 'hello-log' } });
    const r = await toolRegistry.execute(
      'ssh_download',
      { remote_path: '/var/log/error.log' },
      {
        sshManager: ssh,
        transfers: {
          downloadDir: dir,
          enforceLocalJail: true,
          isLocalPathAllowed: (p) => p.startsWith(dir),
        },
      },
    );
    expect(r.success).toBe(true);
    expect(r.output).not.toMatch(/hello-log/);
    expect(fs.readFileSync(path.join(dir, 'error.log'), 'utf8')).toBe('hello-log');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('ssh_write_file 权限不足时交出可见的多行 sudo tee，不拍扁', async () => {
    const ssh = new MockSSHManager({
      writeError: new Error('Permission denied'),
    });
    let handed = '';
    const r = await toolRegistry.execute(
      'ssh_write_file',
      {
        path: '/data/1pannel/1panel/apps/mysql/mysql8/conf/my.cnf',
        content: '[mysqld]\n!includedir /etc/mysql/conf.d/\n',
      },
      {
        sshManager: ssh,
        onPrivilegeHandoff: async (req) => {
          handed = req.command;
          expect(req.stageWrite?.destPath).toContain('my.cnf');
          expect(req.stageWrite?.content).toContain('!includedir');
          return { action: 'skip' };
        },
      },
    );
    expect(handed).toContain('\n');
    expect(handed).toContain('!includedir /etc/mysql/conf.d/');
    expect(handed).not.toMatch(/<<'EASYSHELL_EOF' \[mysqld\]/);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/跳过/);
  });
});
