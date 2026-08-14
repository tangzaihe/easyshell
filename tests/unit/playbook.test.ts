import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executePlaybook, parsePlaybook } from '../../src/playbook/executor';
import { toolRegistry } from '../../src/tools/registry';

describe('playbook executor', () => {
  beforeEach(() => {
    toolRegistry.reset();
    let n = 0;
    toolRegistry.register(
      'echo',
      { name: 'echo', description: 'echo', parameters: { type: 'object', properties: {} } },
      async (args) => {
        n += 1;
        if (args.failOnce && n === 1) return { success: false, error: 'once' };
        return { success: true, output: String(args.msg ?? 'ok') };
      },
    );
  });

  afterEach(() => {
    toolRegistry.reset();
  });

  it('解析 YAML 并顺序执行,支持模板变量', async () => {
    const pb = parsePlaybook(`
name: demo
target: local
steps:
  - name: step1
    tool: echo
    args:
      msg: "hi {{name}}"
`);
    const result = await executePlaybook(pb, { name: 'easyshell' });
    expect(result.success).toBe(true);
    expect(result.stepResults[0].result.output).toBe('hi easyshell');
  });

  it('onError continue 不中断后续步骤', async () => {
    const pb = parsePlaybook(`
name: cont
target: local
steps:
  - name: a
    tool: echo
    args: { failOnce: true, msg: a }
    onError: continue
  - name: b
    tool: echo
    args: { msg: b }
`);
    const result = await executePlaybook(pb, {});
    expect(result.success).toBe(true);
    expect(result.stepResults).toHaveLength(2);
    expect(result.stepResults[1].result.output).toBe('b');
  });

  it('onError abort 停止', async () => {
    const pb = parsePlaybook(`
name: abt
target: local
steps:
  - name: a
    tool: echo
    args: { failOnce: true }
    onError: abort
  - name: b
    tool: echo
    args: { msg: b }
`);
    const result = await executePlaybook(pb, {});
    expect(result.success).toBe(false);
    expect(result.stepResults).toHaveLength(1);
  });
});
