/**
 * 把需要 sudo 的命令写入中间 Tab PTY，等待结束标记后把输出交回 Agent。
 * 不截取、不保存 sudo 密码。
 */
import {
  parsePrivilegeMarker,
  stripPrivilegeNoise,
  wrapPrivilegeCommand,
  PRIVILEGE_RUN_TIMEOUT_MS,
} from '../../src/safety/privilege';
import { PrivilegeHandoffResult } from '../../src/types';
import { getTerminalStream, hasTerminal, writeTerminal } from './terminal';

export async function runPrivilegedInTerminal(opts: {
  serverId: number;
  command: string;
  requestId: string;
  timeoutMs?: number;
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

  const wrapped = wrapPrivilegeCommand(command, requestId);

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
      resolve(result);
    };

    const onData = (d: Buffer | string) => {
      buffer += typeof d === 'string' ? d : d.toString();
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
      finish({
        action: 'timeout',
        success: false,
        error: '等待终端执行超时。请确认已在中间终端输入 sudo 密码，且停在 shell 提示符。',
        output: stripPrivilegeNoise(buffer) || undefined,
      });
    }, timeoutMs);

    stream.on('data', onData);
    stream.once('close', onClose);
    stream.once('error', onError);

    if (!writeTerminal(serverId, wrapped)) {
      finish({
        action: 'run_in_terminal',
        success: false,
        error: '写入终端失败，请确认 SSH 终端仍连接',
      });
    }
  });
}
