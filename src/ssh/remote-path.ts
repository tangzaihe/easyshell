/** 远程 POSIX 路径规范化（不处理 Windows 盘符） */

export function normalizeRemotePath(input: string): string {
  const raw = input.trim();
  if (!raw || raw === '/') return '/';
  const parts: string[] = [];
  const abs = raw.startsWith('/');
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  if (!abs) {
    return parts.join('/') || '.';
  }
  return `/${parts.join('/')}`;
}

export function joinRemotePath(parent: string, name: string): string {
  const p = normalizeRemotePath(parent);
  const n = name.replace(/^\/+/, '');
  if (!n || n === '.') return p;
  if (n === '..') return parentRemotePath(p);
  return p === '/' ? `/${n}` : `${p}/${n}`;
}

export function parentRemotePath(p: string): string {
  const n = normalizeRemotePath(p);
  if (n === '/') return '/';
  const i = n.lastIndexOf('/');
  return i <= 0 ? '/' : n.slice(0, i);
}

/** 相对路径接到当前目录；已是绝对路径则只做规范化 */
export function resolveRemotePath(cwd: string, input: string): string {
  const raw = input.trim();
  if (!raw) return normalizeRemotePath(cwd);
  if (raw.startsWith('/')) return normalizeRemotePath(raw);
  return joinRemotePath(cwd, raw);
}
