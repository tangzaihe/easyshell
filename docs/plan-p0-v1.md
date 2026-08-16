# EasyShell P0 开发实现计划（v1.0 收口）

| 项 | 内容 |
|----|------|
| 依据 | [product-mvp-analysis.md](./product-mvp-analysis.md) §6.3 + §7 P0 |
| 目标版本 | **v1.0**：熟人工程师安装后 15 分钟内完成「一机一模型并成功对话」 |
| 不做什么 | P1 跳板 / 每机策略 / 审计导出；P2 Web；崩溃上报与用量统计 |

本文把分析文档里的 P0 收成 **5 条可交付工作流**，按依赖排序。做完即视为个人桌面 MVP 可完整交付，可对外给熟人安装。

---

## 1. P0 范围（必须全部完成）

分析文档有两处 P0，合并后如下（缺一不可）：

| ID | 交付物 | 来源 | 现状 |
|----|--------|------|------|
| **P0-1** | 首次使用引导：无服务器 / 无模型时三步设置；检测模型是否支持工具调用 | §6.3-1 | 中栏可勾选进度；模型页「测试工具调用」；右栏空态引导 |
| **P0-2** | 用户说明书：安装、加机器、确认 vs sudo、终端不受策略约束 | §6.3-2 | `README.md`、`docs/user-guide.md`、设置 → 帮助 |
| **P0-3** | 空状态与失败可理解：连接失败、LLM 无 tool call、策略 deny 用产品语言 | §6.3-3、§7 | `toUserErrorMessage`；三栏空态按钮；deny「已拦截」 |
| **P0-4** | 对外品牌一律 EasyShell | §6.3-4 | UI / README / 概述已统一；允许「曾用名 SmartShell」一句 |
| **P0-5** | Windows 自动更新 | §7 P0、§6.2 | `electron-updater`；无 publish 时「未配置更新源」 |

成功线（§8）：安装后 15 分钟走通主路径；首次会话能完成一次真实排查或重启；安全边界写进说明书。

---

## 2. 推荐实施顺序

```
P0-4 品牌统一（0.5 天，无依赖）
    │
    ├─► P0-3 空状态 + 可读错误（2–3 天）
    │       │
    │       └─► P0-1 首次引导 + 工具调用探测（3–4 天，依赖设置页与错误文案）
    │
    ├─► P0-2 用户说明书（与 P0-3/P0-1 并行，1–2 天）
    │
    └─► P0-5 Windows 自动更新（独立，2–3 天；需先定发布渠道）
```

单人全职大约 **8–12 个工作日**。不要插入 P1。

---

## 3. 分项实现计划

### P0-4 文档与对外文案统一为 EasyShell

**目的：** 给出去的安装包、说明书、技术概述不再混用 SmartShell。

**改动：**

- `docs/project-overview.md`：标题、概述、目录树产品名改为 EasyShell；历史句可保留「曾用名 SmartShell」。
- `docs/design-desktop-mvp.md`：首行「基于 smartshell」改为「基于 EasyShell v0.2」。
- `AGENTS.md`：去掉「some types/docs still say SmartShell」或改为「历史文档已统一」。
- 全库检索用户可见字符串：`SmartShell` / `smartshell/` 目录示例。数据库文件名已是 `easyshell.db`，不要改表结构。
- **不改** 类型/内部标识里无用户可见的历史名（若代码里已无 `SmartShellConfig` 则无需动类型）。

**完成标准：** 安装包名、窗口标题、说明书、`project-overview` 对外章节只出现 EasyShell；`rg -i smartshell` 仅允许「曾用名」一句。

---

### P0-3 空状态与失败可理解

**目的：** 失败时用户知道下一步，而不是看到堆栈或英文 errno。

#### 3.1 错误映射（共享，供 UI 与引导复用）

新增例如 `src/errors/user-message.ts`（或 `electron/errors.ts`）：把底层错误编成短中文 + 建议动作。

| 场景 | 识别 | 对用户说 |
|------|------|----------|
| SSH 拒绝连接 | `ECONNREFUSED` / 端口 | 连不上该地址和端口。检查主机、端口、本机网络。当前版本不支持跳板机。 |
| SSH 超时 | `ETIMEDOUT` / `EHOSTUNREACH` | 网络超时或主机不可达。 |
| 认证失败 | ssh2 auth | 用户名、密码或密钥不正确。 |
| LLM 401/403 | HTTP status / invalid api key | API Key 无效或无权限。到系统设置 → 模型列表检查。 |
| LLM 连不上 | `ECONNREFUSED`、Ollama | 模型服务连不上。本地 Ollama 是否已启动？ |
| 模型名无效 | 404 model | 模型名不正确，或该服务不提供此模型。 |
| 未配置模型 | 已有抛错 | 保持；引导到模型页。 |
| 策略 deny | `formatDenyError` 已有 | 对话里展示「已拦截 + 原因」，不要像崩溃。 |
| 无 tool calling | 探测失败或一轮结束从未出现 tool_calls 且用户是代办意图 | 当前模型可能不支持工具调用。换一个兼容 OpenAI function calling 的模型。 |

