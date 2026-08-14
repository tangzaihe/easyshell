/**
 * 上下文压缩器(四层确定性压缩,无额外 LLM 调用)
 *
 * L1 工具输出压缩  — 超长工具输出按「头部 + 摘要标记 + 尾部」截断
 * L3 滑动窗口      — 仅保留最近 N 条消息
 * L2 轮次摘要      — 窗口内除最近 R 条 tool 外压缩为单行;窗口外全部单行化
 * L4 早期压实      — 窗口外的早期轮次合并为一行行文字摘要
 *
 * 目标:降低 LLM token 消耗,同时保留近期工具细节供跨轮追问
 */
import { AgentMessage } from '../../src/types';

export interface CompressionOptions {
  /** 滑动窗口保留消息数,默认 20 */
  maxWindowSize?: number;
  /** 单条工具输出上限字符,默认 2000 */
  maxToolOutputChars?: number;
  /** 用户消息上限字符,默认 4000 */
  maxMessageChars?: number;
  /** 每多少条早期消息压实成一个摘要行,默认 8 */
  earlyCompactionEvery?: number;
  /** 窗口内保留完整内容(仅 L1)的最近 tool 条数,默认 8 */
  keepRecentToolFull?: number;
}

export interface CompressStats {
  originalChars: number;
  compressedChars: number;
  originalCount: number;
  compressedCount: number;
  savedPercent: number;
}

export interface CompressResult {
  /** 窗口内消息(保留完整结构,可直接注入 LLM 请求) */
  messages: AgentMessage[];
  /** 早期对话压缩摘要(作为 system 消息注入) */
  summary: string;
  stats: CompressStats;
}

const DEFAULT_OPTIONS: Required<CompressionOptions> = {
  maxWindowSize: 20,
  maxToolOutputChars: 2000,
  maxMessageChars: 4000,
  earlyCompactionEvery: 8,
  keepRecentToolFull: 8,
};

export class ContextCompressor {
  private options: Required<CompressionOptions>;

  constructor(options: CompressionOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  compress(messages: AgentMessage[]): CompressResult {
    const originalChars = totalChars(messages);

    // L1: 全局工具输出 / 用户消息压缩
    const afterL1 = messages.map((m) => this.compressMessage(m));

    // L3: 滑动窗口
    const splitAt = Math.max(0, afterL1.length - this.options.maxWindowSize);
    const earlyMsgs = afterL1.slice(0, splitAt);
    let windowMsgs = afterL1.slice(splitAt);

    // L2: 窗口外全部 tool 单行化;窗口内仅压缩「非最近 R 条」tool
    const earlyForSummary = earlyMsgs.map((m) => this.summarizeToolMessage(m));
    windowMsgs = this.applyL2InWindow(windowMsgs);

    // L4: 早期压实(基于已单行化的 early)
    const summary = this.compactEarly(earlyForSummary);

    const compressedChars = totalChars(windowMsgs) + summary.length;
    const compressedCount = windowMsgs.length + (summary ? 1 : 0);
    const savedPercent =
      originalChars === 0
        ? 0
        : Math.round(((originalChars - compressedChars) / originalChars) * 100);

    return {
      messages: windowMsgs,
      summary,
      stats: {
        originalChars,
        compressedChars,
        originalCount: messages.length,
        compressedCount,
        savedPercent,
      },
    };
  }

  /** 窗口内:最近 keepRecentToolFull 条 tool 保留 L1 结果,更早的 tool 做单行摘要 */
  private applyL2InWindow(windowMsgs: AgentMessage[]): AgentMessage[] {
    const keep = this.options.keepRecentToolFull;
    const toolIndexes: number[] = [];
    windowMsgs.forEach((m, i) => {
      if (m.role === 'tool') toolIndexes.push(i);
    });
    const keepSet = new Set(toolIndexes.slice(-keep));
    return windowMsgs.map((m, i) => {
      if (m.role !== 'tool' || keepSet.has(i)) return m;
      return this.summarizeToolMessage(m);
    });
  }

  /** L1:超长内容截断(保留头部 + 标记 + 尾部) */
  private compressMessage(m: AgentMessage): AgentMessage {
    if (m.role === 'tool' && m.content && m.content.length > this.options.maxToolOutputChars) {
      const limit = this.options.maxToolOutputChars;
      const head = m.content.slice(0, Math.floor(limit * 0.7));
      const tail = m.content.slice(-Math.floor(limit * 0.3));
      return {
        ...m,
        content: `${head}\n\n…(输出已截断 ${m.content.length} 字符 → ${limit})…\n\n${tail}`,
      };
    }
    if (m.role === 'user' && m.content && m.content.length > this.options.maxMessageChars) {
      return {
        ...m,
        content: m.content.slice(0, this.options.maxMessageChars) + '\n…(用户消息过长已截断)…',
      };
    }
    return m;
  }

  /** L2:tool 消息压缩为单行状态摘要(保留 tool_call_id 结构) */
  private summarizeToolMessage(m: AgentMessage): AgentMessage {
    if (m.role !== 'tool' || !m.content) return m;
    const failed = m.content.includes('工具执行失败') || m.content.includes('失败');
    const oneLine = m.content.replace(/\s+/g, ' ').trim();
    const preview = oneLine.slice(0, 120);
    const status = failed ? '失败' : '成功';
    const len = m.content.length;
    return {
      ...m,
      content: `[工具结果 ${status}] (${len}字符) ${preview}${len > 120 ? '…' : ''}`,
    };
  }

  /** L4:早期消息压实为摘要文本 */
  private compactEarly(early: AgentMessage[]): string {
    if (early.length === 0) return '';
    const lines: string[] = [];
    let group: AgentMessage[] = [];

    const flush = () => {
      if (group.length === 0) return;
      lines.push(`- ${summarizeGroup(group)}`);
      group = [];
    };

    for (const m of early) {
      group.push(m);
      if (group.length >= this.options.earlyCompactionEvery) flush();
    }
    flush();

    return `以下为早期对话的压缩摘要(细节已省略):\n${lines.join('\n')}`;
  }
}

function summarizeGroup(group: AgentMessage[]): string {
  const userText = group.find((m) => m.role === 'user')?.content?.replace(/\s+/g, ' ').slice(0, 80);
  const toolCount = group.filter((m) => m.role === 'tool').length;
  const assistantText = group
    .find((m) => m.role === 'assistant' && !m.toolCalls && m.content)
    ?.content?.replace(/\s+/g, ' ')
    .slice(0, 80);
  const failed = group.some((m) => m.role === 'tool' && m.content?.includes('失败'));

  const parts: string[] = [];
  if (userText) parts.push(`用户: ${userText}`);
  if (toolCount > 0) parts.push(`调用工具 ${toolCount} 次${failed ? '(含失败)' : ''}`);
  if (assistantText) parts.push(`结论: ${assistantText}`);
  return parts.join('; ') || '(空轮次)';
}

function totalChars(messages: Array<{ content?: string | null }>): number {
  return messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
}
