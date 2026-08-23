/**
 * Agent 核心引擎
 * 继承 EventEmitter,实现「思考 → 工具调用 → 结果分析 → 继续推理」的多轮循环
 * 通过回调与 EventEmitter 向桌面端推送思考 / 工具 / 确认事件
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
import { DEFAULT_MAX_ITERATIONS } from './constants';
import { extractToolPurpose } from '../chat/tool-purpose';
import { summarizeToolArgs } from '../chat/tool-timeline';

const DEFAULT_SYSTEM_PROMPT = `你是一个专业的服务器运维智能助手(EasyShell Agent)。你的职责:
1. 理解用户的运维需求;
2. 区分两种意图,不要混用:
   - 问法(如何查看 / 用什么命令 / 怎么查 / 给我命令 / 要如何查看):不要调用任何工具,只给出可执行命令;
   - 代办(帮我查一下 / 去执行 / 看看现在有没有 / 帮我处理):才调用工具,并根据结果给出结论;
3. 对多步骤代办任务,分步执行并逐步汇报进展。

操作原则:
- 问法类回复:把命令放在 Markdown 的 bash 代码围栏中,方便用户在终端一键执行;不要先替用户跑一遍再把同一条命令再贴出来;
- 代办时只采集回答问题所必需的最少信息,不要为了「全面」并行调用 sys_info/mem_check/process_manage/network_trace;
- 高风险操作(重启服务、删除文件、修改配置等)先说明意图;系统会按策略暂停确认;
- 工具执行失败时分析原因并尝试替代方案,不要盲目重试,也不要用另一个工具把同一命令再跑一遍「确认」;
- 已经用工具执行过的命令,不要再当作「你可以执行」的脚本重复输出,除非用户明确还要一份手跑命令;
- 写配置文件用 ssh_write_file。若权限不足，系统会在终端展示完整的 sudo tee heredoc（保留换行）。禁止把多行配置压成一行，禁止在交互 bash 里原样粘贴含 ! 的配置（如 !includedir）而不加保护;
- 若工具返回「已中止」或「历史扩展打断」，不要重发同一条命令，先向用户说明并等待指示。
- 每次调用工具必须填写 purpose 参数:用不超过 50 字的中文说明「这次调用要干什么」,方便用户审查(例如「查找 harness 安装目录」「删除残留配置」)。

工具选择(必须遵守,避免选错和滥调):
- 一次只调用完成当前问题所必需的工具;能回答就停止,不要追加总览;
- sys_info:只查宿主机一项概况,category 对准用户所问(磁盘=disk,发行版=os),禁止动辄 all;
- mem_check:仅内存/OOM/JVM/swap 专项,不要与 sys_info 同时扫;
- service_manage:仅 systemd 单元;查是否在跑用 status,不要用 restart 探测;
- log_analyze:文件日志 source=file+log_path;服务 journal 用 source=journal+unit,不要猜 /var/log/messages;
- docker_manage:所有 docker/compose 操作走这里,不要 ssh_exec 拼 docker;
- process_manage:宿主机进程;容器不用它;
- ssh_read_file/ssh_write_file:单个配置文件;日志不要 read 全文;
- ssh_upload:把用户已附加的本机文件传到远程。桌面端必须用 attachment_id,禁止编造 local_path;用户未附加文件时不要调用,请提示点击回形针。remote_path 填用户指定的远程目录(或完整文件路径)。不要读取附件内容;
- ssh_download:把远程文件拉到本机下载目录。不要用它阅读内容(阅读用 ssh_read_file / log_analyze);桌面端省略 local_path。结果只报告远程路径和大小,不要输出文件正文;
- network_trace:端口/连接/DNS/ping;网卡 IP 用 sys_info network;
- ssh_exec:仅当上述工具无法表达时使用,且一次一条命令;

安全原则:
- 系统已启用命令黑名单硬拦截与高危确认:命中黑名单的操作会被直接拒绝,不会在远程执行;命中高危规则的操作会暂停,等待用户批准后才执行;
- 需要 sudo / 提权的命令:直接调用 ssh_exec(可带 sudo)。应用会暂停并请用户在中间终端输入密码,不要改用 sudo -n 反复探测,也不要寻找 hermes 等旁路;
- 用户跳过或拒绝 sudo 授权后,向用户说明原因并给出可手动执行的命令,不要继续盲试提权;
- 不执行可能导致数据丢失的操作(如未经确认的 rm -rf);
- 不修改操作系统关键文件;
- 不执行任何恶意操作;
- 保持操作可追溯,重要操作给出明确记录。

请用简洁的中文回复用户。`;

const MAX_ITERATIONS_WRAPUP_PROMPT = `【系统】本轮已达到最大工具调用次数，任务可能未完成。请基于以上对话与工具结果，用简洁中文直接回复用户（不要再调用任何工具），必须包含：
1. 当前进度：已完成哪些步骤、关键结果或失败点；
2. 尚未完成的部分；
3. 后续建议：可回复「继续」从断点接着执行，或给出可手跑的命令。
说明：远程服务器上已执行的操作无法自动回滚，请如实说明已产生的变更。`;

export interface KnowledgeBundle {
  /** 服务器上下文(名称/主机/用户/描述/标签) */
  server?: ServerProfile;
  /** 服务器记忆档案文本(系统画像 + 运维日志 + 用户备注) */
  knowledge?: string;
}

