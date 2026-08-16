/**
 * sudo / 提权交接：非交互 SSH 无法输入密码时，改走中间 Tab PTY。
 * 密码只在终端里由用户输入，不回传到 Agent / 不落库。
 */
import {
  PrivilegeAction,
  PrivilegeHandoffRequest,
  PrivilegeHandoffResult,
  PrivilegeSource,
  ToolResult,
} from '../types';

export type { PrivilegeAction, PrivilegeHandoffRequest, PrivilegeHandoffResult, PrivilegeSource };

export const PRIVILEGE_MARKER_PREFIX = '__ES_DONE_';
/** 等待用户点击「在终端执行」 */
export const PRIVILEGE_USER_TIMEOUT_MS = 120_000;
/** 注入后等待命令结束（含输入 sudo 密码） */
export const PRIVILEGE_RUN_TIMEOUT_MS = 180_000;
/** 整段交接安全上限（点击 + 执行） */
export const PRIVILEGE_TOTAL_TIMEOUT_MS = 360_000;

export interface PrivilegeNeed {
  needed: true;
  command: string;
  reason: string;
  source: PrivilegeSource;
}

const SUDO_FAIL_RE =
  /a terminal is required to read the password|a password is required|sudo:\s*(?:sorry|not allowed)/i;
const PERM_FAIL_RE = /permission denied|operation not permitted/i;

export function privilegeMarkerId(requestId: string): string {
  const compact = requestId.replace(/[^a-zA-Z0-9]/g, '');
  return (compact || 'handoff').slice(0, 12);
}

export function commandHasSudo(command: string): boolean {
  return /\bsudo\b/i.test(command);
}

/** sudo -n / --non-interactive：先走非交互 exec，失败再升级为交互 sudo */
export function isNonInteractiveSudo(command: string): boolean {
  if (!commandHasSudo(command)) return false;
  return /(?:^|\s)-n\b/.test(command) || /--non-interactive\b/i.test(command);
}

export function needsInteractiveSudo(command: string): boolean {
  return commandHasSudo(command) && !isNonInteractiveSudo(command);
}

/** 去掉 sudo -n，或给普通命令加上 sudo。禁止把换行压成空格（会毁掉 heredoc / 配置正文）。 */
export function toInteractiveSudoCommand(command: string): string {
  let s = command.replace(/^\s+|\s+$/g, '');
  if (!s) return s;
  if (commandHasSudo(s)) {
    s = s.replace(/\bsudo\s+--non-interactive\b/gi, 'sudo');
    s = s.replace(/\bsudo\s+-n\b/gi, 'sudo');
    return s;
  }
  return `sudo ${s}`;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function pickHeredocDelimiter(content: string): string {
  let delim = 'EASYSHELL_EOF';
  let n = 0;
  while (content.includes(delim)) {
    n += 1;
    delim = `EASYSHELL_EOF_${n}`;
  }
  return delim;
}

/**
 * 把「写文件」变成用户在终端里能看见的真实命令。
 * 保留换行与配置正文（含 !includedir），不用 base64 隐藏内容。
 */
export function buildPrivilegedWriteCommand(path: string, content: string): string {
  const delim = pickHeredocDelimiter(content);
  return `sudo tee ${shellSingleQuote(path)} > /dev/null <<'${delim}'\n${content}\n${delim}`;
}

/** 含 ! / heredoc / 多行时，交互 bash 必须先关掉历史扩展，否则会改写用户命令。 */
export function commandNeedsHistExpandGuard(command: string): boolean {
  return command.includes('!') || /<</.test(command) || /\n/.test(command);
}

/** 把将下发到 PTY 的文本转成以 CR 提交的行，绝不把换行替换成空格。 */
export function toPtyLines(script: string): string {
  return script.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r');
}

/**
 * 命令卡 / 插入终端：用户看到的就是将要执行的正文。
 * 含 ! 或 heredoc 时先发 `set +H`（可见），再发原命令。
 */
export function toPtySubmitInput(command: string, opts?: { submit?: boolean }): string {
  const submit = opts?.submit !== false;
  const normalized = command.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\s+$/g, '');
  if (!submit) return normalized;
  const script = commandNeedsHistExpandGuard(normalized) ? `set +H\n${normalized}` : normalized;
  return `\x15${toPtyLines(script)}\r`;
}

