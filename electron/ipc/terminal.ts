/**
 * Terminal IPC —— SSH PTY 终端
 * 通过 ssh2 shell() 打开交互式终端,数据经 webContents.send 推送
 */
import { BrowserWindow, IpcMain } from 'electron';
import { ClientChannel } from 'ssh2';
import { DatabaseManager } from '../db/manager';
import { SSHConnectionManager, SSHPool } from '../../src/ssh/manager';
import { serverRecordToSSHConfig } from '../util';
import { toUserErrorMessage } from '../../src/errors/user-message';

interface TerminalSession {
  serverId: number;
  conn: SSHConnectionManager;
  stream: ClientChannel;
}

const terminals = new Map<number, TerminalSession>();

export function hasTerminal(serverId: number): boolean {
  return terminals.has(serverId);
}

export function writeTerminal(serverId: number, data: string): boolean {
  const t = terminals.get(serverId);
  if (!t) return false;
  t.stream.write(data);
  return true;
}

export function getTerminalStream(serverId: number): ClientChannel | undefined {
  return terminals.get(serverId)?.stream;
}

export function registerTerminalIpc(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
  pool: SSHPool,
): void {
  ipc.handle(
    'terminal:start',
    async (_e, serverId: number, cols: number, rows: number) => {
      const rec = db.getServerById(serverId);
      if (!rec) throw new Error('服务器不存在');

      killTerminal(serverId);
      try {
        const conn = pool.acquire(serverRecordToSSHConfig(rec));
        await conn.connect();
        const stream = await conn.openShell({ cols, rows });

        const send = (channel: string, ...args: unknown[]) => {
          const win = getWindow();
          if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
        };

        stream.on('data', (d: Buffer) => send('terminal:onData', serverId, d.toString()));
        stream.on('close', () => {
          send('terminal:onExit', serverId, 0);
          terminals.delete(serverId);
        });
        stream.on('error', (err: Error) =>
          send('terminal:onExit', serverId, -1, toUserErrorMessage(err, 'ssh')),
        );

        terminals.set(serverId, { serverId, conn, stream });
        return { ok: true };
      } catch (err) {
        throw new Error(toUserErrorMessage(err, 'ssh'));
      }
    },
  );

  ipc.handle('terminal:input', (_e, serverId: number, data: string) => {
    const t = terminals.get(serverId);
    if (t) t.stream.write(data);
    return { ok: true };
  });

  ipc.handle('terminal:resize', (_e, serverId: number, cols: number, rows: number) => {
    const t = terminals.get(serverId);
    if (t) {
      try {
        t.stream.setWindow(rows, cols, 0, 0);
      } catch {
        /* ignore */
      }
    }
    return { ok: true };
  });

  ipc.handle('terminal:kill', (_e, serverId: number) => {
    killTerminal(serverId);
    return { ok: true };
  });

  ipc.handle('terminal:killAll', () => {
    for (const id of [...terminals.keys()]) killTerminal(id);
    return { ok: true };
  });
}

function killTerminal(serverId: number): void {
  const t = terminals.get(serverId);
  if (!t) return;
  try {
    t.stream.end();
  } catch {
    /* ignore */
  }
  t.conn.disconnect();
  terminals.delete(serverId);
}
