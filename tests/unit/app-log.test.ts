import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAppLogDir, initAppLog, logError, logInfo, resetAppLog } from '../../electron/log/app-log';

describe('app-log 本机诊断日志', () => {
  const dirs: string[] = [];
  afterEach(() => {
    resetAppLog();
    while (dirs.length) {
      const d = dirs.pop();
      if (d) fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function tmp(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyshell-log-'));
    dirs.push(dir);
    return dir;
  }

  it('写入 info/error，并脱敏 token', () => {
    const dir = tmp();
    expect(initAppLog(dir)).toBe(dir);
    expect(getAppLogDir()).toBe(dir);
    logInfo('test', 'hello');
    logError('agent', new Error('api_key=sk-live-secret boom'));
    const text = fs.readFileSync(path.join(dir, 'easyshell.log'), 'utf-8');
    expect(text).toMatch(/\[INFO] test hello/);
    expect(text).toMatch(/\[ERROR] agent/);
    expect(text).toContain('api_key=***');
    expect(text).not.toContain('sk-live-secret');
  });
});