export function extractToolCommand(
  tool: string,
  args: Record<string, unknown>,
): string | undefined {
  if (tool === 'ssh_exec') {
    const c = String(args.command ?? '').replace(/^\s+|\s+$/g, '');
    return c || undefined;
  }
  if (tool === 'ssh_write_file') {
    const filePath = String(args.path ?? '').trim();
    if (!filePath) return undefined;
    return buildPrivilegedWriteCommand(filePath, String(args.content ?? ''));
  }
  if (tool === 'process_manage' && String(args.action ?? '') === 'kill') {
    const pid = Number(args.pid);
    if (!Number.isFinite(pid) || pid <= 0) return undefined;
    const signal = String(args.signal ?? 'TERM').replace(/[^A-Za-z0-9]/g, '') || 'TERM';
    return `kill -${signal} ${pid}`;
  }
  if (tool === 'service_manage') {
    const action = String(args.action ?? '');
    const service = String(args.service ?? '').trim();
    if (!service) return undefined;
    if (!['start', 'stop', 'restart', 'enable', 'disable'].includes(action)) return undefined;
    return `systemctl ${action} ${service}`;
  }
  if (tool === 'docker_manage') {
    const action = String(args.action ?? '');
    if (action === 'restart') {
      const name = String(args.name ?? '').trim();
      if (!name) return undefined;
      return `docker restart ${name}`;
    }
    if (action === 'compose_up' || action === 'compose_down') {
      const file = String(args.compose_file ?? '').trim();
      const verb = action === 'compose_up' ? 'up -d' : 'down';
      return file ? `docker compose -f ${file} ${verb}` : `docker compose ${verb}`;
    }
  }
  return undefined;
}

export function detectPrivilegeNeed(
  tool: string,
  args: Record<string, unknown>,
): PrivilegeNeed | null {
  // 写文件先走 SFTP；权限失败再按原文 sudo tee，避免一上来就把配置拍进终端
  if (tool === 'ssh_write_file') return null;
  const command = extractToolCommand(tool, args);
  if (!command) return null;
  if (!needsInteractiveSudo(command)) return null;
  return {
    needed: true,
    command: toInteractiveSudoCommand(command),
    reason: '该命令需要 sudo。非交互 SSH 无法输入密码，请在中间终端执行。',
    source: 'sudo',
  };
}

export function isPrivilegeFailure(result: ToolResult): boolean {
  const text = `${result.error ?? ''}\n${result.output ?? ''}`;
  if (SUDO_FAIL_RE.test(text)) return true;
  if (PERM_FAIL_RE.test(text)) return true;
  return false;
}

export function privilegeNeedFromFailure(
  tool: string,
  args: Record<string, unknown>,
): PrivilegeNeed | null {
  const command = extractToolCommand(tool, args);
  if (!command) return null;
  return {
    needed: true,
    command: toInteractiveSudoCommand(command),
    reason: '上次执行因权限不足失败。需要 sudo，请在中间终端输入密码后执行。',
    source: 'permission_denied',
  };
}

export function wrapPrivilegeCommand(command: string, requestId: string): string {
  const rid = privilegeMarkerId(requestId);
  const marker = `echo ${PRIVILEGE_MARKER_PREFIX}${rid}_$?__`;
  // 必须是一行：sudo 密码提示会把后续已注入的字节当成密码。多行命令由 runner 先 staging。
  const body = command.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\s+$/g, '');
  if (/\n/.test(body)) {
    throw new Error('privilege wrap 只接受单行命令，多行必须先写入 /tmp 再 sudo');
  }
  return `\x03\x15set +H; ${body}; ${marker}\r`;
}

/** 清掉半截 heredoc / sudo 密码提示，避免终端卡在二次输入。 */
export const PTY_RESET_SEQ = '\x03\x03\x04\x15';

