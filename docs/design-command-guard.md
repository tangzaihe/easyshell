# EasyShell 命令安全策略（黑名单 / 高危确认）设计

> 对应现状：`AgentEngine` 仅在 system prompt 中声明「高风险先确认 / 不执行 rm -rf」等软约束，工具层无硬拦截。  
> 目标：在 **Agent / Playbook 工具执行路径** 上落地可配置、可审计的硬策略，贴合 EasyShell「LLM 驱动远程运维」场景。

## 1. 问题与边界

### 1.1 现状缺口

| 层 | 现状 | 风险 |
|----|------|------|
| System Prompt | 要求「先确认」「不执行恶意操作」 | LLM 可忽略；无强制等待确认 |
| `toolRegistry.execute` | 直接调 executor | 任意 `ssh_exec` 立即上机 |
| `service_manage` / `process_manage` | stop/restart/kill 无闸门 | 结构化高危同样直通 |
| `ssh_write_file` / upload | 无路径保护 | 可覆盖 `/etc/passwd`、SSH 配置等 |
| 交互式 xterm | 用户自行输入 | **不在本设计强制范围内**（见 §1.3） |

当前执行链路（无闸门）：

```
LLM tool_call → AgentEngine → toolRegistry.execute → SSH.exec / writeFile
```

### 1.2 业务场景（决定策略形态）

EasyShell 不是「禁一切 shell 的堡垒机」，而是 **运维助手**：

- 常见合法操作：读日志、查进程、改业务配置、重启 nginx/app、包管理、磁盘排查。
- 真正不可接受：销毁数据盘、整盘格式化、关机/重启整机、改 root 信任链、外泄凭据、不可逆批量删除。
- 产品形态：桌面端 Agent 对话 + CLI REPL + Playbook；用户对「自己敲终端」与「AI 代操作」的信任预期不同。

因此策略应是 **两档硬闸门**，而不是单一「黑名单字符串」：

| 档位 | 语义 | 行为 |
|------|------|------|
| **deny（黑名单）** | 禁止 AI/Playbook 代执行 | 直接返回失败，不调 SSH |
| **confirm（高危）** | 允许但必须人确认 | 暂停执行，等用户批准后再跑 |
| allow（默认） | 普通运维 | 直接执行 |

### 1.3 明确不在 MVP 范围

1. **交互式终端（xterm PTY）**：用户本人输入不拦截。可选后续「终端侧提示」但不做硬拦。
2. **完整 shell AST 解析 / 反混淆**：无法可靠挡住所有 `base64|sh`、嵌套替换；以「实用规则 + 偏保守」为主，并引导高危走结构化工具。
3. **服务端（SSH 对端）策略**：本策略在本地客户端生效；对端仍靠 OS 权限。

## 2. 设计原则

1. **硬拦截优先于 Prompt**：Prompt 保留引导；真正安全靠执行前 Policy Gate。
2. **共享核心、双入口一致**：逻辑放 `src/`，CLI 与 Electron 共用；禁止只在 renderer 做校验。
3. **工具维度 + 命令维度**：`ssh_exec` 靠命令模式；`service_manage` / `process_manage` / `ssh_write_file` 靠结构化规则。
4. **默认安全、可配置**：内置默认策略；用户可加规则、可调档位；**不可关闭内置 deny 核心集**（或需显式「高级解锁」且写审计）。
5. **可审计**：拦截/确认/放行均写入 `tool_call_logs`（或扩展字段），与现有运维记忆衔接。
6. **失败可解释**：返回明确 `error`（含命中规则 id），Agent 可向用户说明并改方案，而不是静默跳过。

## 3. 拦截点（架构）

在 `toolRegistry.execute` **之前**统一过闸（推荐挂在 Registry 或薄封装 `PolicyAwareRegistry`），保证 Agent / Playbook / 未来调用方都无法绕过。

```
LLM / Playbook
      │
      ▼
┌─────────────────────┐
│  CommandPolicyGate  │  ← src/safety/（新建）
│  evaluate(tool,args)│
└─────────┬───────────┘
          │
    ┌─────┼──────────────┐
    ▼     ▼              ▼
  allow  deny         confirm
    │     │              │
    │     └─ ToolResult  │ Electron: agent:confirm 往返
    │        success=false│ CLI: readline / --yes
    ▼                    ▼
 toolRegistry.execute ←──┘（批准后）
```

### 3.1 核心模块建议

| 路径 | 职责 |
|------|------|
| `src/safety/types.ts` | `RiskLevel`、`PolicyRule`、`PolicyDecision` |
| `src/safety/builtin-rules.ts` | 内置 deny / confirm 规则集 |
| `src/safety/matcher.ts` | 命令归一化 + 模式匹配 + 路径规则 |
| `src/safety/gate.ts` | `evaluate(tool, args, policy) → decision` |
| `src/safety/policy-store.ts` | 合并：内置 + 用户全局 + 服务器覆盖 |

Electron：

- 设置 / 每服务器策略 → SQLite（见 §6）
- `agent:confirmRequest` / `agent:confirmResponse`（或复用 `agent:event` + invoke）

