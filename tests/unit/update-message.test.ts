import { describe, expect, it } from 'vitest';
import { describeUpdateError } from '../../src/errors/update-message';

describe('describeUpdateError', () => {
  it('缺 app-update.yml 视为未配置更新源', () => {
    expect(describeUpdateError(new Error('Could not find app-update.yml'))).toMatch(/未配置更新源/);
  });

  it('网络错误', () => {
    expect(describeUpdateError(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))).toMatch(
      /网络/,
    );
  });
});
