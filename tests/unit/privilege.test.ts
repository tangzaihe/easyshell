import { describe, expect, it } from 'vitest';
import {
  commandHasSudo,
  commandNeedsHistExpandGuard,
  detectPrivilegeNeed,
  detectPtyCommandFailure,
  extractToolCommand,
  isNonInteractiveSudo,
  isPrivilegeFailure,
  needsInteractiveSudo,
  parsePrivilegeMarker,
  privilegeMarkerId,
  privilegeNeedFromFailure,
  privilegeResultToToolResult,
  stagedCopyCommand,
  stagedScriptCommand,
  stripPrivilegeNoise,
  toInteractiveSudoCommand,
  wrapPrivilegeCommand,
} from '../../src/safety/privilege';

describe('privilege detect', () => {
  it('识别交互 sudo，放过 sudo -n', () => {
    expect(commandHasSudo('sudo kill 1')).toBe(true);
    expect(needsInteractiveSudo('sudo kill 1')).toBe(true);
    expect(isNonInteractiveSudo('sudo -n true')).toBe(true);
    expect(needsInteractiveSudo('sudo -n true')).toBe(false);
    expect(needsInteractiveSudo('sudo --non-interactive kill 1')).toBe(false);
    expect(detectPrivilegeNeed('ssh_exec', { command: 'sudo kill 3647264' })?.command).toBe(
      'sudo kill 3647264',
    );
    expect(detectPrivilegeNeed('ssh_exec', { command: 'sudo -n true' })).toBeNull();
    expect(detectPrivilegeNeed('ssh_exec', { command: 'uname -a' })).toBeNull();
  });

  it('把失败命令升级为交互 sudo', () => {
    expect(toInteractiveSudoCommand('sudo -n kill 1')).toBe('sudo kill 1');
    expect(toInteractiveSudoCommand('kill -TERM 1')).toBe('sudo kill -TERM 1');
    expect(extractToolCommand('process_manage', { action: 'kill', pid: 543923 })).toBe(
      'kill -TERM 543923',
    );
    expect(extractToolCommand('docker_manage', { action: 'restart', name: 'web' })).toBe(
      'docker restart web',
    );
    expect(
      extractToolCommand('docker_manage', { action: 'compose_up', compose_file: 'compose.yml' }),
    ).toBe('docker compose -f compose.yml up -d');
    const need = privilegeNeedFromFailure('ssh_exec', { command: 'sudo -n true' });
    expect(need?.command).toBe('sudo true');
    expect(need?.source).toBe('permission_denied');
  });

  it('识别权限失败输出', () => {
    expect(
      isPrivilegeFailure({
        success: false,
        error: 'sudo: a terminal is required to read the password',
      }),
    ).toBe(true);
    expect(
      isPrivilegeFailure({
        success: true,
        output: 'kill: (3647264): Operation not permitted',
      }),
    ).toBe(true);
    expect(isPrivilegeFailure({ success: false, error: 'command not found' })).toBe(false);
  });
});

describe('privilege marker', () => {
  it('包装命令并用结束标记解析退出码', () => {
    const id = '56d7674e-a8f9';
    const wrapped = wrapPrivilegeCommand('sudo kill 1', id);
    const rid = privilegeMarkerId(id);
    expect(wrapped).toContain('sudo kill 1; echo __ES_DONE_');
    expect(wrapped).toContain(`echo __ES_DONE_${rid}_$?__`);
    expect(wrapped).toContain('set +H');
    expect(wrapped.includes('\x15')).toBe(true);
    expect(wrapped.endsWith('\r')).toBe(true);
    expect(wrapped).not.toMatch(/__ES_DONE_\w+_0__/);

    const noisy = `\x1b[?2004l\r\nsudo kill 1\r\n[sudo] password for u:\r\nkilled\r\n__ES_DONE_${rid}_0__\r\n$ `;
    const parsed = parsePrivilegeMarker(noisy, id);
    expect(parsed?.exitCode).toBe(0);
    expect(stripPrivilegeNoise(parsed!.before)).toContain('[sudo] password for u:');
    expect(stripPrivilegeNoise(parsed!.before)).toContain('killed');
  });

  it('多行 heredoc 不得直接 wrap 进 PTY，须 staging 成一行 sudo', () => {
    const cmd = [
      "sudo tee /data/mysql/my.cnf > /dev/null <<'EOF'",
      '[mysqld]',
      '!includedir /etc/mysql/conf.d/',
      'EOF',
    ].join('\n');
    expect(commandNeedsHistExpandGuard(cmd)).toBe(true);
    expect(() => wrapPrivilegeCommand(cmd, 'req-1')).toThrow(/单行/);
    const copy = stagedCopyCommand('/tmp/easyshell-write-abc', '/data/mysql/my.cnf');
    expect(copy).toBe("sudo cp '/tmp/easyshell-write-abc' '/data/mysql/my.cnf'");
    const wrapped = wrapPrivilegeCommand(copy, 'req-1');
    expect(wrapped).not.toContain('\n');
    expect(wrapped).toContain("sudo cp '/tmp/easyshell-write-abc'");
    expect(wrapped).toContain('set +H');
    expect(stagedScriptCommand('/tmp/easyshell-cmd-abc.sh')).toBe(
      "sudo bash '/tmp/easyshell-cmd-abc.sh'",
    );
    expect(detectPtyCommandFailure('-bash: !includedir: event not found')).toMatch(/历史扩展/);
    expect(detectPtyCommandFailure('Sorry, try again.')).toBeNull();
    expect(detectPtyCommandFailure('sudo: 3 incorrect password attempts')).toMatch(/密码连续错误/);
  });

  it('ssh_write_file 权限失败时给出可见的 sudo tee heredoc', () => {
    const cmd = extractToolCommand('ssh_write_file', {
      path: '/data/mysql/my.cnf',
      content: '[mysqld]\n!includedir /etc/mysql/conf.d/\n',
    });
    expect(cmd).toContain("sudo tee '/data/mysql/my.cnf'");
    expect(cmd).toContain('!includedir /etc/mysql/conf.d/');
    expect(cmd).toContain('\n');
    expect(detectPrivilegeNeed('ssh_write_file', { path: '/x', content: 'a' })).toBeNull();
  });

  it('交接结果转成 ToolResult', () => {
    const skip = privilegeResultToToolResult('sudo id', { action: 'skip' });
    expect(skip.success).toBe(false);
    expect(skip.error).toMatch(/跳过/);

    const ok = privilegeResultToToolResult('sudo id', {
      action: 'run_in_terminal',
      success: true,
      exitCode: 0,
      output: 'uid=0(root)',
    });
    expect(ok.success).toBe(true);
    expect(ok.output).toContain('uid=0(root)');
  });
});
