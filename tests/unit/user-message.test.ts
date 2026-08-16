import { describe, expect, it } from 'vitest';
import { toUserErrorMessage } from '../../src/errors/user-message';

describe('toUserErrorMessage', () => {
  it('SSH 认证失败', () => {
    expect(
      toUserErrorMessage(new Error('All configured authentication methods failed'), 'ssh'),
    ).toMatch(/用户名、密码或密钥/);
  });

  it('SSH 端口拒绝', () => {
    const err = Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:22'), { code: 'ECONNREFUSED' });
    expect(toUserErrorMessage(err, 'ssh')).toMatch(/连不上该地址和端口/);
  });

  it('SSH 超时', () => {
    const err = Object.assign(new Error('Timed out while waiting for handshake'), { code: 'ETIMEDOUT' });
    expect(toUserErrorMessage(err, 'ssh')).toMatch(/超时|不可达/);
  });

  it('LLM 401', () => {
    const err = Object.assign(new Error('Incorrect API key provided'), { status: 401 });
    expect(toUserErrorMessage(err, 'llm')).toMatch(/API Key/);
  });

  it('LLM 模型不存在', () => {
    const err = Object.assign(new Error('The model `foo` does not exist'), { status: 404 });
    expect(toUserErrorMessage(err, 'llm')).toMatch(/模型名不正确/);
  });

  it('Ollama 连不上', () => {
    const err = Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });
    expect(toUserErrorMessage(err, 'llm')).toMatch(/模型服务连不上/);
  });

  it('未配置模型', () => {
    expect(toUserErrorMessage(new Error('未配置 LLM 模型,请先在设置中添加并激活'), 'llm')).toMatch(
      /还没有激活的模型/,
    );
  });
});
