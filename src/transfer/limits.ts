import { DEFAULT_MAX_FILE_SIZE_MB } from '../types';
import { matchAllowedExtension } from './extensions';
import { formatBytes } from './format';

export const DEFAULT_MAX_FILE_BYTES = DEFAULT_MAX_FILE_SIZE_MB * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

export function validateUploadFile(opts: {
  name: string;
  size: number;
  maxFileBytes?: number;
  allowedExtensions?: string[];
}): string | null {
  const maxBytes = opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (opts.size > maxBytes) {
    return `文件 ${opts.name} 大小 ${formatBytes(opts.size)} 超过上限 ${formatBytes(maxBytes)}`;
  }
  const allowed = opts.allowedExtensions ?? [];
  if (!matchAllowedExtension(opts.name, allowed)) {
    return `不允许上传 .${allowed.join('/.')} 以外的格式: ${opts.name}`;
  }
  return null;
}

export function validateDownloadSize(size: number, maxFileBytes?: number): string | null {
  const maxBytes = maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (size > maxBytes) {
    return `远程文件 ${formatBytes(size)} 超过上限 ${formatBytes(maxBytes)}`;
  }
  return null;
}
