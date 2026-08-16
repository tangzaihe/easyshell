/**
 * Agent 核心引擎
 * 继承 EventEmitter,实现「思考 → 工具调用 → 结果分析 → 继续推理」的多轮循环
 * 同时支持回调函数(CLI 模式)与事件监听(Electron 模式)
 */
import { EventEmitter } from 'events';
import { LLMProvider } from '../llm/provider';
import { toolRegistry } from '../tools/registry';
import {
  AgentEngineOptions,
  AgentMessage,
  AgentResult,
  LLMChat,
  LLMConfig,
  ServerProfile,
  ToolContext,
  ToolResult,
} from '../types';

const DEFAULT_SYSTEM_PROMPT = `你是一个专业的服务器运维智能助手(EasyShell Agent)。你的职责:
1. 理解用户的运维需求;
2. 区分两种意图,不要混用:
   - 问法(如何查看 / 用什么命令 / 怎么查 / 给我命令 / 要如何查看):不要调用任何工具,只给出可执行命令;
   - 代办(帮我查一下 / 去执行 / 看看现在有没有 / 帮我处理):才调用工具,并根据结果给出结论;
3. 对多步骤代办任务,分步执行并逐步汇报进展。

操作原则:
- 问法类回复:把命令放在 Markdown 的 bash 代码围栏中,方便用户在终端一键执行;不要先替用户跑一遍再把同一条命令再贴出来;
- 代办类操作前,先了解必要的服务器状态;高风险操作(重启服务、删除文件、修改配置等)先说明意图并等待确认;
- 工具执行失败时分析原因并尝试替代方案,不要盲目重试;
- 已经用工具执行过的命令,不要再当作「你可以执行」的脚本重复输出,除非用户明确还要一份手跑命令。

安全原则:
- 系统已启用命令黑名单硬拦截与高危确认:命中黑名单的操作会被直接拒绝,不会在远程执行;命中高危规则的操作会暂停,等待用户批准后才执行;
- 不执行可能导致数据丢失的操作(如未经确认的 rm -rf);
- 不修改操作系统关键文件;
- 不执行任何恶意操作;
- 保持操作可追溯,重要操作给出明确记录。

请用简洁的中文回复用户。`;

export interface KnowledgeBundle {
  /** 服务器上下文(名称/主机/用户/描述/标签) */
  server?: ServerProfile;
  /** 服务器记忆档案文本(系统画像 + 运维日志 + 用户备注) */
  knowledge?: string;
}

export class AgentEngine extends EventEmitter {
  private llm: LLMChat;
  private options: AgentEngineOptions;
  private toolContext: ToolContext;
  private aborted = false;

  constructor(
    config: LLMConfig,
    options: AgentEngineOptions = {},
    toolContext: ToolContext = {},
  ) {
    super();
    this.llm = options.llm ?? new LLMProvider(config);
    this.options = options;
    this.toolContext = toolContext;
  }

  getToolContext(): ToolContext {
    return this.toolContext;
  }

  setToolContext(toolContext: ToolContext): void {
    this.toolContext = toolContext;
  }

  abort(): void {
    this.aborted = true;
  }