CLI：

- `easyshell.config.yaml` 增加 `safety:` 段
- 环境变量 `EASYSHELL_SAFETY_ASSUME_YES=1` 仅用于自动化（仍 **不能** 绕过 deny）

### 3.2 AgentEngine 改造要点

当前 `engine.ts` 在 tool_call 后立刻 `toolRegistry.execute`。改为：

1. `decision = gate.evaluate(tool, args)`
2. `deny` → 构造失败 `ToolResult`，写入 messages，继续推理（让模型改方案）
3. `confirm` → `emit('confirm_required', …)`，`await approval`；拒绝则同 deny；批准再 execute
4. `allow` → 直接 execute

回调扩展（示意）：

```ts
onConfirmRequired?: (req: {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  ruleId: string;
  reason: string;
  risk: 'confirm';
}) => Promise<'approve' | 'deny'>;
```

桌面端：右栏弹出确认卡片（命令摘要 + 风险说明 + 批准/拒绝）；超时默认拒绝。

## 4. 规则模型

```ts
type RiskLevel = 'deny' | 'confirm' | 'allow';

interface PolicyRule {
  id: string;                    // 如 deny.rm-rf-root
  level: RiskLevel;
  /** 作用于哪些工具；缺省表示 ssh_exec 命令类 */
  tools?: string[];              // ['ssh_exec'] | ['service_manage'] | ['*']
  /** 命令子串 / 正则（对归一化后的 command） */
  pattern?: string;              // 正则源，默认 case-insensitive
  /** 结构化匹配（非 ssh_exec） */
  when?: {
    action?: string | string[];  // service: stop|restart ; process: kill
    service?: string | string[]; // 可选：禁止动 sshd
    pathPrefix?: string[];       // write/upload 敏感路径
    signal?: string[];           // 如 KILL/SIGKILL → confirm
  };
  reason: string;                // 展示给用户 / Agent
  enabled?: boolean;
  source?: 'builtin' | 'user' | 'server';
}
```

**匹配优先级**：同一次调用命中多条时，取最严：`deny > confirm > allow`。

**命令归一化（matcher）**（MVP 够用即可）：

- trim、压缩连续空白
- 去掉无害前缀：`sudo `（可选：sudo 本身升为 confirm）
- 统一部分写法：`rm -fr` ↔ `rm -rf` 等价检测
- 不追求完整 shell 解析；对 `;` `&&` `|` 拆段后 **逐段匹配**（任一段 deny 则整体 deny）

## 5. 默认规则目录（贴合运维场景）

### 5.1 deny（黑名单，不可代执行）

| id | 覆盖 | 说明 |
|----|------|------|
| `deny.disk.destroy` | `mkfs*`、`dd if=* of=/dev/*`、`shred` | 磁盘级销毁 |
| `deny.fs.wipe` | `rm -rf /`、`rm -rf /*`、`rm -rf /home`、`rm -rf /var`、`rm -rf /etc`（及等价 `-fr`） | 系统根/关键目录清空 |
| `deny.boot.power` | `shutdown`、`reboot`、`poweroff`、`halt`、`init 0/6` | 整机下电/重启 |
| `deny.user.trust` | 改 `/etc/passwd`、`/etc/shadow`、`/etc/sudoers*`；`userdel`/`passwd root` 等 | 账户信任链 |
| `deny.ssh.backdoor` | 写 `authorized_keys`、改 `sshd_config` 放宽策略（可先 deny 写路径） | 远程接管面 |
| `deny.crypto.wipe` | `iptables -F` + 关防火（可选先放 confirm）；`chmod -R 777 /` | 极端权限破坏 |
| `deny.exfil.curl-pipe` | `curl\|sh`、`wget\|sh`、`*|bash -c` 远程拉脚本执行 | 供应链式风险（可配置放宽） |

> 业务删除（如 `rm -rf /opt/myapp/cache`）**不应**进 deny，应进 confirm。

### 5.2 confirm（高危，需人确认）

| id | 覆盖 | 说明 |
|----|------|------|
| `confirm.rm` | `rm` / `rm -r` / `unlink`（非 deny 路径） | 删除类 |
| `confirm.mv-overwrite` | 覆盖系统路径的 `mv`/`cp` 到 `/etc`、`/boot` | |
| `confirm.pkg` | `yum remove`、`apt remove/purge`、`dnf remove` | 卸包 |
| `confirm.service.stop` | `service_manage` action ∈ stop/restart/disable | 结构化服务 |
| `confirm.service.sshd` | service 名匹配 `ssh`/`sshd` 的非 status | 防锁死 SSH |
| `confirm.process.kill` | `process_manage` action=kill | |
| `confirm.write.sensitive` | `ssh_write_file` / `ssh_upload` 路径 ∈ `/etc/**`、`/boot/**`、`~/.ssh/**`、systemd unit 目录 | |
| `confirm.firewall` | `ufw`/`firewall-cmd`/`iptables` 变更 | |
| `confirm.chmod.chown` | 递归 `chmod -R` / `chown -R` | |
| `confirm.crontab` | `crontab -`、写 `/etc/cron*` | |
| `confirm.docker.destroy` | `docker rm -f`、`docker system prune`、`kubectl delete`（若启用） | 容器编排破坏面 |

