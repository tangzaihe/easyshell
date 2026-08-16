# EasyShell — Agent Guide

LLM-driven server ops agent: **CLI + Electron desktop**. Product name is **EasyShell** (`easyshell`); some types/docs still say SmartShell — prefer EasyShell in new code/UI copy.

## Architecture

| Layer | Path | Role |
|-------|------|------|
| Core engine | `src/` | Shared by CLI + Electron: Agent, SSH, LLM, tools, playbooks |
| Electron main | `electron/` | Window, SQLite + safeStorage, IPC, context compressor |
| Renderer | `renderer/` | React 18 + Ant Design 5 + xterm.js + zustand |
| Playbooks | `playbooks/` | YAML multi-step ops flows |
| Design docs | `docs/` | Architecture & feature designs |

**Dual entry:** CLI (`src/cli/index.ts`) and Electron (`electron/main.ts`) share `src/`. Electron does **not** use YAML config — it reads SQLite under `app.getPath('userData')`.

**IPC groups:** `server:*` · `terminal:*` · `agent:*` · `llm:*` · `settings:*` / `safety:*` (via `electron/preload.ts` → `window.api`).

## Commands

```bash
npm install && npm install --prefix renderer   # deps (+ electron-rebuild for better-sqlite3)
npm run dev                                    # Vite :5173 + Electron
npm run cli -- --server <name>                 # CLI REPL (needs easyshell.config.yaml)
npm run test:unit                             # core tests (mock SSH / stub LLM / temp SQLite)
npm run test:e2e                              # Playwright Electron smoke (lab)
npm run dist                                   # package with electron-builder
```

See `docs/testing-framework.md` and `.cursor/skills/easyshell-testing`.

CLI config: copy `easyshell.config.example.yaml` → `easyshell.config.yaml`. Env overrides: `EASYSHELL_LLM_API_KEY` / `_BASE_URL` / `_MODEL` / `_PROVIDER`.

## Conventions

- TypeScript strict; core/Electron compile to **CommonJS** (`dist/`, `dist-electron/`); renderer is ESM + Vite.
- Path aliases: keep imports consistent with existing relative/`src` style — do not invent new alias schemes without updating both tsconfigs.
- Sensitive fields (SSH password/key, LLM API key) go through `electron/db/crypto.ts` (`safeStorage`).
- Agent tools live in `src/tools/`; register via `toolRegistry`. Do not bypass the registry for new tools.
- Prefer extending shared `src/` over duplicating logic in Electron or renderer.
- UI: VSCode-like three-pane layout (servers | terminal | agent). Default dark; appearance lives in 系统设置 (light / dark / system) via CSS variables.
- Comments and user-facing strings in this repo are often Chinese; match the surrounding file’s language.

## Key types

Defined in `src/types/index.ts`: `LLMConfig`, `SSHConfig`, `ServerProfile`, `SmartShellConfig` (CLI global), `AgentMessage`, tool/playbook types, `SSHManager`.

## Docs map

| Doc | Topic |
|-----|--------|
| `docs/project-overview.md` | Full technical overview (may still say SmartShell) |
| `docs/design-desktop-mvp.md` | Desktop MVP / IPC / layout |
| `docs/design-context-compression.md` | Token compression |
| `docs/design-server-memory.md` | Server knowledge / notes |
| `docs/testing-framework.md` | Automated test framework (vitest / mocks) |
| `docs/design-command-guard.md` | Command deny/confirm policy |
| `docs/design-system-settings.md` | Desktop system settings (servers / models / appearance / rules) |
| `docs/design-web-ui.md` | Future web UI (not current) |

## Out of scope / caution

- Do not commit `.env`, real passwords, or private keys.
- Do not weaken `contextIsolation` / preload whitelist without a clear security reason.
- Destructive remote ops (`ssh_exec`, service/process tools) must stay gated by Agent system-prompt safety rules.
