/**
 * Server IPC —— 服务器 CRUD + 远程文件操作 + 备注 + 知识档案
 */
import { BrowserWindow, IpcMain } from 'electron';
import { DatabaseManager, ServerInput } from '../db/manager';
import { SSHPool } from '../../src/ssh/manager';
import { serverRecordToSSHConfig } from '../util';
import { ensureServerProfile } from '../memory/profile-collector';
import { editorFileCheck } from '../../src/ssh/editor-file';
import { toUserErrorMessage } from '../../src/errors/user-message';

export function registerServerIpc(
  ipc: IpcMain,
  _getWindow: () => BrowserWindow | null,
  db: DatabaseManager,
  pool: SSHPool,
): void {
  ipc.handle('server:list', () => db.listServers());

  ipc.handle('server:get', (_e, name: string) => db.getServer(name));

  ipc.handle('server:create', (_e, data: ServerInput) => db.insertServer(data));

  ipc.handle('server:update', (_e, name: string, data: Partial<ServerInput>) => {
    const rec = db.getServer(name);
    if (rec) {
      pool.release(serverRecordToSSHConfig(rec));
    }
    db.updateServer(name, data);
    return db.getServer(name);
  });

  ipc.handle('server:delete', (_e, name: string) => {
    const rec = db.getServer(name);
    if (rec) {
      pool.release(serverRecordToSSHConfig(rec));
    }
    db.deleteServer(name);
    return { ok: true };
  });

  ipc.handle('server:test', async (_e, name: string) => {
    const rec = db.getServer(name);
    if (!rec) return { success: false, error: '服务器不存在' };
    const conn = pool.acquire(serverRecordToSSHConfig(rec));
    try {
      await conn.connect();
      // 连接成功后异步刷新画像(不阻塞测试结果)
      void ensureServerProfile(db, rec.id, conn);
      return { success: true, message: `连接成功 (${rec.host}:${rec.port})` };
    } catch (err) {
      return { success: false, error: toUserErrorMessage(err, 'ssh') };
    }
  });

  ipc.handle('server:fsIdentity', async (_e, name: string) => {
    const rec = requireServer(db, name);
    const conn = pool.acquire(serverRecordToSSHConfig(rec));
    await conn.connect();
    return conn.getFsIdentity();
  });

  ipc.handle('server:listDir', async (_e, name: string, remotePath: string) => {
    const rec = requireServer(db, name);
    const conn = pool.acquire(serverRecordToSSHConfig(rec));
    await conn.connect();
    return conn.listDir(remotePath);
  });

  ipc.handle('server:readFile', async (_e, name: string, remotePath: string) => {
    const rec = requireServer(db, name);
    const conn = pool.acquire(serverRecordToSSHConfig(rec));
    await conn.connect();
    const st = await conn.stat(remotePath);
    if (!st) throw new Error('文件不存在');
    if (st.isDirectory) throw new Error('不能在编辑器中打开目录');
    const maxBytes = db.getEditor().maxFileSizeMB * 1024 * 1024;
    const block = editorFileCheck(remotePath, st.size, maxBytes);
    if (block.blocked) {
      throw new Error(block.message);
    }
    return conn.readFile(remotePath);
  });

  ipc.handle(
    'server:writeFile',
    async (_e, name: string, remotePath: string, content: string) => {
      const rec = requireServer(db, name);
      const conn = pool.acquire(serverRecordToSSHConfig(rec));
      await conn.connect();
      await conn.writeFile(remotePath, content);
      return { success: true };
    },
  );

  ipc.handle('server:getNotes', (_e, serverId: number) => db.getUserNotes(serverId));

  ipc.handle('server:saveNotes', (_e, serverId: number, content: string) => {
    db.saveUserNotes(serverId, content);
    return { ok: true };
  });

  ipc.handle('server:getKnowledge', (_e, serverId: number) =>
    db.getKnowledgeSummary(serverId),
  );

  ipc.handle('server:getProfile', (_e, serverId: number) => db.getProfile(serverId));
}

function requireServer(db: DatabaseManager, name: string) {
  const rec = db.getServer(name);
  if (!rec) throw new Error(`服务器 ${name} 不存在`);
  return rec;
}
