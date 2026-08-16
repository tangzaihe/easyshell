/**
 * 运维记忆摘要 —— 将工具调用确定性压缩为一行 ops_log(脱敏、限长)
 */
import { ToolResult } from '../../src/types';

/** 写入 ops_log 的工具白名单(读多写少的纯下载/读文件不归档) */
export const OPS_LOG_TOOLS = new Set([
  'ssh_exec',
  'ssh_upload',
  'ssh_write_file',
  'sys_info',
  'service_manage',
  'log_analyze',
  'mem_check',
  'network_trace',
  'process_manage',
  'docker_manage',
]);

const SUMMARY_MAX = 80;
const SENSITIVE =
  /(password\s*[=:]\s*\S+|passwd\s+|--password\s+\S+|Bearer\s+\S+|api[_-]?key\s*[=:]\s*\S+|BEGIN\s+(RSA\s+)?PRIVATE\s+KEY|AKIA[0-9A-Z]{16})/gi;

export interface OpsSummaryInput {
  tool: string;
  args: Record<string, unknown>;
  result: ToolResult;
  sessionId?: string;
}

/** 是否应写入服务器运维记忆 */
export function shouldArchiveOps(tool: string): boolean {
  return OPS_LOG_TOOLS.has(tool);
}

/** 生成单行运维记忆文本 */
export function summarizeOpsEvent(input: OpsSummaryInput): string {
  const status = input.result.success ? 'ok' : 'fail';
  const detail = redact(buildDetail(input.tool, input.args, input.result));
  const summary = clip(detail, SUMMARY_MAX);
  const session = input.sessionId ? ` | sess:${input.sessionId.slice(0, 8)}` : '';
  const now = formatLocalTime(new Date());
  return `${now} | ${input.tool} | ${status} | ${summary}${session}`;
}

function buildDetail(tool: string, args: Record<string, unknown>, result: ToolResult): string {
  if (!result.success && result.error) {
    return result.error;
  }
  switch (tool) {
    case 'ssh_exec':
      return str(args.command) || fallbackOutput(result);
    case 'ssh_upload':
      return `${str(args.attachment_id) || str(args.local_path)} → ${str(args.remote_path)}`.trim();
    case 'ssh_write_file':
      return `写入 ${str(args.path)}`;
    case 'sys_info':
      return `采集 ${str(args.category) || 'os'}`;
    case 'service_manage':
      return `${str(args.action)} ${str(args.service) || str(args.name)}`.trim() || fallbackOutput(result);
    case 'log_analyze':
      return `${str(args.mode) || 'tail'} ${str(args.log_path)}`.trim();
    case 'mem_check':
      return `target=${str(args.target) || 'system'}`;
    case 'network_trace':
      return `${str(args.target) || 'connections'} ${str(args.host)}`.trim();
    case 'process_manage':
      return `${str(args.action)} ${str(args.pid) || str(args.name) || ''}`.trim() || fallbackOutput(result);
    case 'docker_manage':
      return `${str(args.action)} ${str(args.name) || str(args.compose_file) || ''}`.trim() || fallbackOutput(result);
    default:
      return fallbackOutput(result);
  }
}

function fallbackOutput(result: ToolResult): string {
  if (!result.success) return result.error || '失败';
  return (result.output || '').replace(/\s+/g, ' ').trim() || '成功';
}

export function redact(text: string): string {
  return text.replace(SENSITIVE, '[redacted]');
}

function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one || '(无摘要)';
  return `${one.slice(0, max)}…`;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function formatLocalTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
