import { afterEach, describe, expect, it } from 'vitest';
import {
  ensureServerProfile,
  isProfileStale,
  upsertProfileFromSysInfo,
} from '../../electron/memory/profile-collector';
import { MockSSHManager } from '../helpers/mock-ssh';
import { createTempDb, seedServer } from '../helpers/temp-db';

describe('profile-collector', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  function db() {
    const f = createTempDb();
    fixtures.push(f.dispose);
    return f.db;
  }

  it('U-PF-01: 无 profile 视为过期', () => {
    const database = db();
    const server = seedServer(database);
    expect(isProfileStale(database, server.id)).toBe(true);
  });

  it('U-PF-02/03: collected_at TTL', () => {
    const database = db();
    const server = seedServer(database);
    database.upsertKnowledge({
      serverId: server.id,
      category: 'profile',
      key: 'os',
      content: 'Linux',
      source: 'test',
    });
    database.upsertKnowledge({
      serverId: server.id,
      category: 'profile',
      key: 'collected_at',
      content: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      source: 'test',
    });
    expect(isProfileStale(database, server.id)).toBe(false);

    database.upsertKnowledge({
      serverId: server.id,
      category: 'profile',
      key: 'collected_at',
      content: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      source: 'test',
    });
    expect(isProfileStale(database, server.id)).toBe(true);
  });

  it('U-PF-04: 解析 sys_info all 分段写入', () => {
    const database = db();
    const server = seedServer(database);
    upsertProfileFromSysInfo(
      database,
      server.id,
      { category: 'all' },
      {
        success: true,
        output: [
          '## os',
          'NAME="CentOS Linux"',
          'VERSION="7"',
          '## cpu',
          '8',
          '## memory',
          '15G',
          '## disk',
          '100G 40%',
        ].join('\n'),
      },
    );
    expect(database.getProfile(server.id)).toMatch(/os:/);
    expect(database.getKnowledgeContent(server.id, 'profile', 'collected_at')).toBeTruthy();
  });

  it('U-PF-05: 单类 category 只更新对应字段', () => {
    const database = db();
    const server = seedServer(database);
    upsertProfileFromSysInfo(
      database,
      server.id,
      { category: 'memory' },
      { success: true, output: 'Mem: 16G' },
    );
    expect(database.getKnowledgeContent(server.id, 'profile', 'memory')).toContain('16G');
    expect(database.getKnowledgeContent(server.id, 'profile', 'os')).toBeUndefined();
  });

  it('U-PF-06: 失败不写库', () => {
    const database = db();
    const server = seedServer(database);
    upsertProfileFromSysInfo(
      database,
      server.id,
      { category: 'all' },
      { success: false, error: 'boom' },
    );
    expect(database.hasProfile(server.id)).toBe(false);
  });

  it('I-DB-04: ensureServerProfile mock SSH 采集且未过期不重复 exec', async () => {
    const database = db();
    const server = seedServer(database);
    const ssh = new MockSSHManager({
      execMap: {
        'os-release': { stdout: 'NAME="Ubuntu"' },
        nproc: { stdout: '4' },
        'free -h': { stdout: '8G' },
        'df -h': { stdout: '50G 20%' },
      },
    });

    const first = await ensureServerProfile(database, server.id, ssh);
    expect(first).toBe(true);
    expect(database.hasProfile(server.id)).toBe(true);
    const execAfterFirst = ssh.execCalls.length;

    const second = await ensureServerProfile(database, server.id, ssh);
    expect(second).toBe(false);
    expect(ssh.execCalls.length).toBe(execAfterFirst);
  });
});
