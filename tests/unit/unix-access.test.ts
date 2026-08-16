import { describe, expect, it } from 'vitest';
import {
  canExpandDir,
  canOpenFile,
  fileTypeFromMode,
  formatMode,
  parseFsIdentityOutput,
  unixAccess,
  withUnixAccess,
} from '../../src/ssh/unix-access';
import {
  joinRemotePath,
  normalizeRemotePath,
  parentRemotePath,
  resolveRemotePath,
} from '../../src/ssh/remote-path';

const deploy = {
  uid: 1000,
  gid: 1000,
  groups: [1000, 27],
  home: '/home/deploy',
  username: 'deploy',
};

describe('unixAccess', () => {
  it('属主 600 自己可读，他人不可读', () => {
    const file = { uid: 1000, gid: 1000, mode: 0o100600 };
    expect(unixAccess(deploy, file)).toEqual({
      canRead: true,
      canWrite: true,
      canEnter: false,
    });
    expect(
      unixAccess({ ...deploy, uid: 1001, gid: 1001, groups: [1001] }, file).canRead,
    ).toBe(false);
  });

  it('属组 640：同组可读不可写', () => {
    const file = { uid: 0, gid: 27, mode: 0o100640 };
    expect(unixAccess(deploy, file)).toEqual({
      canRead: true,
      canWrite: false,
      canEnter: false,
    });
  });

  it('目录 755 可进入可列出；700 他人锁死', () => {
    const openDir = { uid: 0, gid: 0, mode: 0o40755 };
    const secret = { uid: 0, gid: 0, mode: 0o40700 };
    expect(unixAccess(deploy, openDir)).toEqual({
      canRead: true,
      canWrite: false,
      canEnter: true,
    });
    expect(unixAccess(deploy, secret)).toEqual({
      canRead: false,
      canWrite: false,
      canEnter: false,
    });
    expect(canExpandDir({ type: 'directory', ...unixAccess(deploy, openDir) })).toBe(true);
    expect(canExpandDir({ type: 'directory', ...unixAccess(deploy, secret) })).toBe(false);
  });

  it('root 视为可读写进入', () => {
    const root = { ...deploy, uid: 0, gid: 0, groups: [0], username: 'root' };
    expect(unixAccess(root, { uid: 1000, gid: 1000, mode: 0o100600 })).toEqual({
      canRead: true,
      canWrite: true,
      canEnter: true,
    });
  });

  it('属主位优先于属组（即使属组更宽）', () => {
    const file = { uid: 1000, gid: 27, mode: 0o100240 };
    expect(unixAccess(deploy, file).canRead).toBe(false);
  });

  it('身份未知时 withUnixAccess fail-open', () => {
    const entry = withUnixAccess(null, {
      uid: 0,
      gid: 0,
      mode: 0o100600,
    });
    expect(entry.canRead).toBe(true);
    expect(canOpenFile({ type: 'file', canRead: true })).toBe(true);
    expect(canOpenFile({ type: 'directory', canRead: true })).toBe(false);
  });

  it('formatMode 只取权限位', () => {
    expect(formatMode(0o100644)).toBe('644');
    expect(formatMode(0o40700)).toBe('700');
  });

  it('fileTypeFromMode 识别目录/文件/链接', () => {
    expect(fileTypeFromMode(0o40755)).toBe('directory');
    expect(fileTypeFromMode(0o100644)).toBe('file');
    expect(fileTypeFromMode(0o120777)).toBe('symlink');
  });
});

describe('parseFsIdentityOutput', () => {
  it('解析 id 与 HOME', () => {
    const ident = parseFsIdentityOutput('1000\n1000\n1000 27 1001\n/home/deploy\n', {
      username: 'deploy',
    });
    expect(ident).toEqual({
      uid: 1000,
      gid: 1000,
      groups: [1000, 27, 1001],
      home: '/home/deploy',
      username: 'deploy',
    });
  });

  it('解析失败时 uid 为 -1', () => {
    const ident = parseFsIdentityOutput('oops', { username: 'deploy', home: '/tmp' });
    expect(ident.uid).toBe(-1);
    expect(ident.home).toBe('/tmp');
  });
});

describe('remote-path', () => {
  it('normalize 去掉多余斜杠与 . / ..', () => {
    expect(normalizeRemotePath('/var/tmp/../log/.')).toBe('/var/log');
    expect(normalizeRemotePath('/')).toBe('/');
    expect(normalizeRemotePath('///a//b/')).toBe('/a/b');
  });

  it('join / parent', () => {
    expect(joinRemotePath('/', 'etc')).toBe('/etc');
    expect(joinRemotePath('/home/deploy', 'app')).toBe('/home/deploy/app');
    expect(parentRemotePath('/home/deploy')).toBe('/home');
    expect(parentRemotePath('/')).toBe('/');
  });

  it('resolve 相对路径接到 cwd', () => {
    expect(resolveRemotePath('/home/deploy', 'src')).toBe('/home/deploy/src');
    expect(resolveRemotePath('/home/deploy', '/etc')).toBe('/etc');
    expect(resolveRemotePath('/var', '..')).toBe('/');
  });
});
