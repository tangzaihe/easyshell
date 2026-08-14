# Web UI 架构设计(未来方向)

> 对应技术文档 §12 后续扩展方向。当前 v0.2 为桌面客户端(Electron),本文档前瞻 Web 化。

## 演进背景

桌面客户端通过 IPC 直接持有 SSH 连接与 Agent 引擎,适合单机运维场景。Web 化后可支持:
- 浏览器访问,无需安装客户端;
- 多人协作运维(审计、权限);
- 移动端(平板)远程管理。

## 目标架构

```
┌─────────────┐      WebSocket/SSE       ┌────────────────────┐
│  Web UI     │  ──────────────────────► │   Server (Node)    │
│  React SPA  │  ◄────────────────────── │  - SSH 连接池       │
│  (三栏布局)  │     事件流推送            │  - Agent 引擎       │
└─────────────┘                          │  - 会话/记忆持久化   │
     │                                  └────────────────────┘
     │ REST / WS                              │ SQLite/Postgres
     ▼                                        ▼
  nginx + TLS (https)                    easyshell.db
```

## 关键差异(相对桌面端)

| 维度 | 桌面端 | Web 端 |
|------|--------|--------|
| 通信 | Electron IPC | WebSocket(终端)+ SSE/WS(Agent 流式) |
| SSH 会话位置 | 主进程 | Node 服务端进程 |
| 认证 | 无 | 用户登录 + 会话令牌 |
| 加密 | safeStorage | 服务端密钥管理(如 KMS/环境变量) |
| 终端 | xterm.js + SSH stream | xterm.js + WebSocket → SSH stream |

## 复用清单

- `src/` 核心引擎(AgentEngine / SSHManager / ToolRegistry / Playbook)几乎零改动;
- 渲染层 `renderer/` 三栏布局、组件可整体复用,仅把 `window.api` 从 IPC 换成 HTTP/WS 客户端;
- `electron/context/compressor.ts` 压缩逻辑可直接迁移为服务端中间件。

## 风险与取舍

- 端口暴露:SSH 凭据在服务端,需严格隔离与审计;
- 长连接管理:每用户每服务器的 SSH 会话生命周期、断线重连;
- 实时性:Agent 事件流需支持乱序/重放。

## 里程碑

- W1: Node 服务端封装核心引擎 + REST(会话/服务器/LLM 配置)
- W2: WebSocket 终端 + SSE Agent 流
- W3: 复用渲染层组件,替换数据层为 HTTP/WS
- W4: 用户认证 + 审计 + 打包部署
