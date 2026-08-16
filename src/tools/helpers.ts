/**
 * 工具层共用：SSH 解析、POSIX 转义、按退出码生成 ToolResult
 */
import { SSHManager, ToolContext, ToolResult } from '../types';

export function resolveSSHManager(context: ToolContext): SSHManager {
  const mgr = context.sshManager;
  if (!mgr) {
    throw new Error('当前没有可用的 SSH 连接,请先选择服务器');
  }
  return mgr;
}

export function num(v: unknown, fallback?: number): number | undefined {
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  return Number.isNaN(n) ? fallback : n;
}

/** 限制日志行数，避免模型一次拉过大输出 */
export function clampLines(v: unknown, fallback = 100, max = 500): number {
  const n = num(v, fallback) ?? fallback;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

/** POSIX 单引号转义，防止参数拼进远程 shell */
export function posixSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function formatExecOutput(r: { stdout: string; stderr: string }): string {
  return [r.stdout, r.stderr].filter(Boolean).join('\n').trim() || '(无输出)';
}

/**
 * 将 SSH exec 结果映射为 ToolResult。
 * 默认 0 与 141(管道 SIGPIPE，如 ps|head) 视为成功。
 */
export function resultFromExec(
  r: { code: number; stdout: string; stderr: string },
  opts?: { okCodes?: number[] },
): ToolResult {
  const output = formatExecOutput(r);
  const okCodes = opts?.okCodes ?? [0, 141];
  if (okCodes.includes(r.code)) {
    return { success: true, output, data: r };
  }
  return {
    success: false,
    output,
    error: `命令退出码 ${r.code}`,
    data: r,
  };
}
