# 服务器记忆系统设计

> 对应技术文档 §5.5、§6.3。为每台服务器建立长期记忆,跨会话保持上下文。

## 目标

让 Agent 在**新会话**里也能"记得"这台服务器:系统画像、历史运维动作、用户备注。无需用户每次重新介绍服务器环境。

## 数据模型

表 `server_knowledge`,按 `(server_id, category, key)` 唯一:

| category | key 示例 | 内容 |
|----------|----------|------|
| `profile` | os / cpu / memory / disk | 系统画像(首次连接自动采集) |
| `ops_log` | 时间戳 | 运维动作记录(Agent 自动归档) |
| `user_notes` | notes | 用户手写备注(NotesModal) |

## 写入来源

| 来源 | 触发点 | 写入 |
|------|--------|------|
| 系统画像 | `server:getProfile` 首次调用或主动采集 | `profile` 各 key |
| 运维日志 | `agent:onAssistantMessage` 回调 | `ops_log`(截断 200 字,保留最近 50 条) |
| 用户备注 | `server:saveNotes`(NotesModal) | `user_notes/notes` |

## 读取流程

`agent:start` 时组装知识档案:

```
getKnowledgeSummary(serverId) →
  ## 系统画像
  - os: CentOS 7 (Core)
  - cpu: 8 核
  ## 近期运维记录
  - 2026-08-07 10:04 | 清理了 /var/log 旧日志 (成功)
  ## 用户备注
  - 生产服务器,不要在业务高峰期重启
```

该文本作为 system 消息注入 AgentEngine,再叠加上下文压缩器的早期摘要。

## 安全与清理

- 运维日志只记录工具名 + 动作摘要,不落盘敏感命令内容;
- `cleanOldOpsLogs` 每台服务器保留最近 50 条,防止无限增长;
- 服务器删除时外键级联清理所有知识条目。

## 后续扩展

- 首次连接自动采集完整画像并落库(当前由 `getProfile` 按需生成);
- 画像定期刷新(如每 24h);
- 相似服务器画像聚类,用于跨服务器建议。
