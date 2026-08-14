# SmartShell 项目技术文档



> **版本**: v0.2.0 | **日期**: 2026-08-13 | **许可证**: MIT



---



## 目录



1. [项目概述](#1-项目概述)

2. [整体架构](#2-整体架构)

3. [技术栈](#3-技术栈)

4. [目录结构](#4-目录结构)

5. [核心模块详解](#5-核心模块详解)

   - 5.1 [类型系统](#51-类型系统-srctypesindexts)

   - 5.2 [配置加载器](#52-配置加载器-srcconfigloaderts)

   - 5.3 [SSH 连接管理](#53-ssh-连接管理-srcsshmanagerts)

   - 5.4 [LLM 适配层](#54-llm-适配层-srcllmproviderts)

   - 5.5 [Agent 引擎](#55-agent-引擎-srcagentenginets)

   - 5.6 [工具注册表与内置工具](#56-工具注册表与内置工具)

   - 5.7 [Playbook 执行器](#57-playbook-执行器-srcplaybookexecutorts)

   - 5.8 [CLI 入口](#58-cli-入口-srccliindexts)

6. [Electron 桌面端](#6-electron-桌面端)

   - 6.1 [主进程](#61-主进程-electronmaints)

   - 6.2 [Preload 桥接](#62-preload-桥接-electronpreloadts)

   - 6.3 [数据库管理](#63-数据库管理-electrondb)

   - 6.4 [IPC 处理器](#64-ipc-处理器-electronipc)

   - 6.5 [上下文压缩器](#65-上下文压缩器-electroncontextcompressorts)

7. [前端渲染层](#7-前端渲染层)

   - 7.1 [应用入口与全局状态](#71-应用入口与全局状态)

   - 7.2 [三栏布局](#72-三栏布局-renderersrcapptsx)

   - 7.3 [服务器面板](#73-服务器面板-serverpaneltsx)

   - 7.4 [终端面板](#74-终端面板-terminalpanelttsx)

   - 7.5 [AI 对话面板](#75-ai-对话面板-agentpanelttsx)

   - 7.6 [其他组件](#76-其他组件)

8. [数据模型](#8-数据模型)

9. [安全设计](#9-安全设计)

10. [构建与打包](#10-构建与打包)

11. [设计文档索引](#11-设计文档索引)

12. [后续扩展方向](#12-后续扩展方向)



---



## 1. 项目概述



SmartShell 是一个 **LLM 驱动的智能服务器运维 Agent**。用户通过自然语言对话，让 AI 自主编排 SSH 命令执行、文件传输、服务管理等运维操作。



项目从 CLI 工具起步（v0.1），已演进为 **Electron 桌面应用**（v0.2），采用 VSCode 风格的三栏布局（服务器列表 + SSH 终端 + AI 对话），同时保留了 CLI 交互能力和 Playbook 自动化执行能力。



### 核心能力



| 能力 | 说明 |

|------|------|

| **对话式运维** | 用户用自然语言描述需求，Agent 自动选择工具、执行操作、分析结果 |

| **SSH 终端** | 内嵌 xterm.js 终端，直接通过 SSH 连接远程服务器进行交互 |

| **远程文件管理** | SFTP 文件浏览、读取、编辑、上传、下载 |

| **Playbook 自动化** | YAML 格式的运维流程编排，支持多步骤、模板变量、错误策略 |

| **服务器长期记忆** | 自动采集系统画像、归档运维日志、支持用户备注，跨会话保持上下文 |

| **上下文压缩** | 四层确定性压缩策略，降低 LLM token 消耗 60%+，无额外 LLM 调用 |

| **多 LLM 后端** | 支持 OpenAI / Ollama / Anthropic / 任何兼容 OpenAI API 格式的服务 |

| **敏感数据加密** | SSH 密码/密钥/API Key 使用 Electron safeStorage 加密存储 |



---



## 2. 整体架构



```

┌─────────────────────────────────────────────────────────────────┐

│                      Electron 应用                               │

│                                                                 │

│  ┌────────────────────────────────────────────────────────────┐ │

│  │                   主进程 (Main Process)                     │ │

│  │                   Node.js / CommonJS                        │ │

│  │                                                            │ │

│  │  ┌────────────┐  ┌────────────┐  ┌──────────────────────┐ │ │

│  │  │ DB 管理器   │  │ SSH 引擎    │  │ Agent 引擎            │ │ │

│  │  │ SQLite     │  │ ssh2       │  │ LLM + ToolRegistry   │ │ │

│  │  │ safeStorage│  │ 连接池      │  │ AgentEngine          │ │ │

│  │  └────────────┘  └────────────┘  └──────────────────────┘ │ │

│  │                                                            │ │

│  │  ┌──────────────────────────────────────────────────────┐  │ │

│  │  │          IPC 处理器 (ipcMain.handle)                   │  │ │

│  │  │  server:*  → 服务器 CRUD + 文件操作                    │  │ │

│  │  │  terminal:* → SSH PTY 终端                             │  │ │

│  │  │  agent:*   → Agent 对话（流式事件推送）                │  │ │

│  │  │  llm:*     → LLM 配置 CRUD                            │  │ │

│  │  └──────────────────────────────────────────────────────┘  │ │

│  │                                                            │ │

│  │  ┌──────────────────────────┐                              │ │

│  │  │  上下文压缩器             │  工具输出压缩 + 轮次摘要      │ │

│  │  │  context/compressor.ts   │  + 滑动窗口                  │ │

│  │  └──────────────────────────┘                              │ │

│  └────────────────────────────────────────────────────────────┘ │

│                              ↕ IPC (contextBridge)               │

│  ┌────────────────────────────────────────────────────────────┐ │

│  │                   渲染进程 (Renderer Process)                │ │

│  │                   React 18 + Ant Design 5                   │ │

│  │                                                            │ │

│  │  ┌──────────┐  ┌──────────────┐  ┌───────────────┐        │ │

│  │  │ 左栏      │  │ 中栏          │  │ 右栏           │        │ │

│  │  │ 服务器列表 │  │ xterm.js 终端 │  │ Agent 对话    │        │ │

│  │  │ + 文件树   │  │ + 文件编辑    │  │ 消息流        │        │ │

│  │  └──────────┘  └──────────────┘  └───────────────┘        │ │

│  │                                                            │ │

│  │  ┌──────────────────────────────────────────────────────┐  │ │

│  │  │  底部状态栏: 服务器状态 | LLM 模型 | 时间              │  │ │

│  │  └──────────────────────────────────────────────────────┘  │ │

│  └────────────────────────────────────────────────────────────┘ │

└─────────────────────────────────────────────────────────────────┘

```



### 架构特点



1. **IPC 通信，非 HTTP/WebSocket** — 主进程直接持有 SSH 连接和 Agent 引擎实例，无网络端口暴露，无序列化开销

2. **核心引擎零改动复用** — `src/` 下的 AgentEngine、SSHManager、ToolRegistry 等模块从 CLI 迁移到 Electron 时改动率低于 5%

3. **双入口共存** — CLI (`src/cli/index.ts`) 和 Electron (`electron/main.ts`) 共享同一套核心引擎

4. **事件驱动** — AgentEngine 继承 EventEmitter，通过 `webContents.send()` 将流式事件推送到渲染进程



---



## 3. 技术栈



### 主进程 (Electron Main)



| 技术 | 版本 | 用途 |

|------|------|------|

| Electron | ^33.4.11 | 桌面应用框架 |

| TypeScript | ^5.7.3 | 类型安全 |

| better-sqlite3 | ^11.8.0 | 嵌入式数据库（同步 API，零配置） |

| ssh2 | ^1.16.0 | SSH/SFTP 协议实现 |

| openai | ^4.77.0 | LLM SDK（统一适配 OpenAI 兼容 API） |

| yaml | ^2.9.0 | YAML 配置解析 |



### 渲染进程 (Renderer)



| 技术 | 版本 | 用途 |

|------|------|------|

| React | ^18.3.1 | UI 框架 |

| Ant Design | ^5.23.0 | 组件库 |

| @xterm/xterm | ^5.5.0 | 终端模拟器 |

| @xterm/addon-fit | ^0.10.0 | 终端自适应大小 |

| zustand | ^5.0.3 | 轻量状态管理 |

| Vite | ^6.0.0 | 构建工具 |



### 开发工具



| 技术 | 用途 |

|------|------|

| electron-builder | 跨平台打包（macOS dmg / Windows nsis） |

| @electron/rebuild | 原生模块 Electron 兼容编译 |

| tsc-alias | TypeScript 路径别名解析 |

| concurrently | 并行启动 dev server |

| wait-on | 等待 Vite dev server 就绪 |



---



## 4. 目录结构



```

smartshell/

├── package.json                        # 根配置（Electron 主进程）

├── electron-builder.yml                # 打包配置

├── tsconfig.json                       # 核心库 TS 配置（ESM, bundler）

├── tsconfig.electron.json              # Electron TS 配置（CJS, node）

├── smartshell.config.example.yaml      # CLI 配置模板

├── .env.example                        # 环境变量模板

│

├── src/                                # 核心引擎层（CLI + Electron 共享）

│   ├── types/index.ts                  # 核心类型定义

│   ├── config/loader.ts                # YAML 配置加载 + 环境变量覆盖

│   ├── ssh/manager.ts                  # SSH/SFTP 连接管理 + 连接池

│   ├── llm/provider.ts                 # 多模型 LLM 适配层

│   ├── agent/engine.ts                 # Agent 核心引擎

│   ├── tools/

│   │   ├── registry.ts                 # 工具注册表（单例）

│   │   ├── ssh-tools.ts                # 7 个 SSH 运维工具

│   │   └── diagnostics.ts              # 4 个诊断分析工具

│   ├── playbook/executor.ts            # Playbook 执行器

│   └── cli/index.ts                    # CLI 入口（交互终端 + Playbook）

│

├── electron/                           # Electron 主进程

│   ├── main.ts                         # 应用入口，窗口创建

│   ├── preload.ts                      # contextBridge IPC 桥接

│   ├── db/

│   │   ├── schema.ts                   # SQLite 建表 SQL

│   │   ├── manager.ts                  # 数据库 CRUD 管理器

│   │   └── crypto.ts                   # safeStorage 加密封装

│   ├── ipc/

│   │   ├── server.ts                   # 服务器管理 IPC

│   │   ├── terminal.ts                 # SSH PTY 终端 IPC

│   │   ├── agent.ts                    # Agent 对话 IPC（含记忆系统）

│   │   └── llm.ts                      # LLM 配置 IPC

│   └── context/

│       └── compressor.ts               # 上下文压缩器

│

├── renderer/                           # 前端 React 应用

│   ├── index.html

│   ├── package.json                    # 前端独立依赖

│   ├── vite.config.ts

│   ├── tsconfig.json

│   └── src/

│       ├── main.tsx                    # React 入口（暗色主题）

│       ├── App.tsx                     # 三栏布局 + 拖拽调整

│       ├── stores/index.ts             # zustand 全局状态

│       ├── types/index.ts              # 渲染层类型定义

│       └── components/

│           ├── ServerPanel.tsx         # 左栏：服务器列表 + 文件树

│           ├── TerminalPanel.tsx       # 中栏：终端 + 文件编辑 Tab

│           ├── AgentPanel.tsx          # 右栏：AI 对话

│           ├── StatusBar.tsx           # 底部状态栏

│           ├── SettingsModal.tsx       # LLM 配置弹窗

│           ├── ServerFormModal.tsx     # 添加服务器弹窗

│           └── NotesModal.tsx          # 服务器备注弹窗

│

├── playbooks/                          # Playbook 示例

│   ├── server-init.yaml                # 服务器初始化（8 步流程）

│   └── health-check.yaml              # 健康巡检（9 步检查）

│

└── docs/                               # 设计文档

    ├── design-desktop-mvp.md           # 桌面客户端 MVP 设计

    ├── design-context-compression.md   # 上下文压缩设计

    ├── design-server-memory.md         # 服务器记忆系统设计

    ├── design-web-ui.md               # Web UI 架构设计（未来方向）

    └── project-overview.md             # 本文档

```



---



## 5. 核心模块详解



### 5.1 类型系统 (`src/types/index.ts`)



项目的类型契约中心，定义了全部核心接口：



| 类型 | 说明 |

|------|------|

| `LLMConfig` | LLM 配置（provider, baseURL, apiKey, model, temperature, maxTokens） |

| `SSHConfig` | SSH 连接配置（host, port, username, password/privateKey/privateKeyPath, passphrase） |

| `ServerProfile` | 服务器档案（name, ssh, description, tags, enabledTools） |

| `SmartShellConfig` | 全局配置（llm, servers, defaultTools, maxIterations, systemPrompt） |

| `AgentMessage` | Agent 消息（role, content, toolCallId, toolCalls） |

| `ToolCall` | 工具调用请求（id, type, function: {name, arguments}） |

| `ToolDefinition` | 工具定义（name, description, parameters: JSON Schema） |

| `ToolContext` | 工具执行上下文（server, sshManager, configPath） |

| `ToolResult` | 工具执行结果（success, output, error, data） |

| `ToolExecutor` | 工具执行函数签名 `(args, context) => Promise<ToolResult>` |

| `RegisteredTool` | 已注册工具（definition + executor） |

| `PlaybookStep` | Playbook 步骤（name, tool, args, onError, retries） |

| `Playbook` | Playbook 定义（name, description, target, steps, requireConfirmation） |

| `SSHManager` | SSH 会话管理器接口（exec, upload, download, readFile, writeFile, exists, disconnect） |

| `AgentResult` | Agent 执行结果（response, messages, toolCallLog, maxIterationsReached） |



### 5.2 配置加载器 (`src/config/loader.ts`)



CLI 模式的配置加载，支持多格式、环境变量覆盖：



- **配置搜索路径**: `smartshell.config.yaml` → `.yaml` → `.yml` → `.json` → `.smartshell.*`

- **环境变量覆盖**: `SMARTSHELL_LLM_API_KEY`、`SMARTSHELL_LLM_BASE_URL`、`SMARTSHELL_LLM_MODEL`、`SMARTSHELL_LLM_PROVIDER`

- **dotenv 集成**: 自动加载 `.env` 文件

- **服务器查找**: `findServer()` 支持按名称精确匹配 + 按标签模糊匹配



> 注意：Electron 桌面端不使用此模块，改为从 SQLite 数据库读取配置。



### 5.3 SSH 连接管理 (`src/ssh/manager.ts`)



基于 `ssh2` 库实现的 SSH/SFTP 连接管理，提供两个核心类：



#### SSHConnectionManager



实现 `SSHManager` 接口，封装单条 SSH 连接的所有操作：



| 方法 | 说明 |

|------|------|

| `connect()` | 建立 SSH 连接，支持密钥/密码两种认证方式 |

| `exec(command, options?)` | 执行远程命令，支持 cwd 和 timeout（默认 30s），超时自动 KILL |

| `upload(localPath, remotePath)` | SFTP 上传文件 |

| `download(remotePath, localPath)` | SFTP 下载文件（自动创建本地目录） |

| `readFile(remotePath)` | 读取远程文件内容 |

| `writeFile(remotePath, content, mode?)` | 写入远程文件（可设置权限） |

| `exists(path)` | 检查远程路径是否存在 |

| `disconnect()` | 关闭连接 |



认证方式优先级：`privateKey` > `privateKeyPath` > `password`



#### SSHPool



连接池管理器，按 `host:port:username` 维度缓存 SSH 连接：



- `acquire(config)` — 获取或创建连接（复用已有连接）

- `release(config)` — 释放特定连接

- `closeAll()` — 关闭所有连接



### 5.4 LLM 适配层 (`src/llm/provider.ts`)



使用 OpenAI SDK 作为统一客户端，兼容所有 OpenAI API 格式的模型服务：



```typescript

class LLMProvider {

  // 构造时传入 LLMConfig，内部创建 OpenAI client

  constructor(config: LLMConfig)



  // 聊天补全 + 工具调用

  async chat(messages: AgentMessage[], tools?: ToolDefinition[]): Promise<LLMResponse>

}

```



**支持的 Provider**：



| Provider | baseURL | 说明 |

|----------|---------|------|

| OpenAI | `https://api.openai.com/v1` | GPT-4o, GPT-4 等 |

| Ollama | `http://localhost:11434/v1` | 本地模型，数据不出服务器 |

| Anthropic | 兼容代理 | 通过兼容 OpenAI API 格式的代理接入 |

| Custom | 自定义 | 任何兼容 OpenAI API 格式的服务 |



`chat()` 方法自动将 `AgentMessage` 转换为 OpenAI 消息格式，将 `ToolDefinition` 转换为 OpenAI function calling 格式，并解析返回的 `tool_calls`。



### 5.5 Agent 引擎 (`src/agent/engine.ts`)



Agent 核心引擎，继承 `EventEmitter`，实现 **思考 → 工具调用 → 结果分析 → 继续推理** 的多轮循环。



#### 系统提示词



内置默认系统提示词定义了 Agent 的四大职责和操作/安全原则：



- **职责**: 理解运维需求 → 选择工具执行 → 分析结果给建议 → 多步骤分步执行

- **操作原则**: 先了解服务器状态、高风险操作前说明意图、失败时分析原因

- **安全原则**: 不执行数据丢失操作、不改系统关键文件、不执行恶意操作、保持可追溯性



#### 运行流程



```

engine.run(userInput, history?, knowledge?)

  │

  ├── 1. initMessages(knowledge)

  │     [system] 系统提示词

  │     [system] 服务器上下文（名称/主机/用户/描述/标签）

  │     [system] 服务器记忆档案（系统画像 + 运维日志 + 用户备注）

  │

  ├── 2. 注入历史消息（压缩后的滑动窗口 + 早期摘要）

  │

  ├── 3. 添加当前用户输入

  │

  └── 4. 迭代循环（maxIterations 次）

        │

        ├── emit('thinking', iteration)

        ├── response = llm.chat(messages, tools)

        │

        ├── 如果 response 有 toolCalls:

        │     ├── emit('tool_call', {tool, args})

        │     ├── 执行工具 → emit('tool_result', {tool, result, durationMs})

        │     ├── 记录到 toolCallLog

        │     └── continue（继续下一轮）

        │

        └── 如果无 toolCalls（任务完成）:

              ├── emit('assistant_text', content)

              ├── emit('done', result)

              └── return AgentResult

```



#### 事件



| 事件 | 参数 | 说明 |

|------|------|------|

| `thinking` | `iteration: number` | 每轮思考开始 |

| `tool_call` | `{tool, args}` | 工具调用开始 |

| `tool_result` | `{tool, result, args, durationMs}` | 工具调用完成 |

| `assistant_text` | `content: string` | LLM 返回文本 |

| `done` | `AgentResult` | 任务完成 |

| `error` | `Error` | 执行错误 |



#### 回调兼容



除了 EventEmitter，`AgentEngineOptions` 还支持回调函数（`onThinking`、`onToolCall`、`onToolResult`、`onAssistantMessage`），CLI 模式直接使用回调，Electron 模式监听事件。



### 5.6 工具注册表与内置工具



#### 工具注册表 (`src/tools/registry.ts`)



全局单例 `toolRegistry`，提供工具的注册、查询和执行：



| 方法 | 说明 |

|------|------|

| `register(name, definition, executor)` | 注册工具（重名报错） |

| `registerAll(tools[])` | 批量注册 |

| `get(name)` | 获取工具 |

| `getDefinitions()` | 获取所有工具定义（供 LLM function calling） |

| `getDefinitionsFiltered(names?)` | 按名称列表过滤工具定义 |

| `execute(name, args, context)` | 执行工具（异常自动捕获） |

| `has(name)` / `list()` | 检查存在 / 列出所有名称 |



#### SSH 运维工具 (`src/tools/ssh-tools.ts`)



7 个核心运维工具，通过 `resolveSSHManager()` 从连接池获取 SSH 连接：



| 工具 | 参数 | 说明 |

|------|------|------|

| `ssh_exec` | `command`, `cwd?`, `timeout?` | 在远程服务器执行 shell 命令 |

| `ssh_upload` | `local_path`, `remote_path` | SFTP 上传文件 |

| `ssh_download` | `remote_path`, `local_path` | SFTP 下载文件 |

| `ssh_read_file` | `path` | 读取远程文件内容 |

| `ssh_write_file` | `path`, `content`, `mode?` | 写入/覆盖远程文件 |

| `sys_info` | `category: all\|os\|cpu\|memory\|disk\|network\|process` | 采集系统信息 |

| `service_manage` | `service`, `action: start\|stop\|restart\|status\|enable\|disable` | 管理 systemd 服务 |



`sys_info` 工具根据 category 执行不同的系统命令组合（如 `cat /etc/os-release`、`nproc`、`free -h`、`df -h`、`ip addr`、`ps aux`），并格式化输出。



#### 诊断分析工具 (`src/tools/diagnostics.ts`)



4 个高级诊断工具，封装了更复杂的分析逻辑：



| 工具 | 参数 | 说明 |

|------|------|------|

| `log_analyze` | `log_path`, `mode: summary\|errors\|tail\|grep`, `keyword?`, `lines?` | 日志采集与分析 |

| `mem_check` | `target: system\|process\|jvm\|swap`, `pid?`, `jvm_tool?` | 内存使用分析 |

| `network_trace` | `target: ports\|connections\|dns\|latency`, `host?`, `port?` | 网络链路分析 |

| `process_manage` | `action: list\|find\|kill\|top`, `name?`, `pid?`, `signal?` | 进程管理 |



### 5.7 Playbook 执行器 (`src/playbook/executor.ts`)



YAML 格式的自动化运维脚本执行器，将多个工具调用编排为可重复执行的流程。



#### 执行流程



```

executePlaybook(playbook, context, callbacks?)

  │

  ├── 解析 target（支持 string 或 string[]）

  │

  └── 遍历 steps:

        ├── 模板变量替换 {{var}} → 实际值

        ├── onStepStart(step, index)

        ├── toolRegistry.execute(step.tool, args, context)

        ├── onStepComplete(step, index, result)

        │

        ├── 成功 → 继续下一步

        └── 失败:

              ├── onError=abort   → 中止，返回 abortReason

              ├── onError=continue → 继续下一步

              └── onError=retry   → 重试（retries 次）

```



#### Playbook 字段



| 字段 | 说明 |

|------|------|

| `name` | Playbook 名称 |

| `description` | 描述 |

| `target` | 目标服务器名称或标签（支持数组） |

| `steps[].tool` | 调用的工具名称 |

| `steps[].args` | 工具参数，支持 `{{var}}` 模板变量 |

| `steps[].onError` | 失败策略: `abort` / `continue` / `retry` |

| `steps[].retries` | 重试次数（`onError=retry` 时生效） |

| `requireConfirmation` | 执行前需要确认 |



### 5.8 CLI 入口 (`src/cli/index.ts`)



基于 `commander` 的 CLI 入口，提供三个命令：



| 命令 | 说明 | 示例 |

|------|------|------|

| (默认) | 交互式终端 | `smartshell --server web-prod-01` |

| `playbook <path>` | 执行 Playbook | `smartshell playbook playbooks/server-init.yaml` |

| `servers` | 列出已配置服务器 | `smartshell servers` |



交互式终端使用 `readline` 创建 REPL，通过回调函数实时输出 Agent 的思考过程、工具调用和结果，使用 `chalk` 着色。



---



## 6. Electron 桌面端



### 6.1 主进程 (`electron/main.ts`)



应用入口，负责：



1. **初始化数据库** — 在 `app.getPath('userData')` 下创建 `smartshell.db`

2. **创建窗口** — 1400x900，最小 800x500，`titleBarStyle: 'hiddenInset'`（macOS 原生红绿灯），深色背景 `#1e1e1e`

3. **注册 IPC 处理器** — server、llm、terminal、agent 四组处理器

4. **开发/生产模式切换** — 开发时加载 `http://localhost:5173`，生产时加载打包文件

5. **退出清理** — 发送 `terminal:killAll` 关闭所有 SSH 连接，关闭数据库



### 6.2 Preload 桥接 (`electron/preload.ts`)



通过 `contextBridge.exposeInMainWorld('api', api)` 安全地暴露 IPC API 给渲染进程。



安全配置：

- `contextIsolation: true` — 上下文隔离

- `nodeIntegration: false` — 禁用 Node.js 集成

- `sandbox: false` — 允许 preload 脚本使用 Node API



暴露的 API 分为四组：



| API 组 | 方法 |

|--------|------|

| `server` | list, get, create, delete, test, listDir, readFile, writeFile, getNotes, saveNotes, getKnowledge, getProfile |

| `terminal` | start, input, resize, kill, onData, onExit |

| `agent` | start, abort, onEvent, history, sessions, deleteSession |

| `llm` | list, create, update, delete, activate, active |



### 6.3 数据库管理 (`electron/db/`)



#### Schema (`schema.ts`)



6 张表：



| 表 | 说明 |

|------|------|

| `servers` | 服务器配置（name, host, port, username, auth_type, password BLOB, private_key BLOB, ...） |

| `llm_configs` | LLM 配置（name, provider, base_url, api_key BLOB, model, temperature, max_tokens, is_active） |

| `sessions` | AI 对话会话（id UUID, server_id, title） |

| `messages` | 消息记录（session_id, role, content, tool_calls, tool_call_id） |

| `tool_call_logs` | 工具调用审计日志（session_id, server_id, tool_name, arguments, result_output, success, duration_ms） |

| `server_knowledge` | 服务器知识档案（server_id, category, key, content, source） |



PRAGMA 配置：`journal_mode = WAL`（写前日志）、`foreign_keys = ON`（外键约束）



#### DatabaseManager (`manager.ts`)



封装全部 CRUD 操作，核心功能：



- **服务器管理**: listServers, getServer, insertServer, updateServer, deleteServer（含 ID 映射）

- **LLM 配置管理**: listLLMConfigs, getActiveLLMConfig, insertLLMConfig, activateLLMConfig

- **会话管理**: createSession, listSessions, deleteSession

- **消息管理**: insertMessage, listMessages

- **工具调用日志**: insertToolCallLog

- **知识档案**: upsertKnowledge, getKnowledgeSummary, getUserNotes, saveUserNotes, getProfile, cleanOldOpsLogs, hasProfile



`getKnowledgeSummary()` 按分类组装知识档案文本：

```

## 系统画像

- os: CentOS 7 (Core)

- cpu: 8 核

- memory: 总量 15G

## 近期运维记录

- 2026-08-07 10:04 | 清理了 /var/log 旧日志 (成功)

## 用户备注

- 生产服务器，不要在业务高峰期重启

```



#### 加密 (`crypto.ts`)



使用 Electron `safeStorage` API 加密敏感字段：



| 平台 | 底层实现 |

|------|---------|

| macOS | Keychain |

| Windows | DPAPI |

| Linux | libsecret |



纯 Node 环境 fallback 到 Base64（仅开发用，不具备安全性）。



加密字段：`servers.password`、`servers.private_key`、`servers.passphrase`、`llm_configs.api_key`



### 6.4 IPC 处理器 (`electron/ipc/`)



#### Server IPC (`server.ts`)



| IPC 频道 | 说明 |

|---------|------|

| `server:list` | 列出所有服务器（含 ID） |

| `server:get` | 按名称获取服务器 |

| `server:create` | 创建服务器（密码/密钥加密存储） |

| `server:update` | 更新服务器配置 |

| `server:delete` | 删除服务器 |

| `server:test` | 测试 SSH 连接 |

| `server:listDir` | 列出远程目录内容（SFTP） |

| `server:readFile` | 读取远程文件（限制 10MB） |

| `server:writeFile` | 写入远程文件 |

| `server:getNotes` | 获取用户备注 |

| `server:saveNotes` | 保存用户备注 |

| `server:getKnowledge` | 获取知识档案 |

| `server:getProfile` | 获取系统画像 |



#### Terminal IPC (`terminal.ts`)