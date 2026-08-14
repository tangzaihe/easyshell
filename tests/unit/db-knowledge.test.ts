import { afterEach, describe, expect, it } from 'vitest';
import { createTempDb, seedServer } from '../helpers/temp-db';

describe('DatabaseManager knowledge', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  function db() {
    const f = createTempDb();
    fixtures.push(f.dispose);
    return f.db;
  }

  it('I-DB-01: cleanOldOpsLogs 保留最近 N 条', () => {
    const database = db();
    const server = seedServer(database);
    for (let i = 0; i < 35; i++) {
      database.addOpsLog(server.id, `log-${i}`, 'test');
    }
    database.cleanOldOpsLogs(server.id, 30);
    const summary = database.getKnowledgeSummary(server.id, 100);
    const opsLines = summary.split('\n').filter((l) => l.startsWith('- log-'));
    expect(opsLines.length).toBe(30);
  });

  it('I-DB-02/03: 注入顺序 备注→画像→近期ops,隐藏 collected_at,限流 10', () => {
    const database = db();
    const server = seedServer(database);
    database.saveUserNotes(server.id, '禁止重启生产');
    database.upsertKnowledge({
      serverId: server.id,
      category: 'profile',
      key: 'os',
      content: 'Ubuntu 22.04',
      source: 'test',
    });
    database.upsertKnowledge({
      serverId: server.id,
      category: 'profile',
      key: 'collected_at',
      content: new Date().toISOString(),
      source: 'test',
    });
    for (let i = 0; i < 15; i++) {
      database.addOpsLog(server.id, `2026-01-01 00:${String(i).padStart(2, '0')} | ssh_exec | ok | cmd${i}`, 'test');
    }

    const text = database.getKnowledgeSummary(server.id, 10);
    expect(text).not.toContain('collected_at');
    expect(text.indexOf('## 用户备注')).toBeLessThan(text.indexOf('## 系统画像'));
    expect(text.indexOf('## 系统画像')).toBeLessThan(text.indexOf('## 近期运维记录'));

    const opsLines = text
      .split('\n')
      .filter((l) => l.startsWith('- ') && l.includes('ssh_exec'));
    expect(opsLines).toHaveLength(10);
    // 旧→新:第一条应小于最后一条的分钟序号
    expect(opsLines[0]).toContain('cmd5');
    expect(opsLines[9]).toContain('cmd14');
  });

  it('服务器密码经 crypto fallback 可回读', () => {
    const database = db();
    const server = seedServer(database);
    const loaded = database.getServerById(server.id)!;
    expect(loaded.password).toBe('secret');
  });
});
