/**
 * 把需要 sudo 的命令写入中间 Tab PTY，等待结束标记后把输出交回 Agent。
 * 不截取、不保存 sudo 密码。
 *
 * 注入必须是「一行」：sudo 密码提示会把后续已写入 PTY 的字节当成密码。
 * 多行 / heredoc / 含 ! 的命令先经 SFTP 落到 /tmp，终端只执行 sudo cp 或 sudo bash。
 */
import { randomUUID } from 'crypto';
import {
  commandNeedsHistExpandGuard,
  detectPtyCommandFailure,
  parsePrivilegeMarker,
  privilegeMarkerId,
  PTY_RESET_SEQ,
  stagedCopyCommand,
  stagedScriptCommand,
  stripPrivilegeNoise,
  wrapPrivilegeCommand,
  PRIVILEGE_RUN_TIMEOUT_MS,
} from '../../src/safety/privilege';
import { PrivilegeHandoffResult, SSHManager } from '../../src/types';
import { getTerminalStream, hasTerminal, writeTerminal } from './terminal';

let active: { serverId: number; abort: AbortController } | null = null;

function resetPty(serverId: number): void {
  try {
    writeTerminal(serverId, PTY_RESET_SEQ);
  } catch {
    /* ignore */
  }
}

/** 中止当前 PTY 等待，并复位终端，避免卡在 sudo 密码或半截 heredoc。 */
export function abortPrivilegeRun(): void {
  const cur = active;
  if (!cur) return;
  resetPty(cur.serverId);
  cur.abort.abort();
}

async function resolveOneLineCommand(opts: {
  command: string;
  requestId: string;
  sshManager?: SSHManager;
  stageWrite?: { destPath: string; content: string };
}): Promise<{ line: string; error?: string }> {
  const { command, requestId, sshManager, stageWrite } = opts;
  const rid = privilegeMarkerId(requestId) || randomUUID().slice(0, 8);

  if (stageWrite?.destPath && sshManager) {
    const tmp = `/tmp/easyshell-write-${rid}`;
    await sshManager.writeFile(tmp, stageWrite.content);
    return { line: stagedCopyCommand(tmp, stageWrite.destPath) };
  }

  const normalized = command.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\s+$/g, '');
  if (commandNeedsHistExpandGuard(normalized)) {
    if (!sshManager) {
      return {
        line: '',
        error: '该命令含多行或特殊字符，无法安全注入密码提示前的终端。请先连接 SSH。',
      };
    }
    const tmp = `/tmp/easyshell-cmd-${rid}.sh`;
    await sshManager.writeFile(tmp, `#!/bin/bash\nset +H\nset +e\n${normalized}\n`);
    return { line: stagedScriptCommand(tmp) };
  }

  return { line: normalized };
}

export async function runPrivilegedInTerminal(opts: {
  serverId: number;
  command: string;
  requestId: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  sshManager?: SSHManager;
  stageWrite?: { destPath: string; content: string };
}): Promise<PrivilegeHandoffResult> {
  const { serverId, command, requestId } = opts;
  const timeoutMs = opts.timeoutMs ?? PRIVILEGE_RUN_TIMEOUT_MS;

  if (!hasTerminal(serverId)) {
    return {
      action: 'run_in_terminal',
      success: false,
      error: '中间终端未连接。请先打开该服务器的 SSH 终端，再点击「在终端执行」。',
    };
  }

  const stream = getTerminalStream(serverId);
  if (!stream) {
    return {
      action: 'run_in_terminal',
      success: false,
      error: '中间终端会话不可用',
    };
  }

  let line: string;
  try {
    const resolved = await resolveOneLineCommand({
      command,
      requestId,
      sshManager: opts.sshManager,
      stageWrite: opts.stageWrite,
    });
    if (resolved.error) {
      return { action: 'run_in_terminal', success: false, error: resolved.error };
    }
    line = resolved.line;
  } catch (err) {
    return {
      action: 'run_in_terminal',
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const wrapped = wrapPrivilegeCommand(line, requestId);
  const localAbort = new AbortController();
  active = { serverId, abort: localAbort };

  const signal = opts.signal;
  if (signal?.aborted) {
    active = null;
    return {
      action: 'deny',
      success: false,
      error: '用户已中止',
    };
  }

  return new Promise((resolve) => {
    let buffer = '';
    let settled = false;

    const finish = (result: PrivilegeHandoffResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.removeListener('data', onData);
      stream.removeListener('close', onClose);
      stream.removeListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      localAbort.signal.removeEventListener('abort', onAbort);
      if (active?.abort === localAbort) active = null;
      resolve(result);
    };

    const onAbort = () => {
      resetPty(serverId);
      finish({
        action: 'deny',
        success: false,
        error: '用户已中止终端命令',
        output: stripPrivilegeNoise(buffer) || undefined,
      });
    };

    const onData = (d: Buffer | string) => {
      buffer += typeof d === 'string' ? d : d.toString();
      const fail = detectPtyCommandFailure(buffer);
      if (fail) {
        resetPty(serverId);
        finish({
          action: 'run_in_terminal',
          success: false,
          error: fail,
          output: stripPrivilegeNoise(buffer) || undefined,
        });
        return;
      }
      const parsed = parsePrivilegeMarker(buffer, requestId);
      if (!parsed) return;
      const output = stripPrivilegeNoise(parsed.before);
      finish({
        action: 'run_in_terminal',
        success: parsed.exitCode === 0,
        output,
        exitCode: parsed.exitCode,
        error: parsed.exitCode === 0 ? undefined : `终端执行失败 (exit ${parsed.exitCode})`,
      });
    };

    const onClose = () => {
      finish({
        action: 'run_in_terminal',
        success: false,
        error: '终端会话在等待 sudo 命令结束前关闭',
        output: stripPrivilegeNoise(buffer) || undefined,
      });
    };

    const onError = (err: Error) => {
      finish({
        action: 'run_in_terminal',
        success: false,
        error: err.message,
      });
    };

    const timer = setTimeout(() => {
      resetPty(serverId);
      finish({
        action: 'timeout',
        success: false,
        error:
          '等待终端执行超时。请确认已在中间终端输入 sudo 密码，终端停在 shell 提示符，且没有卡在 heredoc。',
        output: stripPrivilegeNoise(buffer) || undefined,
      });
    }, timeoutMs);

    stream.on('data', onData);
    stream.once('close', onClose);
    stream.once('error', onError);
    localAbort.signal.addEventListener('abort', onAbort, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });

    if (!writeTerminal(serverId, wrapped)) {
      finish({
        action: 'run_in_terminal',
        success: false,
        error: '写入终端失败，请确认 SSH 终端仍连接',
      });
    }
  });
}
