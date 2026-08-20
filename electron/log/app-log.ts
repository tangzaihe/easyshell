/**
 * 本机诊断日志（不上报、不统计用量）。
 * 熟人装上后报错时，可打开 userData/logs 把 easyshell.log 发回来。
 */
import * as fs from 'fs';
import * as path from 'path';

const MAX_BYTES = 2 * 1024 * 1024;
const FILE_NAME = 'easyshell.log';

let logDir: string | null = null;
let logFile: string | null = null;

export function initAppLog(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  logDir = dir;
  logFile = path.join(dir, FILE_NAME);
  rotateIfNeeded(logFile);
  append('INFO', 'app', `log file ${logFile}`);
  return dir;
}

export function getAppLogDir(): string | null {
  return logDir;
}

/** 单测用：清掉模块级路径，避免写到已删除的临时目录 */
export function resetAppLog(): void {
  logDir = null;
  logFile = null;
}

export function logInfo(scope: string, message: string): void {
  append('INFO', scope, message);
}

export function logError(scope: string, err: unknown): void {
  const text =
    err instanceof Error
      ? `${err.message}${err.stack ? `\n${err.stack}` : ''}`
      : String(err ?? '');
  append('ERROR', scope, text);
}

function rotateIfNeeded(file: string): void {
  try {
    if (!fs.existsSync(file)) return;
    const st = fs.statSync(file);
    if (st.size < MAX_BYTES) return;
    const bak = `${file}.1`;
    if (fs.existsSync(bak)) fs.unlinkSync(bak);
    fs.renameSync(file, bak);
  } catch {
    /* 轮转失败不影响主流程 */
  }
}

function append(level: string, scope: string, message: string): void {
  if (!logFile) return;
  try {
    rotateIfNeeded(logFile);
    const line = `${new Date().toISOString()} [${level}] ${scope} ${sanitize(message)}\n`;
    fs.appendFileSync(logFile, line, 'utf-8');
  } catch {
    /* 写日志失败时静默 */
  }
}

/** 避免把密码 / token 写进日志 */
function sanitize(text: string): string {
  return text
    .replace(/(api[_-]?key|password|passphrase|token|secret)\s*[:=]\s*\S+/gi, '$1=***')
    .replace(/Bearer\s+\S+/gi, 'Bearer ***');
}
