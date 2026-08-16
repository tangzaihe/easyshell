/**
 * 探测 LLM 是否会走 function calling（不连 SSH）
 */
import { AgentMessage, LLMChat, LLMResponse, ToolDefinition } from '../types';
import { toUserErrorMessage } from '../errors/user-message';

export const PING_TOOL: ToolDefinition = {
  name: 'easyshell_ping',
  description: 'Connectivity probe. Call this tool; do not answer with text only.',
  parameters: { type: 'object', properties: {} },
};

const PROBE_MESSAGES: AgentMessage[] = [
  {
    role: 'user',
    content: 'Call the easyshell_ping tool now. Do not reply with text only.',
  },
];

export interface ProbeToolsResult {
  ok: boolean;
  supportsTools: boolean;
  message: string;
}

export function interpretProbeResponse(res: LLMResponse): ProbeToolsResult {
  if (res.toolCalls && res.toolCalls.length > 0) {
    return {
      ok: true,
      supportsTools: true,
      message: '模型支持工具调用，可以开始运维对话。',
    };
  }
  return {
    ok: true,
    supportsTools: false,
    message:
      '该模型接口可用，但不支持工具调用。Agent 只能聊天，不能代执行。请换兼容 OpenAI function calling 的模型。',
  };
}

export async function probeToolCalling(llm: LLMChat): Promise<ProbeToolsResult> {
  try {
    const res = await llm.chat(PROBE_MESSAGES, [PING_TOOL], { toolChoice: 'auto' });
    return interpretProbeResponse(res);
  } catch (err) {
    if (isThinkingToolChoiceError(err)) {
      try {
        const res = await llm.chat(PROBE_MESSAGES, [PING_TOOL], {
          toolChoice: 'auto',
          disableThinking: true,
        });
        const interpreted = interpretProbeResponse(res);
        if (interpreted.ok && interpreted.supportsTools) {
          return {
            ...interpreted,
            message: '模型支持工具调用（探测时已避开思考模式的 tool_choice 限制）。可以开始运维对话。',
          };
        }
        return interpreted;
      } catch (err2) {
        return {
          ok: false,
          supportsTools: false,
          message: toUserErrorMessage(err2, 'llm'),
        };
      }
    }
    return {
      ok: false,
      supportsTools: false,
      message: toUserErrorMessage(err, 'llm'),
    };
  }
}

export function isThinkingToolChoiceError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /thinking mode does not support this tool_choice|does not support this tool_choice/i.test(
    text,
  );
}
