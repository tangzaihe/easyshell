import { describe, expect, it } from 'vitest';
import { describeUpdateError } from '../../src/errors/update-message';

describe('describeUpdateError', () => {
  it('缺 app-update.yml 视为未配置更新源', () => {
    expect(describeUpdateError(new Error('Could not find app-update.yml'))).toMatch(/未配置更新源/);
  });

  it('GitHub 尚无 Release', () => {
    expect(describeUpdateError(new Error('No published versions on GitHub'))).toMatch(/还没有可用的安装包/);
  });

  it('网络错误', () => {
    expect(describeUpdateError(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))).toMatch(
      /网络/,
    );
  });
});
