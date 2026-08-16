# EasyShell — Agent Guide

LLM-driven server ops agent: **Electron desktop**. Product name is **EasyShell** (`easyshell`); some types/docs still say SmartShell — prefer EasyShell in new code/UI copy.

## Architecture

| Layer | Path | Role |
|-------|------|------|
| Core engine | `src/` | Agent, SSH, LLM, tools — used by Electron |
| Electron main | `electron/` | Window, SQLite + safeStorage, IPC, context compressor |
| Renderer | `renderer/` | React 18 + Ant Design 5 + xterm.js + zustand |
| Design docs | `docs/` | Architecture & feature designs |

Desktop config lives in SQLite under `app.getPath('userData')` (not YAML).

**IPC groups:** `server:*` · `terminal:*` · `agent:*` · `llm:*` · `settings:*` / `safety:*` (via `electron/preload.ts` → `window.api`).

## Commands

```bash
npm install && npm install --prefix renderer   # deps (+ electron-rebuild for better-sqlite3)
npm run dev                                    # Vite :5173 + Electron
npm run test:unit                             # core tests (mock SSH / stub LLM / temp SQLite)
npm run test:e2e                              # Playwright Electron smoke (lab)
npm run dist                                   # package with electron-builder
```

See `docs/testing-framework.md` and `.cursor/skills/easyshell-testing`.

## Conventions

- TypeScript strict; core/Electron compile to **CommonJS** (`dist/`, `dist-electron/`); renderer is ESM + Vite.
- Path aliases: keep imports consistent with existing relative/`src` style — do not invent new alias schemes without updating both tsconfigs.
- Sensitive fields (SSH password/key, LLM API key) go through `electron/db/crypto.ts` (`safeStorage`).
- Agent tools live in `src/tools/`; register via `toolRegistry`. Do not bypass the registry for new tools.
- Prefer extending shared `src/` over duplicating logic in Electron or renderer.
- UI: VSCode-like three-pane layout (servers | terminal | agent). Default dark; appearance lives in 系统设置 (light / dark / system) via CSS variables.
- Comments and user-facing strings in this repo are often Chinese; match the surrounding file’s language.

## Key types

Defined in `src/types/index.ts`: `LLMConfig`, `SSHConfig`, `ServerProfile`, `AgentMessage`, tool types, `SSHManager`.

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
| `docs/product-mvp-analysis.md` | Product analysis / MVP completeness |

## Out of scope / caution

- Do not commit `.env`, real passwords, or private keys.
- Do not weaken `contextIsolation` / preload whitelist without a clear security reason.
- Destructive remote ops (`ssh_exec`, service/process tools) must stay gated by Agent system-prompt safety rules.
