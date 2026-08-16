/**
 * LLM 适配层
 * 使用 OpenAI SDK 作为统一客户端,兼容所有 OpenAI API 格式的模型服务
 * 支持 Provider:OpenAI / Ollama / Anthropic(兼容代理)/ Custom
 */
import OpenAI from 'openai';
import { AgentMessage, LLMChatOptions, LLMConfig, LLMResponse, ToolDefinition } from '../types';

export class LLMProvider {
  private config: LLMConfig;
  private client: OpenAI;

  constructor(config: LLMConfig) {
    this.config = config;
    this.client = new OpenAI({
      apiKey: config.apiKey || 'sk-placeholder',
      baseURL: config.baseURL || undefined,
      timeout: 120_000,
      maxRetries: 2,
    });
  }

  getModel(): string {
    return this.config.model;
  }

  getProvider(): string {
    return this.config.provider;
  }

  /**
   * 聊天补全 + 工具调用
   * 自动将 AgentMessage 转为 OpenAI 消息格式,ToolDefinition 转为 function calling 格式
   */
  async chat(
    messages: AgentMessage[],
    tools?: ToolDefinition[],
    opts?: LLMChatOptions,
  ): Promise<LLMResponse> {
    const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
      thinking?: { type: 'disabled' | 'enabled' };
    } = {
      model: this.config.model,
      messages: messages.map((m) => this.toOpenAIMessage(m)),
      temperature: this.config.temperature ?? 0.2,
      max_tokens: this.config.maxTokens ?? 4096,
    };

    if (tools && tools.length > 0) {
      params.tools = tools.map((t) => ({
        type: 'function' as const,
        function: {
          name: t.name,
          description: t.description,
          parameters: (t.parameters ?? { type: 'object', properties: {} }) as never,
        },
      }));
      // 思考模式（DeepSeek V4 等）拒绝 tool_choice=required；默认 auto
      if (opts?.toolChoice === 'required') {
        params.tool_choice = 'required';
      } else {
        params.tool_choice = 'auto';
      }
    }

    if (opts?.disableThinking) {
      params.thinking = { type: 'disabled' };
    }

    const completion = await this.client.chat.completions.create(params, {
      signal: opts?.signal,
    });
    const choice = completion.choices[0]?.message as
      | (OpenAI.Chat.Completions.ChatCompletionMessage & { reasoning_content?: string | null })
      | undefined;

    return {
      content: choice?.content ?? null,
      reasoningContent: choice?.reasoning_content ?? undefined,
      toolCalls: choice?.tool_calls?.map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.function.name, arguments: tc.function.arguments },
      })),
      finishReason: completion.choices[0]?.finish_reason ?? undefined,
    };
  }

  private toOpenAIMessage(m: AgentMessage): OpenAI.Chat.Completions.ChatCompletionMessageParam {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId ?? '',
        content: m.content ?? '',
      } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
    }

    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const msg: OpenAI.Chat.Completions.ChatCompletionMessageParam & {
        reasoning_content?: string;
      } = {
        role: 'assistant',
        content: m.content ?? null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.function.name, arguments: tc.function.arguments },
        })),
      };
      if (m.reasoningContent) {
        msg.reasoning_content = m.reasoningContent;
      }
      return msg;
    }

    return {
      role: m.role,
      content: m.content ?? '',
    } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
  }
}
