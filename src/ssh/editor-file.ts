/**
 * 桌面编辑器可打开性：压缩包/二进制/过大文件不应走 textarea，也不该先整文件下载。
 * Agent 的 ssh_read_file 不受此限制。
 */

import { DEFAULT_EDITOR_MAX_FILE_SIZE_MB } from '../types';

/** 未传入设置时的默认上限（与 app_settings editor.maxFileSizeMB 缺省一致） */
export const EDITOR_MAX_BYTES = DEFAULT_EDITOR_MAX_FILE_SIZE_MB * 1024 * 1024;

const ARCHIVE_COMPOUND = [
  '.tar.gz',
  '.tar.bz2',
  '.tar.xz',
  '.tar.zst',
  '.tar.lz',
  '.tar.lz4',
  '.tar.Z',
];

const ARCHIVE_EXT = new Set([
  'gz',
  'tgz',
  'bz2',
  'tbz',
  'tbz2',
  'xz',
  'txz',
  'zst',
  'lz4',
  'lz',
  'zip',
  'rar',
  '7z',
  'tar',
  'jar',
  'war',
  'ear',
  'deb',
  'rpm',
  'apk',
  'iso',
  'img',
  'dmg',
  'pkg',
]);

const BINARY_EXT = new Set([
  ...ARCHIVE_EXT,
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'tif',
  'tiff',
  'mp3',
  'wav',
  'flac',
  'ogg',
  'mp4',
  'mkv',
  'avi',
  'mov',
  'webm',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'so',
  'o',
  'a',
  'dll',
  'exe',
  'bin',
  'class',
  'pyc',
  'pyo',
  'wasm',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'sqlite',
  'sqlite3',
  'db',
  'qcow2',
  'vmdk',
  'p12',
  'pfx',
  'der',
]);

export type EditorBlockReason = 'binary' | 'archive' | 'too_large';

export interface EditorFileBlock {
  blocked: true;
  reason: EditorBlockReason;
  message: string;
}

export type EditorFileCheck = EditorFileBlock | { blocked: false };

function lowerName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() || name;
  return base.toLowerCase();
}

function lastExt(nameLower: string): string {
  const i = nameLower.lastIndexOf('.');
  if (i <= 0 || i === nameLower.length - 1) return '';
  return nameLower.slice(i + 1);
}

export function isArchiveFileName(name: string): boolean {
  const n = lowerName(name);
  if (ARCHIVE_COMPOUND.some((s) => n.endsWith(s.toLowerCase()))) return true;
  return ARCHIVE_EXT.has(lastExt(n));
}

export function isBinaryFileName(name: string): boolean {
  if (isArchiveFileName(name)) return true;
  return BINARY_EXT.has(lastExt(lowerName(name)));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知大小';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

/** 仅根据文件名与 size 判断能否进编辑器（不含 unix 权限） */
export function editorFileCheck(
  name: string,
  size: number,
  maxBytes: number = EDITOR_MAX_BYTES,
): EditorFileCheck {
  if (isArchiveFileName(name)) {
    return { blocked: true, reason: 'archive', message: '压缩包，无法在编辑器中打开' };
  }
  if (isBinaryFileName(name)) {
    return { blocked: true, reason: 'binary', message: '二进制文件，无法在编辑器中打开' };
  }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : EDITOR_MAX_BYTES;
  if (Number.isFinite(size) && size > limit) {
    return {
      blocked: true,
      reason: 'too_large',
      message: `文件过大（${formatFileSize(size)}），无法在编辑器中打开`,
    };
  }
  return { blocked: false };
}
