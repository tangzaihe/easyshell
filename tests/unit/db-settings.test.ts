import { afterEach, describe, expect, it } from 'vitest';
import { clampEditorMaxFileSizeMB, clampFontSize } from '../../src/types';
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
    expect(database.getAppearance()).toEqual({
      theme: 'dark',
      fontSize: 14,
      terminalFontSize: 13,
    });
    database.setAppearance({ theme: 'light' });
    expect(database.getAppearance().theme).toBe('light');
    database.setAppearance({ theme: 'system', fontSize: 16 });
    expect(database.getAppearance()).toEqual({
      theme: 'system',
      fontSize: 16,
      terminalFontSize: 13,
    });
  });

  it('字体大小会钳制在 12–18', () => {
    const database = db();
    database.setAppearance({ fontSize: 8, terminalFontSize: 40 });
    expect(database.getAppearance()).toEqual({
      theme: 'dark',
      fontSize: 12,
      terminalFontSize: 18,
    });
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

describe('clampEditorMaxFileSizeMB', () => {
  it('非法值回退，越界取端点', () => {
    expect(clampEditorMaxFileSizeMB(undefined)).toBe(10);
    expect(clampEditorMaxFileSizeMB('16')).toBe(16);
    expect(clampEditorMaxFileSizeMB(0)).toBe(1);
    expect(clampEditorMaxFileSizeMB(99)).toBe(32);
  });
});

describe('DatabaseManager transfer settings', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  it('传输设置 round-trip，默认 512MB 不限后缀', () => {
    const f = createTempDb();
    fixtures.push(f.dispose);
    expect(f.db.getTransferStored()).toEqual({
      downloadRoot: '',
      maxFileSizeMB: 512,
      allowedExtensions: [],
    });
    f.db.setTransferStored({
      downloadRoot: 'D:\\ops',
      maxFileSizeMB: 128,
      allowedExtensions: ['jar', 'conf'],
    });
    expect(f.db.getTransferStored()).toEqual({
      downloadRoot: 'D:\\ops',
      maxFileSizeMB: 128,
      allowedExtensions: ['jar', 'conf'],
    });
    f.db.setTransferStored({ maxFileSizeMB: 9000 });
    expect(f.db.getTransferStored().maxFileSizeMB).toBe(4096);
  });

  it('编辑器打开上限 round-trip，默认 10MB，钳制 1–32', () => {
    const f = createTempDb();
    fixtures.push(f.dispose);
    expect(f.db.getEditor()).toEqual({ maxFileSizeMB: 10 });
    f.db.setEditor({ maxFileSizeMB: 16 });
    expect(f.db.getEditor().maxFileSizeMB).toBe(16);
    f.db.setEditor({ maxFileSizeMB: 99 });
    expect(f.db.getEditor().maxFileSizeMB).toBe(32);
    f.db.setEditor({ maxFileSizeMB: 0 });
    expect(f.db.getEditor().maxFileSizeMB).toBe(1);
  });
});

describe('DatabaseManager agent settings', () => {
  const fixtures: Array<() => void> = [];
  afterEach(() => {
    while (fixtures.length) fixtures.pop()?.();
  });

  it('maxIterations round-trip，默认 16，钳制 4–64', () => {
    const f = createTempDb();
    fixtures.push(f.dispose);
    expect(f.db.getAgent()).toEqual({ maxIterations: 16 });
    f.db.setAgent({ maxIterations: 32 });
    expect(f.db.getAgent().maxIterations).toBe(32);
    f.db.setAgent({ maxIterations: 2 });
    expect(f.db.getAgent().maxIterations).toBe(4);
    f.db.setAgent({ maxIterations: 100 });
    expect(f.db.getAgent().maxIterations).toBe(64);
  });
});
