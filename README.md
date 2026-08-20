# EasyShell

会 SSH 的工程师用的 **桌面运维 Copilot**。左边选 Linux 机器，中间是真实 SSH 终端，右边用自然语言让 AI 代查、代执行。

不是堡垒机，不是 Ansible，也不是团队平台。当前版本面向个人 Windows 桌面、直连几台 Linux。

完整说明见 [docs/user-guide.md](./docs/user-guide.md)。v1.1 排期见 [docs/plan-v1.1.md](./docs/plan-v1.1.md)。

## 你需要准备

- Windows 10/11（安装包）或本机 Node 18+（从源码跑）
- 一台能 **直连 SSH** 的 Linux（不支持跳板）
- 一个支持 **function calling** 的模型：OpenAI 兼容 API，或本机 Ollama

## 安装（熟人）

1. 安装 `EasyShell-Setup-*.exe`，打开后窗口标题为 EasyShell。
2. 添加服务器 → 测试连接。
3. 系统设置 → 模型列表：填写并激活模型，点 **测试工具调用**。
4. 点选服务器，在右侧说「帮我看一下系统负载」。

中间终端里**自己敲的命令不会被策略拦截**；只有右侧 Agent 代执行会走黑名单和确认卡（120 秒超时 = 拒绝）。sudo 密码只在中间终端输入。

### Windows SmartScreen（未代码签名）

当前安装包**没有代码签名**。Windows 可能提示「Windows 已保护你的电脑」/未知发布者：

1. 点 **更多信息**。
2. 点 **仍要运行**。
3. 若被 Defender 隔离，到「保护历史记录」允许该应用。

只从你信任的人拿到的安装包再绕过。装好后可用设置 → 帮助 → 检查更新（GitHub Releases）。

### 自动更新

打包后的 Windows 安装包会检查 GitHub Releases（[`tangzaihe/easyshell`](https://github.com/tangzaihe/easyshell/releases)）。开发模式不检查。

- 还没有对应 Release、或缺少 `latest.yml` 时，设置页会提示，不会崩溃。
- 正式版（如 `1.1.0`）只跟随后续正式 Release；带 `SNAPSHOT` / alpha / beta 的预发布号才会检查预发布。
- 发布者：配置 `GH_TOKEN`（repo 权限）后执行 `npm run dist:publish`。Release 必须是 **published**（不能是 draft），且附带 `latest.yml`。本地只打包用 `npm run dist`（不上传）。

### 报错怎么反馈

设置 → 帮助 → **打开日志目录**，把 `easyshell.log` 发回来。日志只在本机，不上报。

## 从源码开发

```bash
npm install && npm install --prefix renderer
npm run dev
```

```bash
npm run test:unit
npm run dist          # electron-builder，Windows NSIS
```

数据在系统 `userData`（SQLite + `safeStorage`），不要把真实密码提交进仓库。

## 文档

| 文档 | 内容 |
|------|------|
| [docs/user-guide.md](./docs/user-guide.md) | 用户说明书 |
| [docs/plan-v1.1.md](./docs/plan-v1.1.md) | v1.1 可分发/可支持收口 |
| [docs/plan-p0-v1.md](./docs/plan-p0-v1.md) | v1.0 P0 实现计划 |
| [docs/product-mvp-analysis.md](./docs/product-mvp-analysis.md) | 产品分析 |
| [docs/project-overview.md](./docs/project-overview.md) | 技术概述 |
