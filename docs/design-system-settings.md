# EasyShell 系统设置

桌面端将左栏「模型设置」升级为 **系统设置** 多页弹窗，作为服务器 / 模型 / 外观 / 命令规则的配置中心。

## 入口

- 左栏齿轮：打开系统设置，记住上次页签（首次为服务器配置）。
- 右栏标题（当前模型名）：下拉切换已配置模型；无模型时打开系统设置「模型列表」。菜单内「管理模型…」仍进入配置页。
- 左栏「添加服务器」保留，与设置页共用 `server:*`。

弹窗为 Modal（约 920×640），左侧导航 + 右侧内容，无统一 footer，各页自行保存。

## 页面

| 页签 | 能力 |
|------|------|
| 服务器配置 | 列表、新增/编辑/删除/测试连接；复用 `ServerFormModal` |
| 模型列表 | 原 LLM CRUD + 激活；编辑时 API Key 留空表示不改 |
| 外观 | 浅色 / 深色 / 跟随系统；界面字体与终端字体 12–18px |
| Agent | 单轮最大工具迭代次数（默认 16，可调 4–64） |
| 规则配置 | 内置 + 自定义「风险确认 / 黑名单」；仅约束 AI 代执行 |
| 帮助 / 关于 | 打开使用说明；当前版本；Windows 检查更新 |

## 持久化（SQLite）

- `app_settings`：`appearance.theme`（`light|dark|system`）、`appearance.fontSize`（界面 12–18px，默认 14）、`appearance.terminalFontSize`（终端/代码 12–18px，默认 13）、`agent.maxIterations`（默认 16）
- `safety_policies`：`scope=global` 的 `rules_json`（`userRules` + `disabledConfirmIds`）

IPC：`settings:get/set`、`settings:nativeTheme`、`safety:get/save`、`agent:confirm`。

启动时主进程读库 → `nativeTheme.themeSource` + `applySafetyPolicyState`。渲染进程再拉一次 safety，供命令卡 `evaluatePolicyStrict` 使用同一套用户规则。

## 外观

`document.documentElement.dataset.theme` = `light|dark`。跟随系统时听 `nativeTheme.updated`。壳层颜色走 CSS 变量 `--app-font-size` / `--term-font-size`；Ant Design `token.fontSize` 与 xterm `options.fontSize` 同步。字体滑条拖动即时预览，松手写入 SQLite。

## 规则与确认

详见 [design-command-guard.md](./design-command-guard.md)。本轮完成：

- 自定义规则写入 SQLite 并注入 `setExtraPolicyRules`
- 内置 confirm 可停用；内置 deny 不可关
- Agent：`evaluatePolicyStrict`；confirm 暂停，桌面右栏确认卡片，120s 超时拒绝

不拦截用户在 xterm 中的手动输入。每服务器策略覆盖不在本轮。