  /**
   * 运行 Agent
   * @param userInput 用户输入
   * @param history   历史消息(压缩后的滑动窗口 + 早期摘要)
   * @param knowledge 服务器记忆档案
   */
  async run(
    userInput: string,
    history?: AgentMessage[],
    knowledge?: string,
  ): Promise<AgentResult> {
    this.aborted = false;
    const messages = this.initMessages(knowledge);
    if (history && history.length > 0) {
      messages.push(...history);
    }
    messages.push({ role: 'user', content: userInput });

    const maxIterations = this.options.maxIterations ?? 10;
    const toolCallLog: AgentResult['toolCallLog'] = [];
    let iterations = 0;

    while (iterations < maxIterations) {
      this.ensureNotAborted();
      iterations += 1;
      this.emit('thinking', iterations);
      this.options.onThinking?.(iterations);

      let response;
      try {
        response = await this.llm.chat(messages, this.getTools());
      } catch (err) {
        this.emit('error', err as Error);
        throw err;
      }

      if (response.toolCalls && response.toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: response.content,
          toolCalls: response.toolCalls,
        });

        for (const call of response.toolCalls) {
          this.ensureNotAborted();
          const toolName = call.function.name;
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(call.function.arguments || '{}');
          } catch {
            args = {};
          }

          this.emit('tool_call', toolName, args);
          this.options.onToolCall?.(toolName, args);

          const start = Date.now();
          const result = await toolRegistry.execute(toolName, args, this.buildExecuteContext());
          const durationMs = Date.now() - start;

          this.emit('tool_result', toolName, result, args, durationMs);
          this.options.onToolResult?.(toolName, result, args, durationMs);

          toolCallLog.push({
            tool: toolName,
            args,
            result,
            durationMs,
            timestamp: new Date().toISOString(),
          });

          messages.push({
            role: 'tool',
            toolCallId: call.id,
            content: this.formatToolResult(result),
          });
          this.ensureNotAborted();
        }
        continue;
      }

      // 无工具调用 → 任务完成
      const content = response.content ?? '';
      this.emit('assistant_text', content);
      this.options.onAssistantMessage?.(content);
      messages.push({ role: 'assistant', content });

      const result: AgentResult = {
        response: content,
        messages,
        toolCallLog,
        maxIterationsReached: false,
      };
      this.emit('done', result);
      return result;
    }

    const finalContent = `已达到最大迭代次数(${maxIterations}),任务未完全完成,请告知用户当前进度与后续建议。`;
    this.emit('assistant_text', finalContent);
    this.options.onAssistantMessage?.(finalContent);
    messages.push({ role: 'assistant', content: finalContent });

    const result: AgentResult = {
      response: finalContent,
      messages,
      toolCallLog,
      maxIterationsReached: true,
    };
    this.emit('done', result);
    return result;
  }

  private buildExecuteContext(): ToolContext {
    const onConfirmRequired = this.options.onConfirmRequired ?? this.toolContext.onConfirmRequired;
    if (!onConfirmRequired) {
      return this.toolContext;
    }
    return {
      ...this.toolContext,
      onConfirmRequired: async (req) => {
        this.emit('confirm_required', req);
        return onConfirmRequired(req);
      },
    };
  }

  private ensureNotAborted(): void {
    if (this.aborted) {
      throw new Error('Agent 执行已中止');
    }
  }

  private initMessages(knowledge?: string): AgentMessage[] {
    const messages: AgentMessage[] = [];
    messages.push({
      role: 'system',
      content: this.options.systemPrompt || DEFAULT_SYSTEM_PROMPT,
    });

    const server = this.toolContext.server;
    if (server) {
      messages.push({ role: 'system', content: this.buildServerContext(server) });
    }
    if (knowledge) {
      messages.push({ role: 'system', content: knowledge });
    }
    return messages;
  }

  private buildServerContext(server: ServerProfile): string {
    const lines = [
      '## 当前服务器上下文',
      `- 名称: ${server.name}`,
      `- 主机: ${server.ssh.host}`,
      `- 用户: ${server.ssh.username}`,
    ];
    if (server.description) lines.push(`- 描述: ${server.description}`);
    if (server.tags && server.tags.length > 0) {
      lines.push(`- 标签: ${server.tags.join(', ')}`);
    }
    return lines.join('\n');
  }

  private getTools() {
    return toolRegistry.getDefinitionsFiltered(this.options.tools);
  }

  private formatToolResult(result: ToolResult): string {
    if (!result.success) {
      return `工具执行失败: ${result.error ?? '未知错误'}`;
    }
    const output =
      result.output ??
      (result.data !== undefined ? JSON.stringify(result.data) : '');
    return output || '(无输出)';
  }
}