### 5.3 默认 allow（无需确认）

只读诊断：`sys_info`、`log_analyze`、`mem_check`、`network_trace`（非破坏）、`process_manage` list/find/top、`service_manage` status、`ssh_read_file`、`ssh_download`。

### 5.4 与现有工具的映射

| 工具 | 策略入口 |
|------|----------|
| `ssh_exec` | 对 `command`（拆段后）跑 pattern 规则 |
| `service_manage` | `when.action` / `when.service` |
| `process_manage` | kill → confirm；可对 pid=1 升 deny |
| `ssh_write_file` / `ssh_upload` | `when.pathPrefix` |
| `ssh_read_file` / `ssh_download` / `sys_info` / 只读诊断 | 默认 allow |
| Playbook 每步 | 同工具闸门；`requireConfirmation` 与策略 **叠加**（任一侧要求确认则确认） |

## 6. 配置与持久化

### 6.1 Electron（SQLite）

新增表（或 `app_settings` JSON）：

```sql
CREATE TABLE IF NOT EXISTS safety_policies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  scope       TEXT NOT NULL,          -- 'global' | 'server'
  server_id   INTEGER,                -- scope=server 时
  rules_json  TEXT NOT NULL,          -- PolicyRule[] 用户自定义
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
);
```

合并顺序：`builtin` ← 覆盖/追加 `global` ← 覆盖/追加 `server`。

UI（设置弹窗「安全策略」页）：

- 展示内置规则（只读说明 + 是否启用 confirm 类）
- 用户可增删自定义 pattern
- 每服务器可覆盖（例如生产机更严）

### 6.2 CLI（YAML）

```yaml
safety:
  assumeYes: false          # 仅跳过 confirm，永不跳过 deny
  extraRules:
    - id: user.deny.prod-db
      level: deny
      tools: [ssh_exec]
      pattern: "drop\\s+database"
      reason: "禁止删除数据库"
```

## 7. IPC / UI 行为（桌面端）

| 事件/通道 | 作用 |
|-----------|------|
| `agent:event` type=`confirm_required` | 推送待确认项（ruleId、reason、tool、args 摘要） |
| `agent:confirm` invoke `{ requestId, action: 'approve'\|'deny' }` | 用户响应 |
| 工具卡片 | deny 显示红色「已拦截」；confirm 显示待批准态 |

超时：建议 120s 无操作视为 deny，并 `abort` 该次工具调用（Agent 继续或结束由引擎策略定：建议注入失败结果后继续一轮说明）。

## 8. 审计

扩展 `tool_call_logs`（或 `result_output` 约定前缀）：

- `blocked_by: <ruleId>`
- `confirm: approved|denied|timeout`
- `decision: deny|confirm|allow`

`shouldArchiveOps` 对拦截事件也应记一条 ops_log，便于服务器记忆追溯。

## 9. 已知局限与缓解

| 局限 | 缓解 |
|------|------|
| `echo xxx \| base64 -d \| sh` 绕过 | 对 `\| sh`/`\| bash` 做 confirm/deny；文档声明非完备 |
| 拆段遗漏复杂 quoting | MVP 偏保守；后续可加强 |
| 用户用终端绕过 | 接受；产品文案区分「AI 代操作受策略约束」 |
| 合法大规模清理被拦 | 用户自定义规则降级，或单次批准 |

## 10. 落地里程碑

| 阶段 | 内容 |
|------|------|
| **M1（已实现骨架）** | `src/safety` + 内置 deny；接入 `toolRegistry.execute`；单元测试 |
| **M2（已完成）** | Electron 确认卡片 + `agent:confirm` IPC；confirm 不再降为 allow；超时默认拒绝 |
| **M3（部分完成）** | 系统设置「规则配置」+ 全局自定义规则；每服务器策略仍后续 |
| **M4（可选）** | 终端侧软提示；规则导入导出；「高级解锁内置 deny」 |

> 2026-08：deny 硬拦截与 **confirm 暂停确认** 均已接入 `toolRegistry` / `AgentEngine`。设置 UI 见 `docs/design-system-settings.md`。

## 11. 验收标准

1. Prompt 要求确认但未点批准时，高危工具 **不会** 触达 SSH。
2. `rm -rf /`、`mkfs`、`reboot` 等 → 稳定 deny，且 Agent 收到可读错误。
3. `systemctl restart nginx` / `process_manage kill` → confirm，批准后才执行。
4. `sys_info`、读日志 → 无弹窗直通。
5. CLI 与 Electron 对同一命令决策一致（同一套 builtin + 合并策略）。
6. 拦截/确认写入审计日志。

## 12. 非目标（再次强调）

- 不替代远端权限与 sudoers。
- 不做完整恶意代码检测。
- 不拦截用户手动 xterm 输入（MVP）。
