/**
 * zustand 全局状态:服务器 / LLM 配置 / Agent 会话 / UI
 */
import { create } from 'zustand';
import {
  AgentEvent,
  AgentSession,
  LLMConfigRecord,
  MessageRecord,
  PendingConfirm,
  ServerRecord,
  SettingsTab,
  ThemePreference,
  ToolCallEvent,
} from '../types';

/* ---------------- 服务器 ---------------- */

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface ServerConnection {
  status: ConnectionStatus;
  error?: string;
}

interface ServerState {
  servers: ServerRecord[];
  selectedServerId: number | null;
  loading: boolean;
  connections: Record<number, ServerConnection>;
  fetchServers: () => Promise<void>;
  selectServer: (id: number | null) => void;
  setConnection: (id: number, conn: ServerConnection) => void;
  getSelected: () => ServerRecord | undefined;
}

export const useServerStore = create<ServerState>((set, get) => ({
  servers: [],
  selectedServerId: null,
  loading: false,
  connections: {},
  fetchServers: async () => {
    set({ loading: true });
    try {
      const servers = await window.api.server.list();
      set({ servers });
      const current = get().selectedServerId;
      if (current && !servers.some((s) => s.id === current)) {
        set({ selectedServerId: servers[0]?.id ?? null });
      }
      if (!current && servers.length > 0) {
        set({ selectedServerId: servers[0].id });
      }
    } finally {
      set({ loading: false });
    }
  },
  selectServer: (id) => set({ selectedServerId: id }),
  setConnection: (id, conn) =>
    set((s) => ({ connections: { ...s.connections, [id]: conn } })),
  getSelected: () => {
    const { servers, selectedServerId } = get();
    return servers.find((s) => s.id === selectedServerId);
  },
}));

/* ---------------- LLM 配置 ---------------- */

interface LLMState {
  configs: LLMConfigRecord[];
  active: LLMConfigRecord | null;
  toolsProbe: { ok: boolean; supportsTools: boolean; message: string } | null;
  fetchConfigs: () => Promise<void>;
  activate: (id: number) => Promise<void>;
  setToolsProbe: (result: { ok: boolean; supportsTools: boolean; message: string } | null) => void;
}

const TOOLS_PROBE_KEY = 'easyshell.toolsProbe';

export const useLLMStore = create<LLMState>((set) => ({
  configs: [],
  active: null,
  toolsProbe: (() => {
    try {
      const raw = localStorage.getItem(TOOLS_PROBE_KEY);
      return raw
        ? (JSON.parse(raw) as { ok: boolean; supportsTools: boolean; message: string })
        : null;
    } catch {
      return null;
    }
  })(),
  fetchConfigs: async () => {
    const configs = await window.api.llm.list();
    set({ configs, active: configs.find((c) => c.isActive) ?? null });
  },
  activate: async (id) => {
    await window.api.llm.activate(id);
    const configs = await window.api.llm.list();
    set({ configs, active: configs.find((c) => c.isActive) ?? null });
  },
  setToolsProbe: (result) => {
    if (result) localStorage.setItem(TOOLS_PROBE_KEY, JSON.stringify(result));
    else localStorage.removeItem(TOOLS_PROBE_KEY);
    set({ toolsProbe: result });
  },
}));

/* ---------------- Agent 会话 ---------------- */

interface AgentState {
  sessions: AgentSession[];
  currentSessionId: string | null;
  messages: MessageRecord[];
  streaming: boolean;
  thinking: boolean;
  replyText: string;
  toolCalls: ToolCallEvent[];
  pendingConfirm: PendingConfirm | null;
  lastError: string | null;
  /** 当前轮次；迟到的 aborted/done 若 runId 不匹配则丢弃，避免把新对话刷掉 */
  activeRunId: number | null;
  /** 每次 send/abort 递增，用于丢弃进行中的 history 回填 */
  turnGen: number;
  fetchSessions: () => Promise<void>;
  selectSession: (id: string | null) => Promise<void>;
  newSession: () => void;
  send: (
    serverId: number | null,
    input: string,
    attachmentIds?: string[],
    displayContent?: string,
  ) => Promise<void>;
  abort: () => Promise<void>;
  removeSession: (id: string) => Promise<void>;
}

