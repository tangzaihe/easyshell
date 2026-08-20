# EasyShell v1.1.0-SNAPSHOT 需求排期

| 项 | 内容 |
|----|------|
| 依据 | 架构师缺口分析（2026-08-18）+ [plan-p0-v1.md](./plan-p0-v1.md) 未闭环项 |
| 目标版本 | **1.1.0-SNAPSHOT**：熟人可分发、可更新、可排查；主路径质量债还掉最痛的几笔 |
| 不做什么 | P1 跳板 / 每机策略 / 审计导出；P2 Web / 语义记忆；崩溃上报到远端、用量埋点 |

v1.0 功能闭环已达标。「能跑通」不是问题。v1.1 收口的是 **可分发、可支持、可排查**，避免发给熟人后把时间花在「帮人 debug 一个你复现不了的问题」上。

---

## 1. 范围分层（已拍板）

发布渠道：**GitHub Releases**（`electron-updater` + `electron-builder` `publish.provider: github`）。

### 必须做（不做则 P0 仍未完成 / 分发不可用）

| ID | 交付物 | 完成标准 |
|----|--------|----------|
| **V1.1-1** | 根 README 作为对外主入口 | 陌生人只靠 README 知道定位、安装、SmartScreen、更新、说明书入口 |
| **V1.1-2** | GitHub Releases 自动更新渠道 | `electron-builder.yml` 启用 `publish`；打包后设置页不再因「未配置更新源」而永久失败；无 Release 时给出「还没有发布包」而非崩溃 |
| **V1.1-3** | SmartScreen / 未签名安装说明 | 说明书写清 Windows「仍要运行」绕过步骤；明确当前无代码签名证书 |

### 强烈建议（质量 / 支持成本）

| ID | 交付物 | 完成标准 |
|----|--------|----------|
| **V1.1-4** | SSH 池凭据变更重建连接 | 改密码/密钥后 `acquire` 不再复用旧连接；改 host/user 时释放旧连接 |
| **V1.1-5** | Agent 编排 abort / 竞态 / 确认清理可测 | 从 `electron/ipc/agent.ts` 抽出 `AgentRunCoordinator`，单测覆盖 abort、迟到 runId、确认/提权清理 |
| **V1.1-6** | 主进程写库热路径事务化 | 工具结果的消息 + 调用日志 + ops 在同一事务内写入；清理旧 ops 移出热路径 |
| **V1.1-7** | 本机诊断日志（不上报） | `userData/logs/easyshell.log` 记录未捕获异常与 Agent 错误；设置 → 帮助可打开日志目录 |
| **V1.1-8** | `maxIterations` 默认 16 | 长排查少被 10 轮硬截断；文案仍提示已达上限 |

### 本版本明确不做（个人 MVP 不阻断）

- 代码签名证书（只文档化 SmartScreen）
- 远端崩溃上报 / DAU 埋点
- SQLite 迁到 worker / 全异步（事务化是本轮的最低有效动作）
- `sandbox: true`、IPC zod 校验、schema 迁移框架、全局单例拆除
- 跳板、每机策略、审计导出、语义/向量记忆、多 Agent 并发

---

## 2. 实施顺序

```
V1.1-1 README / 说明书
    │
    ├─► V1.1-2 GitHub publish + 更新文案
    │
    ├─► V1.1-3 SmartScreen 说明（与说明书同一批）
    │
    ├─► V1.1-4 SSH 池凭据指纹          ─┐
    ├─► V1.1-5 AgentRunCoordinator 单测 ─┼─► npm run test:unit
    ├─► V1.1-6 写库事务                 ─┤
    ├─► V1.1-7 本机日志                 ─┘
    │
    └─► V1.1-8 maxIterations
            │
            └─► 版本号 1.1.0-SNAPSHOT → 验收清单
```

---

## 3. 发布与更新（GitHub）

1. `package.json` `repository` 指向 GitHub 仓库；`electron-builder.yml` `publish.provider: github`。
2. 打安装包：`npm run dist`（不上传）。上传 Release：本机配置 `GH_TOKEN`（repo 权限）后 `npm run dist:publish`。
3. Release 必须是 **published**（不能是 draft），安装包与 `latest.yml` 同一次发布。私有仓库的自动更新需要把 token 打进客户端，**本次不做**——仓库对 updater 可见即可（公开 repo，或公开的 Releases）。
4. `1.1.0-SNAPSHOT` 是预发布号：已装 SNAPSHOT 的客户端会跟随后续 SNAPSHOT；正式 `1.0.x` **不会**被拉到 SNAPSHOT。熟人从 1.0 升到本快照请手动装一次新包。
5. 开发模式（`npm run dev`）仍不检查更新。

---

## 4. v1.1 验收清单

- [ ] 仓库根目录 `README.md` 写清定位、安装、SmartScreen、GitHub 更新、链到 `docs/user-guide.md`
- [ ] 打包产物内含 `app-update.yml`（github provider），设置 → 帮助「检查更新」不再是「未配置更新源」（无 Release 时提示还没有发布包）
- [ ] 说明书含 Windows SmartScreen 绕过步骤
- [ ] 改服务器密码后，Agent / 测试连接使用新凭据（单测：`ssh-pool`）
- [ ] `AgentRunCoordinator` 单测：abort 使旧 runId 失效、确认卡被 deny、新 run 不被旧事件污染
- [ ] 工具结果落库走事务（单测：消息与 tool_call_log 条数一致）
- [ ] 人为抛错后 `userData/logs` 有记录；设置页能打开日志目录
- [ ] `npm run test:unit` 通过
- [ ] `package.json` version 为 `1.1.0-SNAPSHOT`

任一项失败则不要把 SNAPSHOT 安装包当「可给熟人的 1.1」。