SSH 连接：`electron/ipc/terminal.ts` / `server:test` 的 catch 走映射后再 `setConnection.error` 和 `message.error`。  
LLM：`src/llm/provider.ts` 或 `electron/ipc/agent.ts` 在 `chat()` 失败时映射，经 `agent:event type=error` 推到右栏（不要只 toast 原始 `err.message`）。

#### 3.2 三栏空状态补齐按钮

现状：中栏已有「开始使用 EasyShell」三步；右栏无服务器时只有「请先选择一台服务器」，无按钮；有服务器无模型时有「配置模型」。

- 右栏无服务器：按钮「添加服务器」（打开表单，与左栏一致）。
- 右栏无模型：保持「配置模型」，文案改为「先添加并激活一个支持工具调用的模型」。
- 左栏「暂无服务器」：补充一句「添加后点选即可打开中间的终端」。
- 策略 deny：工具卡片已有拦截态则核对文案是否含 `reason`；缺则补。

**完成标准：** 人为制造「错密码 / 错端口 / 错 API Key / 未配模型」四种失败，界面上都能读懂且有下一步；toast 与横幅不出现 `at AgentEngine` 或整段 JSON。

**测试：** 单测覆盖错误映射表（输入 Error / 状态码 → 固定中文）。E2E 可选：空库启动看到引导按钮。

---

### P0-1 首次使用引导 + 工具调用探测

**目的：** 零配置启动时，用户被带着完成「服务器 + 模型」，并知道这个模型能不能代操作。

#### 1.1 首次引导（不另做全屏 Wizard）

在现有三栏上加强，避免第二套布局：

1. 启动后若 `servers.length === 0` **或** 无激活模型：中栏保持 `CenterEmpty`，步骤改为可勾选进度：
   - 步骤 1 添加服务器（已有按钮）
   - 步骤 2 配置并激活模型
   - 步骤 3 点选服务器，右侧发一句「帮我看一下系统负载」
2. 两步都完成后，不再强调空态标题「开始使用」，回到正常终端。
3. `app_settings` 增加 `setup.dismissed`（用户可跳过）；**不**在未配模型时静默允许发对话（现有 `agent:start` 已抛「未配置 LLM」）。

设置弹窗：无模型时从引导点「配置模型」进入，应落在「模型列表」页（`setSettingsOpen(true, 'models')`，中栏空态里「配置模型」目前进默认页，需改成 `models`）。

#### 1.2 测试工具调用

在 **系统设置 → 模型列表**：

- 对当前编辑 / 已激活模型提供按钮「测试工具调用」。
- IPC 例如 `llm:probeTools`：用该配置发一次带 `tools` 的 chat，`tool_choice: required` 或内置 ping 工具；**不连 SSH**。
- 结果：
  - 成功：`模型支持工具调用，可以开始运维对话。`
  - HTTP/密钥失败：走 P0-3 映射。
  - 200 但无 `tool_calls`：`该模型接口可用，但不支持工具调用。Agent 只能聊天，不能代执行。请换 GPT/兼容 function calling 的模型，或检查是否用了不支持 tools 的路由。`

保存模型成功后可自动跑一次探测（失败不阻断保存，用警告条）。

**完成标准：** 全新 `userData` 启动 → 加一台机 → 加模型 → 点测试通过 → 选中服务器 → 右栏能发消息。未测或探测失败时，右栏空态提示「尚未确认工具调用」。

**测试：** `llm:probeTools` 用 StubLLM：有 tool_calls / 无 tool_calls / 401 三条单测。

---

### P0-2 用户说明书

**目的：** 熟人安装前能看懂产品边界；应用内能打开同一份说明。

**交付文件：**

1. 仓库根目录 `README.md`（对外主入口，中文）。
2. `docs/user-guide.md`（稍完整，README 链过来）。

**必须写清的章节：**

| 章 | 内容 |
|----|------|
| 这是什么 | 会 SSH 的人用的桌面运维 Copilot；不是堡垒机、不是 Ansible。 |
| 安装 | Windows 用 NSIS；需要自备 LLM（OpenAI 兼容或 Ollama）。 |
| 第一次使用 | 对应 P0-1 三步。 |
| 加服务器 | 密码 / 密钥；**不支持跳板**。 |
| 加模型 | 必须支持 function calling；用「测试工具调用」。 |
| AI 代操作 vs 自己敲终端 | 黑名单/确认只约束右侧 Agent；中间 xterm **不拦截**。 |
| 确认卡片 | 120 秒超时 = 拒绝；内置 deny 关不掉。 |
| sudo | 密码只在中间终端输入，不进对话、不落库。 |
| 数据存在哪 | 本机 `userData` + 系统钥匙串/DPAPI；笔记本丢失则凭据有风险。 |
| 不适合 | 生产核心库作为官方路径、Windows 远端、多人协作。 |

