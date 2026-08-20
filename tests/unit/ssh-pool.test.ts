import { describe, expect, it } from 'vitest';
import { SSHConfig } from '../../src/types';
import { SSHPool } from '../../src/ssh/manager';

function cfg(overrides: Partial<SSHConfig> = {}): SSHConfig {
  return {
    host: '192.168.1.10',
    port: 22,
    username: 'root',
    password: 'old-secret',
    ...overrides,
  };
}

describe('SSHPool 凭据一致性', () => {
  it('同一 host:port:user 且凭据不变时复用连接对象', () => {
    const pool = new SSHPool();
    const a = pool.acquire(cfg());
    const b = pool.acquire(cfg());
    expect(a).toBe(b);
    expect(pool.size()).toBe(1);
    pool.closeAll();
  });

  it('改密码后不再复用旧连接', () => {
    const pool = new SSHPool();
    const oldConn = pool.acquire(cfg({ password: 'old-secret' }));
    const fresh = pool.acquire(cfg({ password: 'new-secret' }));
    expect(fresh).not.toBe(oldConn);
    expect(fresh.getConfig().password).toBe('new-secret');
    expect(pool.size()).toBe(1);
    pool.closeAll();
  });

  it('改私钥后重建连接', () => {
    const pool = new SSHPool();
    const a = pool.acquire(cfg({ password: undefined, privateKey: 'KEY-A' }));
    const b = pool.acquire(cfg({ password: undefined, privateKey: 'KEY-B' }));
    expect(b).not.toBe(a);
    expect(b.getConfig().privateKey).toBe('KEY-B');
    expect(pool.size()).toBe(1);
    pool.closeAll();
  });

  it('release 后再次 acquire 是新实例', () => {
    const pool = new SSHPool();
    const first = pool.acquire(cfg());
    pool.release(cfg());
    expect(pool.size()).toBe(0);
    const second = pool.acquire(cfg());
    expect(second).not.toBe(first);
    pool.closeAll();
  });
});
