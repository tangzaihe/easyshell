# 测试计划：记忆系统最小可用改动（MVP）

> 范围：结构化 ops_log、知识注入限流、压缩器 L2 作用域、profile 自动采集（24h TTL）。  
> 原则：优先确定性单测；集成测验证写入/注入链路；E2E/手工覆盖真实 SSH 场景。  
> **不引入额外 LLM 调用**作为测试依赖（除可选冒烟）。

---

## 1. 目标与范围

### 1.1 要验证的行为

| ID | 能力 | 期望 |
|----|------|------|
| M1 | Ops 写入纠正 | 白名单工具结果 → 单行结构化 ops；助手回复不写 ops |
| M2 | Ops 脱敏 | password/token/私钥等被替换为 `[redacted]` |
| M3 | Ops 保留策略 | 单机最多保留 30 条；注入仅最近 10 条 |
| M4 | 知识注入顺序 | 用户备注 → 系统画像 → 近期运维（旧→新） |
| M5 | 压缩器 L2 | 窗口内最近 8 条 tool 保留较完整内容；更早/窗外单行化 |
| M6 | Profile 采集 | 缺失/过期时 `ensureServerProfile` 写入 os/cpu/memory/disk/collected_at |
| M7 | Profile 刷新 | `sys_info` 成功可刷新对应 profile 字段 |
| M8 | 触发不阻塞 | `agent:start` / `server:test` 采集失败不阻断主流程 |

### 1.2 非范围（本计划不强制）

- 向量检索、facts/constraints 新 category  
- CLI 记忆通路（已移除，仅桌面 SQLite）  
- 用 LLM 做记忆质量评判  
- 改 Electron UI 交互（除冒烟可见副作用）

---

## 2. 测试分层

```text
L0 单测（纯函数 / compressor / summarizer）  ← 必做，CI 友好
L1 模块集成（better-sqlite3 临时库 + 假 SSH） ← 必做
L2 手工 / 半自动（真实桌面 + 可选真实 SSH） ← 发布前
L3 E2E（可选，扩现有 smoke）                 ← 有环境再做
```

建议新增脚本（落地实现时）：

```bash
npm run test:unit          # node:test / vitest，覆盖 memory + compressor
npm run test:e2e          # 现有 playwright（可选加 memory 用例）
```

---

## 3. L0 单元测试用例

### 3.1 `electron/memory/ops-summarizer.ts`

| 用例 | 步骤 | 期望 |
|------|------|------|
| U-OPS-01 | `shouldArchiveOps('ssh_exec')` | `true` |
| U-OPS-02 | `shouldArchiveOps('ssh_read_file')` / `ssh_download` | `false` |
| U-OPS-03 | `summarizeOpsEvent({ tool:'ssh_exec', args:{command:'df -h'}, success })` | 含 `ssh_exec \| ok \| df -h`，有时间前缀 |
| U-OPS-04 | `service_manage` + `action/restart` + `service/nginx` | 摘要含 `restart nginx` |
| U-OPS-05 | command 含 `password=secret123` | 输出含 `[redacted]`，不含 `secret123` |
| U-OPS-06 | 超长 command（>80 字） | 摘要截断并带 `…` |
| U-OPS-07 | `success:false` + error | 行为 `fail`，摘要来自 error |

### 3.2 `electron/memory/profile-collector.ts`

| 用例 | 步骤 | 期望 |
|------|------|------|
| U-PF-01 | 无 profile → `isProfileStale` | `true` |
| U-PF-02 | `collected_at` 为 1h 前 | `false` |
| U-PF-03 | `collected_at` 为 25h 前 | `true` |
| U-PF-04 | `upsertProfileFromSysInfo` 解析 `## os` / `## cpu` 分段输出 | 对应 key upsert；写 `collected_at` |
| U-PF-05 | `category:'memory'` 单类 | 只更新 `memory` + `collected_at` |
| U-PF-06 | `success:false` | 不写库 |

> `ensureServerProfile` 用 mock `SSHManager`（固定 stdout）测 L1 更合适。

### 3.3 `electron/context/compressor.ts`

构造消息序列：若干 user/assistant + **12 条** tool（内容各不相同、均 <2000 字）。

| 用例 | 步骤 | 期望 |
|------|------|------|
| U-CP-01 | `maxWindowSize=20`, `keepRecentToolFull=8` | 窗口内最近 8 条 tool **不含** `[工具结果` 单行前缀（或仍含大段原文） |
| U-CP-02 | 同窗内更早的 tool | content 匹配 `/^\[工具结果/` |
| U-CP-03 | 总消息 > window → `summary` 非空 | 含「早期对话的压缩摘要」 |
| U-CP-04 | 超长 tool（>2000）在 keep 集合内 | L1 截断标记存在，但仍非 L2 单行 |
| U-CP-05 | 空历史 | `messages=[]`, `summary=''`, `savedPercent=0` |

