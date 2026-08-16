import { describe, expect, it } from 'vitest';
import {
  redact,
  shouldArchiveOps,
  summarizeOpsEvent,
} from '../../electron/memory/ops-summarizer';

describe('ops-summarizer', () => {
  it('U-OPS-01: ssh_exec 应归档', () => {
    expect(shouldArchiveOps('ssh_exec')).toBe(true);
  });

  it('U-OPS-02: 纯读工具不归档', () => {
    expect(shouldArchiveOps('ssh_read_file')).toBe(false);
    expect(shouldArchiveOps('ssh_download')).toBe(false);
  });

  it('U-OPS-03: ssh_exec 成功摘要结构化', () => {
    const line = summarizeOpsEvent({
      tool: 'ssh_exec',
      args: { command: 'df -h' },
      result: { success: true, output: 'Filesystem ...' },
      sessionId: 'abcdefgh-1234',
    });
    expect(line).toMatch(/ssh_exec \| ok \| df -h/);
    expect(line).toContain('sess:abcdefgh');
  });

  it('U-OPS-04: service_manage 摘要含动作与服务名', () => {
    const line = summarizeOpsEvent({
      tool: 'service_manage',
      args: { action: 'restart', service: 'nginx' },
      result: { success: true, output: 'ok' },
    });
    expect(line).toMatch(/service_manage \| ok \| restart nginx/);
  });

  it('docker_manage 应归档且摘要含 action', () => {
    expect(shouldArchiveOps('docker_manage')).toBe(true);
    const line = summarizeOpsEvent({
      tool: 'docker_manage',
      args: { action: 'restart', name: 'web' },
      result: { success: true, output: 'ok' },
    });
    expect(line).toMatch(/docker_manage \| ok \| restart web/);
  });

  it('U-OPS-05: 脱敏 password', () => {
    const line = summarizeOpsEvent({
      tool: 'ssh_exec',
      args: { command: 'mysql -p password=secret123 -e "select 1"' },
      result: { success: true, output: 'ok' },
    });
    expect(line).toContain('[redacted]');
    expect(line).not.toContain('secret123');
  });

  it('U-OPS-06: 超长摘要截断', () => {
    const cmd = 'x'.repeat(120);
    const line = summarizeOpsEvent({
      tool: 'ssh_exec',
      args: { command: cmd },
      result: { success: true, output: 'ok' },
    });
    expect(line).toContain('…');
    expect(line.length).toBeLessThan(200);
  });

  it('U-OPS-07: 失败走 fail + error', () => {
    const line = summarizeOpsEvent({
      tool: 'ssh_exec',
      args: { command: 'false' },
      result: { success: false, error: 'exit 1' },
    });
    expect(line).toMatch(/ssh_exec \| fail \| exit 1/);
  });

  it('redact 直接替换敏感片段', () => {
    expect(redact('token Bearer abc.def.ghi')).toContain('[redacted]');
  });
});