export function stagedCopyCommand(tmpPath: string, destPath: string): string {
  return `sudo cp ${shellSingleQuote(tmpPath)} ${shellSingleQuote(destPath)}`;
}

export function stagedScriptCommand(scriptPath: string): string {
  return `sudo bash ${shellSingleQuote(scriptPath)}`;
}

const PTY_HISTORY_EXPAND_RE = /event not found/i;
const PTY_HEREDOC_RE = /here-document|unexpected EOF|syntax error/i;
const PTY_SUDO_REJECT_RE = /sudo: \d+ incorrect password attempts/i;

/** 注入后终端已明确失败时立刻结束等待，不要再空转到超时。 */
export function detectPtyCommandFailure(buffer: string): string | null {
  const text = buffer.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  if (PTY_HISTORY_EXPAND_RE.test(text)) {
    return '终端命令被 bash 历史扩展打断（例如配置里的 !includedir）。命令没有按原样执行，已停止等待。';
  }
  if (PTY_HEREDOC_RE.test(text)) {
    return '终端命令语法失败（heredoc/引号被破坏）。命令没有按原样执行，已停止等待。';
  }
  if (PTY_SUDO_REJECT_RE.test(text)) {
    return 'sudo 密码连续错误，已停止等待。请在提示符下确认终端空闲后重试。';
  }
  return null;
}

export function parsePrivilegeMarker(
  buffer: string,
  requestId: string,
): { exitCode: number; before: string } | null {
  const rid = privilegeMarkerId(requestId);
  const re = new RegExp(`${PRIVILEGE_MARKER_PREFIX}${rid}_(\\d+)__`);
  const m = re.exec(buffer);
  if (!m || m.index === undefined) return null;
  return {
    exitCode: Number(m[1]),
    before: buffer.slice(0, m.index),
  };
}

/** 去掉注入命令回显与尾部提示符，保留 sudo 提示与命令输出 */
export function stripPrivilegeNoise(before: string): string {
  return before
    .replace(/\r/g, '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .trim();
}

export function formatPrivilegeUnavailable(command: string): ToolResult {
  return {
    success: false,
    error: `该命令需要 sudo 交互式终端，当前无法弹出授权。请手动在终端执行:\n${command}`,
    data: { privilegeRequired: true, command },
  };
}

export function privilegeResultToToolResult(
  command: string,
  result: PrivilegeHandoffResult,
): ToolResult {
  if (result.action === 'skip') {
    return {
      success: false,
      error: `用户跳过了需要 sudo 的命令，未执行:\n${command}`,
      data: { privilege: 'skipped', command },
    };
  }
  if (result.action === 'deny') {
    return {
      success: false,
      error: `用户拒绝了需要 sudo 的命令，未执行:\n${command}`,
      data: { privilege: 'denied', command },
    };
  }
  if (result.action === 'timeout' && result.exitCode === undefined) {
    return {
      success: false,
      error: result.error || '等待授权超时：请在中间终端执行该 sudo 命令',
      data: { privilege: 'timeout', command },
    };
  }

  const output = (result.output ?? '').trim();
  const code = result.exitCode ?? (result.success ? 0 : 1);
  if (code === 0) {
    return {
      success: true,
      output: output || '(无输出)',
      data: { privilege: 'ran', exitCode: code, command },
    };
  }
  return {
    success: false,
    output: output || undefined,
    error: result.error || `终端执行失败 (exit ${code})`,
    data: { privilege: 'ran', exitCode: code, command },
  };
}

export function waitForPrivilege(
  handler: (req: PrivilegeHandoffRequest) => Promise<PrivilegeHandoffResult>,
  req: PrivilegeHandoffRequest,
  timeoutMs = PRIVILEGE_TOTAL_TIMEOUT_MS,
): Promise<PrivilegeHandoffResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: PrivilegeHandoffResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ action: 'timeout', success: false, error: '等待 sudo 授权超时' }),
      timeoutMs,
    );
    handler(req)
      .then((result) => {
        clearTimeout(timer);
        finish(result);
      })
      .catch((err) => {
        clearTimeout(timer);
        finish({
          action: 'deny',
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  });
}
