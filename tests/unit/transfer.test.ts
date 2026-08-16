import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { composeUserInput, parseAttachmentsFromContent } from '../../src/transfer/attachments';
import { matchAllowedExtension, parseAllowedExtensions } from '../../src/transfer/extensions';
import { formatBytes } from '../../src/transfer/format';
import { validateUploadFile } from '../../src/transfer/limits';
import {
  allocateUniquePath,
  buildServerDownloadDir,
  isLocalPathAllowed,
  isPathInside,
  sanitizeServerFolder,
} from '../../src/transfer/paths';

describe('transfer helpers', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formatBytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });

  it('parseAllowedExtensions 去重点后缀', () => {
    expect(parseAllowedExtensions('jar, JAR, .conf yml')).toEqual(['jar', 'conf', 'yml']);
    expect(parseAllowedExtensions(['.tar.gz', 'zip'])).toEqual(['tar.gz', 'zip']);
  });

  it('matchAllowedExtension 空名单放行', () => {
    expect(matchAllowedExtension('a.bin', [])).toBe(true);
    expect(matchAllowedExtension('app.JAR', ['jar'])).toBe(true);
    expect(matchAllowedExtension('a.txt', ['jar'])).toBe(false);
    expect(matchAllowedExtension('pkg.tar.gz', ['tar.gz'])).toBe(true);
  });

  it('validateUploadFile 大小与后缀', () => {
    expect(validateUploadFile({ name: 'a.jar', size: 10, maxFileBytes: 100, allowedExtensions: ['jar'] })).toBeNull();
    expect(validateUploadFile({ name: 'a.jar', size: 200, maxFileBytes: 100 })).toMatch(/超过上限/);
    expect(validateUploadFile({ name: 'a.bin', size: 10, allowedExtensions: ['jar'] })).toMatch(/不允许上传/);
  });

  it('sanitize 服务器目录名并拼接下载路径', () => {
    expect(sanitizeServerFolder('prod:1')).toBe('prod_1');
    const root = path.join(os.tmpdir(), 'EasyShell');
    expect(buildServerDownloadDir(root, 'prod')).toBe(path.resolve(root, 'prod'));
  });

  it('isPathInside / 本机 jail', () => {
    const root = path.join(os.tmpdir(), 'jail-root');
    expect(isPathInside(root, path.join(root, 'a.log'))).toBe(true);
    expect(isPathInside(root, path.join(os.tmpdir(), 'other'))).toBe(false);
    expect(
      isLocalPathAllowed(path.join(root, 'a.log'), 'download', { downloadRoot: root }),
    ).toBe(true);
    expect(isLocalPathAllowed('/tmp/secret', 'upload', { uploadPaths: ['/tmp/ok'] })).toBe(false);
  });

  it('allocateUniquePath 处理重名', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-uniq-'));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'a.log'), '1');
    const second = allocateUniquePath(dir, 'a.log');
    expect(path.basename(second)).toBe('a (1).log');
  });

  it('附件块编解码', () => {
    const text = composeUserInput('传到 /opt/app/', [
      { id: 'att_1', name: 'app.jar', size: 12 },
    ]);
    expect(text).toContain('att_1');
    const parsed = parseAttachmentsFromContent(text);
    expect(parsed.text).toBe('传到 /opt/app/');
    expect(parsed.attachments).toEqual([{ id: 'att_1', name: 'app.jar', size: 12 }]);
  });
});
