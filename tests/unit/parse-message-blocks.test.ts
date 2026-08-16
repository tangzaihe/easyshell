import { afterEach, describe, expect, it } from 'vitest';
import { parseMessageBlocks, isShellFenceLang } from '../../src/chat/parse-message-blocks';

describe('parseMessageBlocks', () => {
  it('无围栏则整段为文本', () => {
    expect(parseMessageBlocks('先看磁盘')).toEqual([{ type: 'text', text: '先看磁盘' }]);
  });

  it('拆出 bash 围栏', () => {
    const blocks = parseMessageBlocks('先执行:\n```bash\ndf -h\n```\n再观察');
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ type: 'text', text: '先执行:\n' });
    expect(blocks[1]).toMatchObject({ type: 'fence', lang: 'bash', code: 'df -h', closed: true });
    expect(blocks[2]).toEqual({ type: 'text', text: '再观察' });
  });

  it('未闭合围栏 marked closed=false', () => {
    const blocks = parseMessageBlocks('```bash\nsystemctl status');
    expect(blocks).toEqual([
      { type: 'fence', lang: 'bash', code: 'systemctl status', closed: false },
    ]);
  });

  it('无语言围栏视为 shell', () => {
    const blocks = parseMessageBlocks('```\nuname -a\n```');
    expect(blocks[0]).toMatchObject({ type: 'fence', lang: '', code: 'uname -a', closed: true });
    expect(isShellFenceLang('')).toBe(true);
    expect(isShellFenceLang('bash')).toBe(true);
    expect(isShellFenceLang('json')).toBe(false);
  });
});
