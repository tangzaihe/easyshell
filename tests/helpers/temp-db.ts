/**
 * 临时 SQLite —— DatabaseManager 集成测试夹具
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseManager } from '../../electron/db/manager';

export function createTempDb(): { db: DatabaseManager; dbPath: string; dispose: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyshell-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new DatabaseManager(dbPath);
  const dispose = () => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  };
  return { db, dbPath, dispose };
}

export function seedServer(
  db: DatabaseManager,
  overrides: Partial<{
    name: string;
    host: string;
    port: number;
    username: string;
  }> = {},
) {
  return db.insertServer({
    name: overrides.name ?? 'test-server',
    host: overrides.host ?? '127.0.0.1',
    port: overrides.port ?? 22,
    username: overrides.username ?? 'root',
    authType: 'password',
    password: 'secret',
  });
}
