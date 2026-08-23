import { describe, expect, it } from 'vitest';
import {
  extractToolPurpose,
  injectPurposeParam,
  normalizeToolPurpose,
  stripToolPurpose,
  TOOL_PURPOSE_MAX_CHARS,
} from '../../src/chat/tool-purpose';

describe('tool purpose helpers', () => {
  it('规范化并截断到 50 字', () => {
    expect(normalizeToolPurpose('  查找  harness  ')).toBe('查找 harness');
    const long = '字'.repeat(TOOL_PURPOSE_MAX_CHARS + 5);
    expect(normalizeToolPurpose(long).length).toBe(TOOL_PURPOSE_MAX_CHARS);
  });

  it('从 args 提取 / 剥离 purpose', () => {
    const args = { command: 'id', purpose: '确认身份' };
    expect(extractToolPurpose(args)).toBe('确认身份');
    expect(stripToolPurpose(args)).toEqual({ command: 'id' });
    expect(args.purpose).toBe('确认身份');
  });

  it('注入 purpose 到 JSON Schema', () => {
    const next = injectPurposeParam({
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
    });
    const props = next.properties as Record<string, unknown>;
    expect(props.purpose).toBeTruthy();
    expect(next.required).toEqual(['command']);
  });
});
