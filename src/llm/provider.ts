/**
 * LLM 适配层
 * 使用 OpenAI SDK 作为统一客户端,兼容所有 OpenAI API 格式的模型服务
 * 支持 Provider:OpenAI / Ollama / Anthropic(兼容代理)/ Custom
 */
import OpenAI from 'openai';
import { AgentMessage, LLMConfig, LLMResponse, ToolDefinition } from '../types';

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
    opts?: { toolChoice?: 'auto' | 'required' },
  ): Promise<LLMResponse> {
    const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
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
      params.tool_choice = opts?.toolChoice === 'required' ? 'required' : 'auto';
    }

    const completion = await this.client.chat.completions.create(params);
    const choice = completion.choices[0]?.message;

    return {
      content: choice?.content ?? null,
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
      return {
        role: 'assistant',
        content: m.content ?? null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.function.name, arguments: tc.function.arguments },
        })),
      } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
    }

    return {
      role: m.role,
      content: m.content ?? '',
    } as OpenAI.Chat.Completions.ChatCompletionMessageParam;
  }
}
