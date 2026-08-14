# 上下文压缩器设计

> 对应技术文档 §6.5。四层确定性压缩,无额外 LLM 调用,目标降低 token 消耗 60%+。

## 动机

Agent 多轮对话中,工具输出(日志、进程列表、系统信息)可能很长,历史消息不断累积导致 token 成本飙升。压缩器在**主进程**对历史消息做确定性压缩,只把窗口内的消息 + 一段早期摘要注入 LLM 请求。

## 四层压缩策略

| 层 | 名称 | 做法 | 效果 |
|----|------|------|------|
| L1 | 工具输出压缩 | 超长 tool 消息按「头部 70% + 截断标记 + 尾部 30%」截断;用户消息超长截断 | 单条上限 2000 字符 |
| L3 | 滑动窗口 | 仅保留最近 N 条消息(默认 20) | 常量级请求体 |
| L2 | 轮次摘要 | 窗口外 tool 全部单行化;窗口内仅压缩「非最近 R 条」tool(默认 R=8) | 近期细节可追问 |
| L4 | 早期压实 | 窗口外的早期轮次合并为一行行摘要(用户提问/工具次数/结论) | 早期历史降为数百字符 |

执行顺序:**L1 → L3 切窗 → L2 → L4**。

## 结构合法性保证

- L1/L2 只**缩短 content**,不改动 `role` / `tool_call_id`,OpenAI function calling 的消息配对结构完整,请求始终合法。
- L4 将窗口外消息整体移除并生成独立摘要文本,调用方以 system 消息注入,因此窗口内不再存在悬空的 `tool_call_id`。

## 接口

```typescript
interface CompressionOptions {
  maxWindowSize?: number;        // 默认 20
  maxToolOutputChars?: number;   // 默认 2000
  maxMessageChars?: number;      // 默认 4000
  earlyCompactionEvery?: number; // 默认 8
  keepRecentToolFull?: number;   // 默认 8,窗口内保留完整 tool 输出条数
}

interface CompressResult {
  messages: AgentMessage[];   // 窗口内消息,可直接注入 LLM 请求
  summary: string;            // 早期对话摘要,作为 system 消息
  stats: {
    originalChars: number;
    compressedChars: number;
    savedPercent: number;
  };
}
```

## 使用位置

`electron/ipc/agent.ts` 在 `agent:start` 时:
1. 从数据库读取会话历史 → 压缩
2. 将 `compressed.messages` 作为历史注入引擎,`summary` + 服务器知识档案合并为 system 消息
3. 引擎每次完整运行结束后,把新消息写回数据库,下轮对话重新压缩

## 为什么不用 LLM 压缩

- 每次对话额外引入 1 次 LLM 调用,成本与延迟不可控;
- 确定性算法可测试、可复现、可审计;
- 工具输出多为结构化文本,截断 + 摘要已足够保留语义。