---

## 4. L1 模块集成（临时 SQLite）

使用 `DatabaseManager` + 临时文件/`better-sqlite3` memory（若构造函数支持路径则用 `os.tmpdir()`）。

| 用例 | 步骤 | 期望 |
|------|------|------|
| I-DB-01 | 连续 `addOpsLog` 35 次 + `cleanOldOpsLogs(30)` | 剩余 30 |
| I-DB-02 | 写入 notes + profile + 15 条 ops → `getKnowledgeSummary(id, 10)` | 三段标题齐全；ops 恰好 10 行；顺序旧→新 |
| I-DB-03 | profile 含 `collected_at` | 摘要中**不出现** `collected_at` |
| I-DB-04 | mock SSH 返回固定 os/cpu/mem/disk → `ensureServerProfile` | 四字段 + collected_at 存在；再次调用（未过期）返回 `false` 且不重复打 SSH（可 spy） |
| I-DB-05 | 模拟 `onToolResult` 路径：白名单写 ops；`ssh_read_file` 不写 | ops 条数符合预期 |

可选：对 `agent.ts` 不直接测 IPC，用「抽取的纯函数/memory API」覆盖写入策略即可。

---

## 5. L2 手工验收清单（桌面）

前置：本地已配置一台可 SSH 服务器 + 可用 LLM。

| # | 操作 | 通过标准 |
|----|------|----------|
| H1 | 新服务器「测试连接」成功，等待数秒后 Agent 提问「这台机器系统概况」或打开知识/查 DB | `server_knowledge` 出现 profile；或第二轮对话 system 侧能用到画像 |
| H2 | Notes 写「禁止重启生产服务」→ 新开会话提问敏感操作 | Agent 回应体现该约束（或至少 `getKnowledge` IPC/UI 可见） |
| H3 | 让 Agent 执行一次无害 `ssh_exec`（如 `uname -a`） | DB ops_log 为 `时间 \| ssh_exec \| ok \| …`，**不是**助手长文截断 |
| H4 | 故意让命令摘要含假密码参数（测试环境） | ops 中为 `[redacted]` |
| H5 | 同会话连续两轮：先 `cat` 某短文件，再问「刚才文件里写了什么」 | 第二轮仍能答出要点（验证近期 tool 未被 L2 抹掉） |
| H6 | 断开网络/错误主机「测试连接」失败 | 应用不崩；无半残 profile 或可接受仅无 profile |
| H7 | 连续触发 >30 次可归档工具 | ops 总量稳定在 ≤30 |

查库快速方式（Windows）：

```text
%APPDATA%\easyshell\easyshell.db
→ 表 server_knowledge
```

---

## 6. L3 E2E（可选扩展）

在现有 `e2e/smoke.spec.ts` 串行套件后追加（需真实 SSH）：

| 用例 | 依赖 | 断言思路 |
|------|------|----------|
| E-MEM-01 | 测试连接成功后 | 经 preload/IPC `server:getProfile` 或 `getKnowledge` 非空（可在 fixture 暴露 evaluate） |
| E-MEM-02 | Agent 跑一轮简单 exec | 会话结束后 knowledge 含 `ssh_exec` |

若 IPC 未暴露给测试，可暂时用 `app.evaluate` 读 userData 下 SQLite（成本较高，L2 手工可替代）。

---

## 7. 回归与风险点

| 风险 | 检查 |
|------|------|
| 误改 LLM 配置字段（`baseURL` 等） | Agent 仍能正常对话一轮 |
| 后台 profile 采集与对话并发 | 偶发首轮无画像可接受；次轮应有 |
| ops 过吵（每个 sys_info 都记） | 观察噪音；必要时后续加去重（本 MVP 不强制） |
| 脱敏漏网 | 扩展 U-OPS-05 用例表 |

---

## 8. 通过标准（MVP Done）

- [ ] L0：U-OPS / U-PF / U-CP 全部通过  
- [ ] L1：I-DB-01～05 通过  
- [ ] L2：H1～H5 手工勾选通过（H6/H7 建议做）  
- [ ] `npm run build:electron` 通过  
- [ ] 无新增「助手全文 → ops_log」行为  

---

## 9. 建议落地顺序

1. 先补 L0（`ops-summarizer` + `compressor`，零 SSH）  
2. 再补 L1（临时 DB + mock SSH）  
3. 发布前跑 L2 手工清单  
4. 有稳定 e2e 环境再加 E-MEM-*  

预估：L0+L1 实现约 0.5～1 人日；L2 手工约 0.5 人日。
