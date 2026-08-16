import { describe, expect, it } from 'vitest';
import {
  EDITOR_MAX_BYTES,
  editorFileCheck,
  formatFileSize,
  isArchiveFileName,
  isBinaryFileName,
} from '../../src/ssh/editor-file';

describe('editorFileCheck', () => {
  it('复合扩展名 tar.gz 视为压缩包，不进编辑器', () => {
    const name = '1panel-v2.1.8-linux-amd64.tar.gz';
    expect(isArchiveFileName(name)).toBe(true);
    expect(editorFileCheck(name, 1024).blocked).toBe(true);
    expect(editorFileCheck(name, 1024)).toMatchObject({
      reason: 'archive',
      message: '压缩包，无法在编辑器中打开',
    });
  });

  it('常见压缩/镜像扩展名', () => {
    for (const name of ['a.tgz', 'b.zip', 'c.7z', 'd.iso', 'e.tar.bz2']) {
      expect(isArchiveFileName(name), name).toBe(true);
    }
  });

  it('文本配置可打开', () => {
    expect(isBinaryFileName('nginx.conf')).toBe(false);
    expect(isBinaryFileName('sshd_config')).toBe(false);
    expect(isBinaryFileName('app.log')).toBe(false);
    expect(editorFileCheck('/etc/hosts', 200).blocked).toBe(false);
  });

  it('图片等二进制不可打开', () => {
    expect(isBinaryFileName('logo.png')).toBe(true);
    expect(editorFileCheck('logo.png', 800).blocked).toBe(true);
    expect(editorFileCheck('logo.png', 800)).toMatchObject({ reason: 'binary' });
  });

  it('过大文本在 stat 阶段拦截', () => {
    const check = editorFileCheck('huge.log', EDITOR_MAX_BYTES + 1);
    expect(check.blocked).toBe(true);
    if (check.blocked) expect(check.reason).toBe('too_large');
  });

  it('可传入自定义上限', () => {
    expect(editorFileCheck('a.log', 2 * 1024 * 1024, 1024 * 1024).blocked).toBe(true);
    expect(editorFileCheck('a.log', 512 * 1024, 1024 * 1024).blocked).toBe(false);
  });

  it('formatFileSize', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(10 * 1024 * 1024)).toBe('10 MB');
  });
});