export const useAgentStore = create<AgentState>((set, get) => ({
  sessions: [],
  currentSessionId: null,
  messages: [],
  streaming: false,
  thinking: false,
  replyText: '',
  toolCalls: [],
  pendingConfirm: null,
  lastError: null,
  activeRunId: null,
  turnGen: 0,

  fetchSessions: async () => {
    const sessions = await window.api.agent.sessions();
    set({ sessions });
  },

  selectSession: async (id) => {
    set({
      currentSessionId: id,
      messages: [],
      replyText: '',
      toolCalls: [],
      thinking: false,
      pendingConfirm: null,
      lastError: null,
      activeRunId: null,
    });
    if (!id) return;
    const messages = await window.api.agent.history(id);
    set({ messages });
  },

  newSession: () => {
    set({
      currentSessionId: null,
      messages: [],
      replyText: '',
      toolCalls: [],
      thinking: false,
      streaming: false,
      pendingConfirm: null,
      lastError: null,
      activeRunId: null,
    });
  },

  send: async (serverId, input, attachmentIds, displayContent) => {
    // 进行中不要 abort 再发：上一轮迟到的 aborted 会把新 user 消息刷掉，表现为「问两次才回复」。
    if (get().streaming) return;
    const optimisticId = -Date.now();
    const optimistic: MessageRecord = {
      id: optimisticId,
      sessionId: get().currentSessionId ?? '',
      role: 'user',
      content: displayContent ?? input,
      createdAt: new Date().toISOString(),
    };
    const turnGen = get().turnGen + 1;
    set({
      streaming: true,
      thinking: false,
      replyText: '',
      toolCalls: [],
      pendingConfirm: null,
      lastError: null,
      activeRunId: null,
      turnGen,
      messages: [...get().messages, optimistic],
    });
    try {
      const { sessionId, runId } = await window.api.agent.start({
        sessionId: get().currentSessionId || undefined,
        serverId,
        input,
        attachmentIds,
      });
      if (get().turnGen !== turnGen) return;
      set((s) => ({
        currentSessionId: sessionId,
        activeRunId: runId,
        messages: s.messages.map((m) =>
          m.id === optimisticId ? { ...m, sessionId } : m,
        ),
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (get().turnGen !== turnGen) return;
      set((s) => ({
        streaming: false,
        activeRunId: null,
        lastError: msg,
        messages: s.messages.filter((m) => m.id !== optimisticId),
      }));
      throw err;
    }
  },

  abort: async () => {
    const turnGen = get().turnGen + 1;
    set({
      streaming: false,
      thinking: false,
      pendingConfirm: null,
      turnGen,
    });
    await window.api.agent.abort();
  },

  removeSession: async (id) => {
    await window.api.agent.deleteSession(id);
    const sessions = await window.api.agent.sessions();
    set({
      sessions,
      currentSessionId: null,
      messages: [],
      replyText: '',
      toolCalls: [],
      thinking: false,
      streaming: false,
      pendingConfirm: null,
      lastError: null,
      activeRunId: null,
    });
  },
}));

/* ---------------- UI ---------------- */

interface UIState {
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  addServerOpen: boolean;
  setAddServerOpen: (open: boolean) => void;
  themePreference: ThemePreference;
  resolvedDark: boolean;
  fontSize: number;
  terminalFontSize: number;
  editorMaxFileSizeMB: number;
  hydrateAppearance: () => Promise<void>;
  setThemePreference: (theme: ThemePreference) => Promise<void>;
  setFontSize: (fontSize: number, persist?: boolean) => Promise<void>;
  setTerminalFontSize: (terminalFontSize: number, persist?: boolean) => Promise<void>;
  setEditorMaxFileSizeMB: (maxFileSizeMB: number) => Promise<void>;
}

export const useUIStore = create<UIState>((set, get) => ({
  settingsOpen: false,
  settingsTab: 'servers',
  setSettingsOpen: (open, tab) =>
    set(tab ? { settingsOpen: open, settingsTab: tab } : { settingsOpen: open }),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  addServerOpen: false,
  setAddServerOpen: (open) => set({ addServerOpen: open }),
  themePreference: 'dark',
  resolvedDark: true,
  fontSize: 14,
  terminalFontSize: 13,
  editorMaxFileSizeMB: 10,
  hydrateAppearance: async () => {
    if (!window.api?.settings) return;
    const settings = await window.api.settings.get();
    const appearance = settings.appearance;
    const native = await window.api.settings.nativeTheme();
    const resolvedDark =
      appearance.theme === 'system' ? native.shouldUseDarkColors : appearance.theme === 'dark';
    set({
      themePreference: appearance.theme,
      fontSize: appearance.fontSize,
      terminalFontSize: appearance.terminalFontSize,
      editorMaxFileSizeMB: settings.editor?.maxFileSizeMB ?? 10,
      resolvedDark,
    });
  },
  setThemePreference: async (theme) => {
    const settings = await window.api.settings.set({ appearance: { theme } });
    const appearance = settings.appearance;
    const native = await window.api.settings.nativeTheme();
    const resolvedDark =
      appearance.theme === 'system' ? native.shouldUseDarkColors : appearance.theme === 'dark';
    set({
      themePreference: appearance.theme,
      resolvedDark,
      fontSize: appearance.fontSize,
      terminalFontSize: appearance.terminalFontSize,
    });
  },
  setFontSize: async (fontSize, persist = true) => {
    set({ fontSize });
    if (!persist || !window.api?.settings) return;
    const settings = await window.api.settings.set({ appearance: { fontSize } });
    const appearance = settings.appearance;
    set({ fontSize: appearance.fontSize, terminalFontSize: appearance.terminalFontSize });
  },
  setTerminalFontSize: async (terminalFontSize, persist = true) => {
    set({ terminalFontSize });
    if (!persist || !window.api?.settings) return;
    const settings = await window.api.settings.set({ appearance: { terminalFontSize } });
    const appearance = settings.appearance;
    set({ fontSize: appearance.fontSize, terminalFontSize: appearance.terminalFontSize });
  },
  setEditorMaxFileSizeMB: async (maxFileSizeMB) => {
    if (!window.api?.settings) {
      set({ editorMaxFileSizeMB: maxFileSizeMB });
      return;
    }
    const settings = await window.api.settings.set({ editor: { maxFileSizeMB } });
    set({ editorMaxFileSizeMB: settings.editor.maxFileSizeMB });
  },
}));

/* ---------------- 文件编辑器 ---------------- */

export interface OpenedFile {
  key: string;
  serverId: number;
  serverName: string;
  path: string;
  content?: string;
  dirty: boolean;
}

interface EditorState {
  files: OpenedFile[];
  activeKey: string | null;
  injectQueue: TerminalInject[];
  openFile: (server: ServerRecord, path: string) => Promise<void>;
  closeFile: (key: string) => void;
  setActiveKey: (key: string | null) => void;
  setContent: (key: string, content: string) => void;
  setDirty: (key: string, dirty: boolean) => void;
  enqueueTerminalInject: (command: string, submit: boolean) => { ok: boolean; reason?: string };
  shiftTerminalInject: () => TerminalInject | undefined;
}

export interface TerminalInject {
  serverId: number;
  command: string;
  submit: boolean;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  files: [],
  activeKey: null,
  injectQueue: [],

  openFile: async (server, path) => {
    const key = `${server.id}:${path}`;
    const existing = get().files.find((f) => f.key === key);
    if (existing) {
      set({ activeKey: key });
      return;
    }
    const content = await window.api.server.readFile(server.name, path);
    const file: OpenedFile = {
      key,
      serverId: server.id,
      serverName: server.name,
      path,
      content,
      dirty: false,
    };
    set((s) => ({ files: [...s.files, file], activeKey: key }));
  },

  closeFile: (key) => {
    set((s) => {
      const files = s.files.filter((f) => f.key !== key);
      const activeKey =
        s.activeKey === key ? (files[files.length - 1]?.key ?? null) : s.activeKey;
      return { files, activeKey };
    });
  },

  setActiveKey: (key) => set({ activeKey: key }),
  setContent: (key, content) =>
    set((s) => ({
      files: s.files.map((f) => (f.key === key ? { ...f, content, dirty: true } : f)),
    })),
  setDirty: (key, dirty) =>
    set((s) => ({
      files: s.files.map((f) => (f.key === key ? { ...f, dirty } : f)),
    })),

  enqueueTerminalInject: (command, submit) => {
    const { selectedServerId, connections } = useServerStore.getState();
    if (selectedServerId == null) {
      return { ok: false, reason: '请先选择服务器' };
    }
    const conn = connections[selectedServerId];
    const { activeKey } = get();
    if (conn?.status === 'error' && !activeKey) {
      return { ok: false, reason: conn.error || '终端未连接' };
    }
    if (!activeKey && conn?.status !== 'connected' && conn?.status !== 'connecting') {
      return { ok: false, reason: '终端未连接' };
    }
    set((s) => ({
      injectQueue: [...s.injectQueue, { serverId: selectedServerId, command, submit }],
      activeKey: null,
    }));
    return { ok: true };
  },

  shiftTerminalInject: () => {
    const next = get().injectQueue[0];
    if (!next) return undefined;
    set((s) => ({ injectQueue: s.injectQueue.slice(1) }));
    return next;
  },
}));

/* ---------------- 文件传输托盘 ---------------- */

export type TransferStatus = 'progress' | 'success' | 'error' | 'cancelled';

export interface TransferItem {
  id: string;
  kind: 'upload' | 'download';
  name: string;
  serverName?: string;
  remotePath?: string;
  localPath?: string;
  transferred: number;
  total: number;
  status: TransferStatus;
  error?: string;
  startedAt: number;
  updatedAt: number;
  seen: boolean;
}

interface TransferState {
  items: TransferItem[];
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  applyEvent: (event: AgentEvent) => void;
  markSeen: () => void;
}

const LARGE_FILE_BYTES = 8 * 1024 * 1024;

export function transferShowsPercent(item: TransferItem, now = Date.now()): boolean {
  return item.total >= LARGE_FILE_BYTES || now - item.startedAt > 1000;
}

export const useTransferStore = create<TransferState>((set, get) => ({
  items: [],
  panelOpen: false,
  setPanelOpen: (open) => {
    set({ panelOpen: open });
    if (open) get().markSeen();
  },
  markSeen: () =>
    set((s) => ({
      items: s.items.map((it) => (it.status === 'progress' ? it : { ...it, seen: true })),
    })),
  applyEvent: (event) => {
    if (event.type === 'transfer_progress') {
      const id = event.transferId ?? '';
      if (!id) return;
      set((s) => {
        const existing = s.items.find((it) => it.id === id);
        const next: TransferItem = {
          id,
          kind: event.kind ?? existing?.kind ?? 'download',
          name: event.name ?? existing?.name ?? '文件',
          serverName: event.serverName ?? existing?.serverName,
          remotePath: event.remotePath ?? existing?.remotePath,
          localPath: event.localPath ?? existing?.localPath,
          transferred: event.transferred ?? existing?.transferred ?? 0,
          total: event.total ?? existing?.total ?? 0,
          status: 'progress',
          startedAt: existing?.startedAt ?? Date.now(),
          updatedAt: Date.now(),
          seen: false,
        };
        const items = existing
          ? s.items.map((it) => (it.id === id ? next : it))
          : [next, ...s.items].slice(0, 30);
        return { items };
      });
      return;
    }
    if (event.type === 'transfer_done') {
      const id = event.transferId ?? '';
      if (!id) return;
      set((s) => ({
        items: s.items.map((it) =>
          it.id === id
            ? {
                ...it,
                status: (event.status as TransferStatus) || 'success',
                error: event.error,
                localPath: event.localPath ?? it.localPath,
                seen: false,
                updatedAt: Date.now(),
                transferred: event.status === 'success' ? Math.max(it.transferred, it.total) : it.transferred,
              }
            : it,
        ),
      }));
    }
  },
}));

function isCurrentAgentRun(event: AgentEvent): boolean {
  const s = useAgentStore.getState();
  if (s.currentSessionId && event.sessionId !== s.currentSessionId) return false;
  if (event.runId == null) return !s.streaming;
  if (s.activeRunId == null) {
    // start() 尚未回写 runId 时，只接受停止后的 aborted，避免认领上一轮事件
    return event.type === 'aborted' && !s.streaming;
  }
  return s.activeRunId === event.runId;
}

/* 订阅 Agent 流式事件,更新实时状态 */
window.api?.agent?.onEvent((event: AgentEvent) => {
  if (event.type === 'transfer_progress' || event.type === 'transfer_done') {
    useTransferStore.getState().applyEvent(event);
    return;
  }

  if (!isCurrentAgentRun(event)) return;

  switch (event.type) {
    case 'thinking':
      useAgentStore.setState({ thinking: true });
      break;
    case 'tool_call':
      useAgentStore.setState((s) => ({
        toolCalls: [
          ...s.toolCalls,
          { tool: event.tool ?? 'unknown', args: event.args ?? {} },
        ],
      }));
      break;
    case 'tool_result':
      useAgentStore.setState((s) => {
        const toolCalls = s.toolCalls.map((tc, i) =>
          i === s.toolCalls.length - 1
            ? { ...tc, result: event.result, durationMs: event.durationMs }
            : tc,
        );
        return { toolCalls, pendingConfirm: null };
      });
      break;
    case 'confirm_required':
      useAgentStore.setState({
        thinking: false,
        pendingConfirm: {
          kind: 'confirm',
          requestId: event.requestId ?? '',
          tool: event.tool ?? 'unknown',
          args: event.args ?? {},
          ruleId: event.ruleId ?? '',
          reason: event.reason ?? '高危操作，需要确认',
        },
      });
      break;
    case 'privilege_required':
      if (event.serverId != null) {
        useServerStore.getState().selectServer(event.serverId);
      }
      useEditorStore.getState().setActiveKey(null);
      useAgentStore.setState({
        thinking: false,
        pendingConfirm: {
          kind: 'privilege',
          requestId: event.requestId ?? '',
          tool: event.tool ?? 'unknown',
          args: event.args ?? {},
          ruleId: event.ruleId ?? 'privilege',
          reason: event.reason ?? '需要 sudo 授权',
          command: event.command,
          serverId: event.serverId,
          source: event.source,
        },
      });
      break;
    case 'done': {
      const sid = event.sessionId;
      const runId = event.runId;
      const turnGen = useAgentStore.getState().turnGen;
      void (async () => {
        try {
          const messages = await window.api.agent.history(sid);
          const s = useAgentStore.getState();
          if (s.turnGen !== turnGen) return;
          if (s.currentSessionId !== sid) return;
          if (runId != null && s.activeRunId !== runId) return;
          useAgentStore.setState({
            streaming: false,
            thinking: false,
            pendingConfirm: null,
            messages,
            replyText: '',
            toolCalls: [],
          });
          void useAgentStore.getState().fetchSessions();
        } catch {
          const s = useAgentStore.getState();
          if (s.turnGen !== turnGen) return;
          if (runId != null && s.activeRunId !== runId) return;
          useAgentStore.setState({
            streaming: false,
            thinking: false,
            pendingConfirm: null,
            replyText: '',
            toolCalls: [],
          });
        }
      })();
      break;
    }
    case 'aborted': {
      const sid = event.sessionId;
      const runId = event.runId;
      const turnGen = useAgentStore.getState().turnGen;
      void (async () => {
        try {
          const messages = await window.api.agent.history(sid);
          const s = useAgentStore.getState();
          if (s.turnGen !== turnGen) return;
          if (s.currentSessionId !== sid) return;
          if (runId != null && s.activeRunId !== runId) return;
          useAgentStore.setState({
            streaming: false,
            thinking: false,
            pendingConfirm: null,
            messages,
            replyText: '',
            toolCalls: [],
          });
        } catch {
          const s = useAgentStore.getState();
          if (s.turnGen !== turnGen) return;
          useAgentStore.setState({
            streaming: false,
            thinking: false,
            pendingConfirm: null,
          });
        }
      })();
      break;
    }
    case 'error':
      useAgentStore.setState({
        streaming: false,
        thinking: false,
        replyText: '',
        toolCalls: [],
        pendingConfirm: null,
        lastError: event.error ?? '对话出错',
      });
      break;
  }
});