export const AGENT_ABORT_MESSAGE = 'Agent 执行已中止';

export function isAgentAbortError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    name === 'AbortError' ||
    name === 'APIUserAbortError' ||
    /aborted|abort|中止/i.test(msg)
  );
}

export class AgentEngine extends EventEmitter {
  private llm: LLMChat;
  private options: AgentEngineOptions;
  private toolContext: ToolContext;
  private aborted = false;
  private abortController = new AbortController();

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

  getAbortSignal(): AbortSignal {
    return this.abortController.signal;
  }

  abort(): void {
    this.aborted = true;
    if (!this.abortController.signal.aborted) {
      this.abortController.abort();
    }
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
    this.abortController = new AbortController();
    const messages = this.initMessages(knowledge);
    if (history && history.length > 0) {
      messages.push(...history);
    }
    messages.push({ role: 'user', content: userInput });

    const maxIterations = this.options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    const toolCallLog: AgentResult['toolCallLog'] = [];
    let iterations = 0;

    while (iterations < maxIterations) {
      this.ensureNotAborted();
      iterations += 1;
      this.emit('thinking', iterations);
      this.options.onThinking?.(iterations);

      let response;
      try {
        response = await this.llm.chat(messages, this.getTools(), {
          signal: this.abortController.signal,
        });
      } catch (err) {
        if (this.aborted || isAgentAbortError(err)) {
          throw new Error(AGENT_ABORT_MESSAGE);
        }
        this.emit('error', err as Error);
        throw err;
      }
      this.ensureNotAborted();

      if (response.toolCalls && response.toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: response.content,
          reasoningContent: response.reasoningContent,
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
          this.options.onToolCall?.(toolName, args, {
            toolCallId: call.id,
            batch: response.toolCalls,
            reasoningContent: response.reasoningContent,
          });

          const start = Date.now();
          const result = await toolRegistry.execute(toolName, args, this.buildExecuteContext());
          const durationMs = Date.now() - start;

          this.emit('tool_result', toolName, result, args, durationMs);
          this.options.onToolResult?.(toolName, result, args, durationMs, {
            toolCallId: call.id,
          });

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

      this.ensureNotAborted();
      const content = (response.content ?? '').trim();
      const fallback =
        '模型没有返回任何回复（思考模式可能占满了输出额度）。请重试，或在模型设置中增大 Max Tokens。';
      const text = content || fallback;
      this.emit('assistant_text', text);
      this.options.onAssistantMessage?.(text);
      messages.push({ role: 'assistant', content: text });

      const result: AgentResult = {
        response: content,
        messages,
        toolCallLog,
        maxIterationsReached: false,
      };
      this.emit('done', result);
      return result;
    }

    const finalContent = await this.wrapUpMaxIterations(messages, toolCallLog, maxIterations);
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

  /**
   * 达最大迭代：再请求一次无工具回复，向用户交代进度与断点建议。
   * 远程操作无法自动回滚；会话历史已落库，用户发「继续」即可接着做。
   */
  private async wrapUpMaxIterations(
    messages: AgentMessage[],
    toolCallLog: AgentResult['toolCallLog'],
    maxIterations: number,
  ): Promise<string> {
    const localFallback = buildLocalProgressSummary(toolCallLog, maxIterations);
    try {
      this.ensureNotAborted();
      messages.push({ role: 'user', content: MAX_ITERATIONS_WRAPUP_PROMPT });
      const response = await this.llm.chat(messages, undefined, {
        signal: this.abortController.signal,
        disableThinking: true,
      });
      this.ensureNotAborted();
      // 若模型仍返回 tool_calls，忽略并走本地摘要
      if (response.toolCalls && response.toolCalls.length > 0) {
        return localFallback;
      }
      const content = (response.content ?? '').trim();
      return content || localFallback;
    } catch (err) {
      if (this.aborted || isAgentAbortError(err)) {
        throw new Error(AGENT_ABORT_MESSAGE);
      }
      return localFallback;
    }
  }

  private buildExecuteContext(): ToolContext {
    const onConfirmRequired = this.options.onConfirmRequired ?? this.toolContext.onConfirmRequired;
    const onPrivilegeHandoff =
      this.options.onPrivilegeHandoff ?? this.toolContext.onPrivilegeHandoff;
    if (!onConfirmRequired && !onPrivilegeHandoff) {
      return this.toolContext;
    }
    return {
      ...this.toolContext,
      onConfirmRequired: onConfirmRequired
        ? async (req) => {
            this.emit('confirm_required', req);
            return onConfirmRequired(req);
          }
        : undefined,
      onPrivilegeHandoff: onPrivilegeHandoff
        ? async (req) => {
            this.emit('privilege_required', req);
            return onPrivilegeHandoff(req);
          }
        : undefined,
    };
  }

  private ensureNotAborted(): void {
    if (this.aborted || this.abortController.signal.aborted) {
      throw new Error(AGENT_ABORT_MESSAGE);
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

/** 本地兜底进度摘要（LLM  wrap-up 失败时使用） */
export function buildLocalProgressSummary(
  toolCallLog: AgentResult['toolCallLog'],
  maxIterations: number,
): string {
  const lines: string[] = [
    `已达到最大迭代次数（${maxIterations}），任务未完全完成。`,
    '',
    '### 当前进度',
  ];
  if (toolCallLog.length === 0) {
    lines.push('- 本轮尚未成功完成任何工具调用。');
  } else {
    const recent = toolCallLog.slice(-12);
    for (const entry of recent) {
      const purpose = extractToolPurpose(entry.args);
      const detail = purpose || summarizeToolArgs(entry.tool, entry.args) || entry.tool;
      const status = entry.result.success ? '成功' : '失败';
      lines.push(`- [${status}] ${entry.tool}: ${detail}`);
    }
    if (toolCallLog.length > recent.length) {
      lines.push(`- …此前另有 ${toolCallLog.length - recent.length} 次工具调用`);
    }
  }
  lines.push(
    '',
    '### 后续建议',
    '- 直接回复「继续」，将基于当前会话断点接着执行剩余步骤。',
    '- 远程已执行的操作无法自动回滚；若需撤销，请说明要恢复的目标。',
  );
  return lines.join('\n');
}
