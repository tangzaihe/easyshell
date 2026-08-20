# EasyShell 自动化测试框架

> 覆盖确定性核心场景（mock SSH + stub LLM + 临时 SQLite）。真机/LLM E2E 仍走 `npm run test:e2e`。

## 命令

| 命令 | 说明 |
|------|------|
| `npm test` / `npm run test:unit` | 核心单测+集成；会临时 `rebuild` better-sqlite3 到 Node ABI，结束后再 `electron-rebuild` |
| `npm run test:unit:watch` | 监听模式（需当前 ABI 已是 Node，或先 `npm run rebuild:node`） |
| `npm run test:e2e` | Playwright Electron 冒烟（真 SSH/LLM，可选） |
| `npm run test:all` | unit + e2e |

## 目录

```text
tests/
  setup.ts                 # mock electron.safeStorage
  helpers/
    mock-ssh.ts            # MockSSHManager
    stub-llm.ts            # StubLLM 队列
    temp-db.ts             # 临时 DatabaseManager
    fixtures.ts
  unit/
    ops-summarizer.test.ts
    compressor.test.ts
    profile-collector.test.ts
    db-knowledge.test.ts
    agent-engine.test.ts
    run-coordinator.test.ts
    ssh-pool.test.ts
    db-persist-tool.test.ts
    app-log.test.ts
    tools-registry.test.ts
```

## 已覆盖核心场景

| 域 | 手段 |
|----|------|
| 记忆 ops 脱敏/白名单 | 单测 |
| 上下文压缩 L1–L4 | 单测 |
| Profile TTL / sys_info 解析 / ensureProfile | mock SSH + 临时 DB |
| Knowledge 注入顺序与限流 | 临时 SQLite |
| Agent 编排（工具轮 + abort + knowledge 注入） | StubLLM |
| Agent runId / 确认卡 / 提权清理 | `AgentRunCoordinator` 单测 |
| SSH 池凭据变更重建 | `SSHPool` 单测 |
| 工具结果落库事务 | `persistToolStep` 单测 |
| 工具注册与 ssh_exec | mock SSH |

## 可测性约定（后续改动请遵守）

1. **可注入**：Agent 使用 `options.llm`；SSH 经 `ToolContext.sshManager`。
2. **纯逻辑优先**：记忆/压缩/摘要不进 React。
3. **新工具**：至少补「无 SSH 失败 + mock 成功」；若进 ops 白名单，补摘要断言。
4. **破坏性路径**：不进默认 unit；E2E/人工隔离环境。
5. **断言偏契约**：优先 `toolCallLog`、DB、返回结构，少依赖自然语言全文。

## 与人工/实验室测试边界

- **不在本框架默认范围**：真 PTY 手感、破坏性远程命令、模型「好不好」、跨 OS keychain 体验。
- **实验室**：`test:e2e` + 固定主机；需隔离 `userData`（后续可增强 fixture）。

## ABI 说明

`better-sqlite3` 在 Electron 与 Node 间 ABI 不同。`test:unit` 脚本会：

1. `npm rebuild better-sqlite3`（Node）
2. `vitest run`
3. `electron-rebuild`（恢复 Electron 开发）

若只跑 watch，请先 `npm run rebuild:node`，回到桌面开发前执行 `npm run rebuild`。
