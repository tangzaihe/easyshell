import * as fs from 'fs';
import * as path from 'path';

/** Windows 非法目录名字符 */
const WIN_UNSAFE = /[\\/:*?"<>|]/g;

export function sanitizeServerFolder(name: string): string {
  const s = name.replace(WIN_UNSAFE, '_').replace(/\s+/g, ' ').trim();
  return s || 'server';
}

export function buildServerDownloadDir(downloadRoot: string, serverName: string): string {
  return path.resolve(downloadRoot, sanitizeServerFolder(serverName));
}

export function isPathInside(parent: string, child: string): boolean {
  const root = path.resolve(parent);
  const target = path.resolve(child);
  if (process.platform === 'win32') {
    const r = root.toLowerCase();
    const t = target.toLowerCase();
    return t === r || t.startsWith(`${r}${path.sep}`);
  }
  return target === root || target.startsWith(`${root}${path.sep}`);
}

export function safeJoinFile(dir: string, filename: string): string {
  const base = path.basename(filename.replace(/\\/g, '/'));
  const resolved = path.resolve(dir, base || 'download');
  if (!isPathInside(dir, resolved)) {
    throw new Error('非法文件名');
  }
  return resolved;
}

/** 重名则追加 ` (1)` / ` (2)` */
export function allocateUniquePath(dir: string, filename: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const dest = safeJoinFile(dir, filename);
  if (!fs.existsSync(dest)) return dest;
  const parsed = path.parse(dest);
  let i = 1;
  while (i < 10_000) {
    const candidate = path.join(parsed.dir, `${parsed.name} (${i})${parsed.ext}`);
    if (!fs.existsSync(candidate)) return candidate;
    i += 1;
  }
  throw new Error('无法分配不冲突的本地文件名');
}

export function isLocalPathAllowed(
  absPath: string,
  kind: 'upload' | 'download',
  allow: { uploadPaths?: string[]; downloadRoot?: string },
): boolean {
  const target = path.resolve(absPath);
  if (kind === 'upload') {
    return (allow.uploadPaths ?? []).some((p) => path.resolve(p) === target);
  }
  if (!allow.downloadRoot) return false;
  return isPathInside(allow.downloadRoot, target);
}
