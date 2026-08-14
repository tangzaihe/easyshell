/**
 * zustand 全局状态:服务器 / LLM 配置 / Agent 会话 / UI
 */
import { create } from 'zustand';
import {
  AgentEvent,
  AgentSession,
  LLMConfigRecord,
  MessageRecord,
  ServerRecord,
  ToolCallEvent,
} from '../types';

/* ---------------- 服务器 ---------------- */

interface ServerState {
  servers: ServerRecord[];
  selectedServerId: number | null;
  loading: boolean;
  fetchServers: () => Promise<void>;
  selectServer: (id: number | null) => void;
  getSelected: () => ServerRecord | undefined;
}

export const useServerStore = create<ServerState>((set, get) => ({
  servers: [],
  selectedServerId: null,
  loading: false,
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
  getSelected: () => {
    const { servers, selectedServerId } = get();
    return servers.find((s) => s.id === selectedServerId);
  },
}));

/* ---------------- LLM 配置 ---------------- */

interface LLMState {
  configs: LLMConfigRecord[];
  active: LLMConfigRecord | null;
  fetchConfigs: () => Promise<void>;
}

export const useLLMStore = create<LLMState>((set) => ({
  configs: [],
  active: null,
  fetchConfigs: async () => {
    const configs = await window.api.llm.list();
    set({ configs, active: configs.find((c) => c.isActive) ?? null });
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
  fetchSessions: () => Promise<void>;
  selectSession: (id: string | null) => Promise<void>;
  newSession: () => void;
  send: (serverId: number | null, input: string) => Promise<void>;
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

  fetchSessions: async () => {
    const sessions = await window.api.agent.sessions();
    set({ sessions });
  },

  selectSession: async (id) => {
    set({ currentSessionId: id, messages: [], replyText: '', toolCalls: [], thinking: false });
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
    });
  },

  send: async (serverId, input) => {
    if (get().streaming) return;
    set({ streaming: true, thinking: false, replyText: '', toolCalls: [] });
    try {
      const { sessionId } = await window.api.agent.start({
        sessionId: get().currentSessionId ?? undefined,
        serverId,
        input,
      });
      set({ currentSessionId: sessionId });
    } catch (err) {
      set({ streaming: false });
      throw err;
    }
  },

  abort: async () => {
    await window.api.agent.abort();
    set({ streaming: false, thinking: false });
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
    });
  },
}));

/* 订阅 Agent 流式事件,更新实时状态 */
window.api?.agent?.onEvent((event: AgentEvent) => {
  const state = useAgentStore.getState();
  if (state.currentSessionId && event.sessionId !== state.currentSessionId) return;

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
        return { toolCalls };
      });
      break;
    case 'message':
      useAgentStore.setState({ replyText: event.content ?? '', thinking: false });
      break;
    case 'done':
      useAgentStore.setState({ streaming: false, thinking: false, replyText: '', toolCalls: [] });
      useAgentStore.getState().fetchSessions();
      if (useAgentStore.getState().currentSessionId) {
        useAgentStore
          .getState()
          .selectSession(useAgentStore.getState().currentSessionId!);
      }
      break;
    case 'error':
      useAgentStore.setState({ streaming: false, thinking: false, replyText: '', toolCalls: [] });
      break;
  }
});

/* ---------------- UI ---------------- */

interface UIState {
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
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
  openFile: (server: ServerRecord, path: string) => Promise<void>;
  closeFile: (key: string) => void;
  setActiveKey: (key: string | null) => void;
  setContent: (key: string, content: string) => void;
  setDirty: (key: string, dirty: boolean) => void;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  files: [],
  activeKey: null,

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
}));
