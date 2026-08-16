/**
 * 按 POSIX 属主/属组/其他位，估算当前 SSH 用户对文件的读写/进入权限。
 * ACL、SELinux 等仍可能拒绝，UI 只能当作提示，不能当成保证。
 */

export interface RemoteIdentity {
  uid: number;
  gid: number;
  groups: number[];
  home: string;
  username: string;
}

export interface UnixAccess {
  canRead: boolean;
  canWrite: boolean;
  canEnter: boolean;
}

export interface RemoteDirEntry {
  name: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
  mtime: number;
  mode: number;
  uid: number;
  gid: number;
  canRead: boolean;
  canWrite: boolean;
  canEnter: boolean;
}

/** uid < 0 表示身份未知，权限判断应 fail-open */
export function isIdentityKnown(identity: RemoteIdentity | null | undefined): identity is RemoteIdentity {
  return !!identity && identity.uid >= 0;
}

/** POSIX S_IFMT 文件类型 */
export function fileTypeFromMode(mode: number): RemoteDirEntry['type'] {
  switch (mode & 0o170000) {
    case 0o040000:
      return 'directory';
    case 0o100000:
      return 'file';
    case 0o120000:
      return 'symlink';
    default:
      return 'other';
  }
}

export function permissionBits(mode: number): number {
  return mode & 0o777;
}

export function formatMode(mode: number): string {
  return permissionBits(mode).toString(8).padStart(3, '0');
}

/** 有效 rwx 三位（0–7）：属主优先于属组，root 视为全开 */
export function effectiveRwx(identity: RemoteIdentity, file: { uid: number; gid: number; mode: number }): number {
  if (identity.uid === 0) return 0o7;
  const perm = permissionBits(file.mode);
  if (identity.uid === file.uid) return (perm >> 6) & 0o7;
  if (identity.gid === file.gid || identity.groups.includes(file.gid)) {
    return (perm >> 3) & 0o7;
  }
  return perm & 0o7;
}

export function unixAccess(
  identity: RemoteIdentity,
  file: { uid: number; gid: number; mode: number },
): UnixAccess {
  const bits = effectiveRwx(identity, file);
  return {
    canRead: (bits & 0o4) !== 0,
    canWrite: (bits & 0o2) !== 0,
    canEnter: (bits & 0o1) !== 0,
  };
}

export function withUnixAccess<T extends { uid: number; gid: number; mode: number }>(
  identity: RemoteIdentity | null,
  entry: T,
): T & UnixAccess {
  const access = isIdentityKnown(identity)
    ? unixAccess(identity, entry)
    : { canRead: true, canWrite: true, canEnter: true };
  return { ...entry, ...access };
}

/** 目录可展开（readdir）需要读 + 进入 */
export function canExpandDir(entry: { type: string; canRead: boolean; canEnter: boolean }): boolean {
  return entry.type === 'directory' && entry.canRead && entry.canEnter;
}

export function canOpenFile(entry: { type: string; canRead: boolean }): boolean {
  return entry.type !== 'directory' && entry.canRead;
}

/**
 * 解析 `id -u; id -g; id -G; printf '%s\\n' "$HOME"` 一类输出。
 * 解析失败时 uid 为 -1（未知）。
 */
export function parseFsIdentityOutput(
  stdout: string,
  fallback: { username: string; home?: string },
): RemoteIdentity {
  const lines = stdout.replace(/\r/g, '').split('\n');
  const uid = parseInt((lines[0] ?? '').trim(), 10);
  const gid = parseInt((lines[1] ?? '').trim(), 10);
  const groups = (lines[2] ?? '')
    .trim()
    .split(/\s+/)
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isFinite(n));
  const home = (lines[3] ?? '').trim() || fallback.home || '';

  if (!Number.isFinite(uid) || uid < 0) {
    return {
      uid: -1,
      gid: -1,
      groups: [],
      home,
      username: fallback.username,
    };
  }

  return {
    uid,
    gid: Number.isFinite(gid) ? gid : uid,
    groups: groups.length ? groups : [Number.isFinite(gid) ? gid : uid],
    home,
    username: fallback.username,
  };
}
