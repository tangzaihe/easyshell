# EasyShell 桌面客户端 MVP 设计

> 对应技术文档 §6、§7。本设计基于 smartshell v0.2 架构,以 easyshell 为产品名落地。

## 目标

将 CLI 版智能运维 Agent 演化为 **Electron 桌面应用**,提供 VSCode 风格的三栏布局:

| 栏 | 内容 | 技术 |
|----|------|------|
| 左栏 | 服务器列表 + SFTP 文件树 | React + AntD Tree |
| 中栏 | xterm.js SSH 终端 + 远程文件编辑 | @xterm/xterm + textarea |
| 右栏 | AI 对话 + 工具调用卡片 | React + zustand |

底部状态栏:服务器状态 | LLM 模型 | 时间。

## 关键决策

1. **IPC 通信,非 HTTP/WebSocket**
   主进程直接持有 SSH 连接与 Agent 引擎,通过 `ipcMain.handle` + `webContents.send` 通信,无网络端口暴露、无序列化开销。

2. **核心引擎零改动复用**
   `src/` 下的 AgentEngine / SSHManager / ToolRegistry 从 CLI 迁移,改动率低于 5%。桌面端仅新增:
   - `electron/db/`(SQLite 持久化 + safeStorage 加密)
   - `electron/ipc/`(四组 IPC 处理器)
   - `electron/context/`(上下文压缩器)

3. **双入口共存**
   CLI(`src/cli/index.ts`)与 Electron(`electron/main.ts`)共享同一套核心引擎。

4. **事件驱动**
   AgentEngine 继承 EventEmitter,通过 `webContents.send('agent:event', ...)` 将流式事件推送到渲染进程。

## 布局与窗口

- 窗口:1400x900,最小 800x500,暗色背景 `#1e1e1e`。
- macOS:`titleBarStyle: 'hiddenInset'` 原生红绿灯;Windows 自动回退默认标题栏。
- 三栏宽度通过拖拽分隔条调整(左栏 180-500,右栏 320-760)。

## IPC 四组

| 组 | 频道 | 说明 |
|----|------|------|
| server | `server:list/get/create/update/delete/test` | 服务器 CRUD + 连接测试 |
| server | `server:listDir/readFile/writeFile` | SFTP 远程文件操作(readFile 限制 10MB) |
| server | `server:getNotes/saveNotes/getKnowledge/getProfile` | 长期记忆 |
| terminal | `terminal:start/input/resize/kill` + `onData/onExit` | SSH PTY 终端 |
| agent | `agent:start/abort/history/sessions/deleteSession` + `onEvent` | Agent 对话流式推送 |
| llm | `llm:list/create/update/delete/activate/active` | LLM 配置管理 |

## 安全

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`,仅通过 preload 暴露白名单 API。
- 密码/私钥/API Key 使用 `safeStorage` 加密落库。

## 里程碑

- M1: 三栏骨架 + 服务器 CRUD + xterm 终端连通
- M2: Agent 对话 + 工具调用卡片 + 会话持久化
- M3: SFTP 文件树 + 远程编辑 + 服务器记忆(画像/备注/日志)
- M4: 上下文压缩 + 打包发布
