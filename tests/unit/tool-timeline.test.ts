import { describe, expect, it } from 'vitest';
import {
  buildToolStepEnvelope,
  groupMessagesForChat,
  liveToolCallsToSteps,
  parseToolEnvelope,
  privilegeLabel,
  summarizeToolArgs,
  toolContentForLlm,
  TOOL_OUTPUT_PREVIEW_CHARS,
  previewToolOutput,
} from '../../src/chat/tool-timeline';

describe('tool timeline helpers', () => {
  it('摘要优先用 command', () => {
    expect(summarizeToolArgs('ssh_exec', { command: 'sudo id' })).toBe('sudo id');
    expect(
      summarizeToolArgs('process_manage', { action: 'kill', pid: 543923 }),
    ).toBe('kill pid=543923');
  });

  it('信封保留 purpose 供 UI 审查', () => {
    const raw = buildToolStepEnvelope({
      tool: 'ssh_exec',
      args: { command: 'rm -rf /opt/harness', purpose: '删除 harness 安装目录' },
      result: { success: true, output: 'ok' },
      durationMs: 100,
    });
    const env = parseToolEnvelope(raw);
    expect(env?.purpose).toBe('删除 harness 安装目录');
  });

  it('信封落库后可解包给 LLM，并保留 UI 字段', () => {
    const raw = buildToolStepEnvelope({
      tool: 'ssh_exec',
      args: { command: 'sudo id' },
      result: {
        success: true,
        output: 'uid=0(root)',
        data: { privilege: 'ran' },
      },
      durationMs: 1200,
    });
    const env = parseToolEnvelope(raw);
    expect(env?.tool).toBe('ssh_exec');
    expect(env?.privilege).toBe('ran');
    expect(privilegeLabel(env?.privilege)).toBe('终端授权');
    expect(toolContentForLlm(raw)).toBe('uid=0(root)');
    expect(toolContentForLlm('工具执行失败: boom')).toBe('工具执行失败: boom');
  });

  it('失败信封转成 LLM 失败句', () => {
    const raw = buildToolStepEnvelope({
      tool: 'ssh_exec',
      args: { command: 'sudo id' },
      result: { success: false, error: '用户跳过了需要 sudo 的命令' },
    });
    expect(toolContentForLlm(raw)).toMatch(/^工具执行失败:/);
  });

  it('超长输出在预览层截断', () => {
    const long = 'x'.repeat(TOOL_OUTPUT_PREVIEW_CHARS + 50);
    const preview = previewToolOutput(long);
    expect(preview.truncated).toBe(true);
    expect(preview.text.length).toBeLessThan(long.length);
  });
});

describe('groupMessagesForChat', () => {
  it('把 assistant(tool_calls)+tool 收成步骤，最终回复仍是气泡', () => {
    const blocks = groupMessagesForChat([
      { id: 1, role: 'user', content: '帮我执行 sudo id' },
      {
        id: 2,
        role: 'assistant',
        content: null,
        toolCalls: JSON.stringify([
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'ssh_exec', arguments: '{"command":"sudo id"}' },
          },
        ]),
      },
      {
        id: 3,
        role: 'tool',
        toolCallId: 'call_1',
        content: buildToolStepEnvelope({
          tool: 'ssh_exec',
          args: { command: 'sudo id' },
          result: { success: true, output: 'uid=0(root)', data: { privilege: 'ran' } },
          durationMs: 800,
        }),
      },
      { id: 4, role: 'assistant', content: '已拿到 root 身份' },
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['user', 'tools', 'assistant']);
    if (blocks[1].type !== 'tools' || blocks[2].type !== 'assistant') throw new Error('shape');
    expect(blocks[1].steps[0].tool).toBe('ssh_exec');
    expect(blocks[1].steps[0].success).toBe(true);
    expect(blocks[1].steps[0].privilege).toBe('ran');
    expect(blocks[2].message.content).toBe('已拿到 root 身份');
  });

  it('兼容旧的纯文本 tool 行', () => {
    const blocks = groupMessagesForChat([
      {
        id: 1,
        role: 'assistant',
        toolCalls: JSON.stringify([
          {
            id: 'c1',
            type: 'function',
            function: { name: 'ssh_exec', arguments: '{"command":"uname"}' },
          },
        ]),
      },
      { id: 2, role: 'tool', toolCallId: 'c1', content: 'Linux test' },
    ]);
    expect(blocks[0].type).toBe('tools');
    if (blocks[0].type !== 'tools') throw new Error('shape');
    expect(blocks[0].steps[0].success).toBe(true);
    expect(blocks[0].steps[0].output).toBe('Linux test');
  });
});

describe('liveToolCallsToSteps', () => {
  it('执行中没有 result 时标记 pending', () => {
    const steps = liveToolCallsToSteps([{ tool: 'ssh_exec', args: { command: 'true' } }]);
    expect(steps[0].pending).toBe(true);
    expect(steps[0].summary).toBe('true');
    expect(steps[0].purpose).toBe('');
  });

  it('展示 purpose 作用描述', () => {
    const steps = liveToolCallsToSteps([
      {
        tool: 'ssh_exec',
        args: { command: 'systemctl stop harness', purpose: '停止 harness 服务' },
      },
    ]);
    expect(steps[0].purpose).toBe('停止 harness 服务');
  });
});
