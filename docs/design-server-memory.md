# 服务器记忆系统设计

> 对应技术文档 §5.5、§6.3。为每台服务器建立长期记忆,跨会话保持上下文。

## 目标

让 Agent 在**新会话**里也能"记得"这台服务器:系统画像、近期运维事件、用户备注。无需用户每次重新介绍服务器环境。

## 数据模型

表 `server_knowledge`,按 `(server_id, category, key)` 唯一:

| category | key 示例 | 内容 |
|----------|----------|------|
| `profile` | os / cpu / memory / disk / collected_at | 系统画像(连接成功或 sys_info 自动采集,24h TTL) |
| `ops_log` | 时间戳 | 结构化运维事件(工具白名单归档) |
| `user_notes` | notes | 用户手写备注(NotesModal) |

## 写入来源

| 来源 | 触发点 | 写入 |
|------|--------|------|
| 系统画像 | `server:test` / `agent:start` 后台 `ensureServerProfile`;或 `sys_info` 成功回调 | `profile` 各 key + `collected_at` |
| 运维日志 | `onToolResult` 白名单工具 | `ops_log` 单行:`时间 \| tool \| ok/fail \| 摘要`(脱敏,保留最近 30 条) |
| 用户备注 | `server:saveNotes`(NotesModal) | `user_notes/notes` |

### ops_log 白名单

`ssh_exec` / `ssh_upload` / `ssh_write_file` / `sys_info` / `service_manage` / `log_analyze` / `mem_check` / `network_trace` / `process_manage`

纯读工具(`ssh_read_file` / `ssh_download`)不归档。助手自然语言回复**不再**写入 ops_log。

## 读取流程

`agent:start` 时组装知识档案(`getKnowledgeSummary`):

```
## 用户备注
- 生产服务器,不要在业务高峰期重启
## 系统画像
- os: CentOS 7 (Core)
- cpu: 8 核
## 近期运维记录
- 2026-08-15 00:10 | ssh_exec | ok | 清理 /var/log 旧日志 | sess:a1b2c3d4
```

注入顺序:备注 → 画像 → 最近 N 条 ops(默认 10) → 再叠加上下文压缩器早期摘要。

## 会话内压缩(配套)

`ContextCompressor`:L1 截断 → L3 窗口 → L2 仅压缩窗口内非最近 tool / 窗口外全部 tool → L4 早期压实。  
窗口内最近 8 条 tool 保留较完整输出,便于跨轮追问。

## 安全与清理

- ops 摘要脱敏(password / token / private key 等替换为 `[redacted]`);
- `cleanOldOpsLogs` 每台服务器保留最近 30 条;
- 审计全量仍在 `tool_call_logs`;知识档案只保留短记忆;
- 服务器删除时外键级联清理所有知识条目。

## 实现位置

| 模块 | 路径 |
|------|------|
| ops 摘要 | `electron/memory/ops-summarizer.ts` |
| 画像采集 | `electron/memory/profile-collector.ts` |
| 组装/CRUD | `electron/db/manager.ts` |
| 写入挂钩 | `electron/ipc/agent.ts` / `server.ts` |

## 后续扩展

- `facts` / `constraints` 独立 category;
- 会话结束可选 LLM 提炼(默认仍确定性);
- CLI 共用记忆通路下沉 `src/memory`;
- 相似服务器画像聚类。