应用内：系统设置增加「帮助」入口，或左栏齿轮旁「使用说明」，用 `shell.openExternal` 打开打包进 `extraResources` 的 `user-guide.md` 转 HTML，或打开项目 README URL。P0 最低线：**能从设置打开说明书**（本地文件即可，不必做精美帮助站）。

**完成标准：** 未参加过开发的人只靠 README 能装上并走通主路径；读完知道「终端里自己敲的命令产品不管」。

---

### P0-5 Windows 自动更新

**目的：** 熟人装上后能收到 v1.0.x 修复，避免版本碎片。

**前提（需你拍板，否则做不完）：**

- 更新包托管：GitHub Releases / 自有 HTTPS 静态目录（`latest.yml` + nsis 安装包）。
- 仓库或 CI 能打带 version 的安装包。

**实现：**

1. 依赖 `electron-updater`；`electron-builder.yml` 配置 `publish`（generic 或 github）。
2. 主进程：启动后静默检查（可延迟 10s）；有更新则通知渲染进程。
3. 系统设置 → 外观页底部或独立「关于」：当前版本、`检查更新`、下载进度、退出并安装。
4. IPC：`app:getVersion` / `app:checkUpdate` / `app:quitAndInstall` + 事件 `update:available|progress|downloaded|error`。
5. 开发模式不检查。失败走 P0-3 可读错误（网络、无发布渠道）。

macOS/Linux 更新 **P0 不做**（§7 写明至少 Windows）。打包目标保持现有 nsis。

**完成标准：** 打两个递增 version 的 Windows 包，低版本能检出高版本并完成安装；无渠道时设置页说明「未配置更新源」而不是崩溃。

**测试：** 主进程更新逻辑可用 mock `autoUpdater` 单测状态机；真包升级作为手工验收。

---

## 4. 建议开发切片（按天）

| 顺序 | 切片 | 产出 |
|------|------|------|
| D1 | P0-4 | 文档/概述无对外 SmartShell |
| D1–D3 | P0-3 | 错误映射 + 三栏空态按钮 + deny/LLM 错误进对话 |
| D3–D6 | P0-1 | 引导步骤状态、设置落到模型页、`llm:probeTools` |
| D4–D5（并行） | P0-2 | README + user-guide + 设置「使用说明」 |
| D6–D8 | P0-5 | updater + 关于/检查更新（渠道就绪后） |
| D9 | 验收 | 对照下方清单走一遍全新安装 |

---

## 5. v1.0 验收清单（P0 完整交付）

用一台未用过 EasyShell 的 Windows 机（或清掉 `userData`）：

- [ ] 安装包窗口标题与快捷方式为 EasyShell
- [ ] 首次打开中栏能看懂三步，并能点「添加服务器」「配置模型」
- [ ] 无模型时发对话有人话提示，并指向设置
- [ ] 模型保存后可「测试工具调用」，失败原因可读
- [ ] 错误密码 / 错误端口：中栏或测试连接给出中文原因 + 下一步
- [ ] 错误 API Key：右栏或设置给出中文原因
- [ ] 能完成一次「帮我看看磁盘/负载」类代办（模型需真支持 tools）
- [ ] 高危操作出现确认卡；deny 有原因
- [ ] 设置或 README 写明：终端手动输入不拦截；不支持跳板
- [ ] 从应用内能打开使用说明
- [ ] （渠道就绪时）设置里能检查 Windows 更新

任一项失败则 P0 未完整交付，不要宣布 v1.0。

---

## 6. 明确不做（避免范围膨胀）

- 跳板 / ProxyJump、每服务器策略、审计导出（P1）
- 崩溃上报、埋点 DAU（§4.5 提到「未见」，但不是 §6.3 必做）
- macOS/Linux 自动更新
- 全屏独立 Onboarding 动画、账号系统
- 把说明书做成独立网站

---

## 7. 关键文件（开工索引）

| 工作流 | 主要落点 |
|--------|----------|
| P0-1 | `renderer/.../TerminalPanel.tsx`（CenterEmpty）、`AgentPanel.tsx`、`ModelsPane.tsx`、`electron/ipc/llm.ts`、`electron/db` `app_settings` |
| P0-2 | `README.md`、`docs/user-guide.md`、`SettingsModal.tsx` / 新 Help 入口、`electron/main.ts` `shell.openPath` |
| P0-3 | 新建错误映射模块、`electron/ipc/terminal.ts`、`electron/ipc/agent.ts`、`src/llm/provider.ts`、三栏 Empty |
| P0-4 | `docs/project-overview.md`、设计文档抬头、`AGENTS.md` |
| P0-5 | `package.json`、`electron-builder.yml`、`electron/main.ts`、preload `app`/`update` 频道、设置「关于」 |
