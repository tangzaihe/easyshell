import { afterEach, describe, expect, it } from 'vitest';
import { createTempDb } from '../helpers/temp-db';

describe('DatabaseManager appearance + safety', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  function db() {
    const f = createTempDb();
    fixtures.push(f.dispose);
    return f.db;
  }

  it('外观设置 round-trip，默认深色', () => {
    const database = db();
    expect(database.getAppearance()).toEqual({ theme: 'dark', fontSize: 14 });
    database.setAppearance({ theme: 'light' });
    expect(database.getAppearance().theme).toBe('light');
    database.setAppearance({ theme: 'system', fontSize: 16 });
    expect(database.getAppearance()).toEqual({ theme: 'system', fontSize: 16 });
  });

  it('安全策略 round-trip', () => {
    const database = db();
    expect(database.getSafetyPolicy()).toEqual({ userRules: [], disabledConfirmIds: [] });
    const saved = database.saveSafetyPolicy({
      disabledConfirmIds: ['confirm.rm'],
      userRules: [
        {
          id: 'user.deny.drop',
          level: 'deny',
          tools: ['ssh_exec'],
          pattern: String.raw`drop\s+database`,
          reason: '禁止删库',
          source: 'user',
        },
      ],
    });
    expect(saved.disabledConfirmIds).toEqual(['confirm.rm']);
    expect(saved.userRules).toHaveLength(1);
    expect(saved.userRules[0].id).toBe('user.deny.drop');
    expect(database.getSafetyPolicy().userRules[0].pattern).toMatch(/drop/);
  });
});
