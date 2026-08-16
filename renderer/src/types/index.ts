/**
 * 渲染层类型定义 + window.api 全局声明
 */

export interface ServerRecord {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'privateKey' | 'privateKeyPath';
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  description?: string;
  tags?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ServerFormValues {
  name: string;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'privateKey' | 'privateKeyPath';
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  description?: string;
  tags?: string;
}

export interface LLMConfigRecord {
  id: number;
  name: string;
  provider: string;
  baseURL: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  isActive: boolean;
}

export interface LLMConfigFormValues {
  name: string;
  provider: string;
  baseURL: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export interface AgentSession {
  id: string;
  serverId: number | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: number;
  sessionId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  toolCallId?: string;
  toolCalls?: string | null;
  createdAt: string;
}

export interface FileEntry {
  name: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
  mtime: number;
  mode: number;
}

export interface ServerTestResult {
  success: boolean;
  message?: string;
  error?: string;
}

/* ---------------- Agent 流式事件 ---------------- */

export interface ToolCallEvent {
  tool: string;
  args: Record<string, unknown>;
  result?: { success: boolean; output?: string; error?: string };
  durationMs?: number;
}

export interface PendingConfirm {
  requestId: string;
  tool: string;
  args: Record<string, unknown>;
  ruleId: string;
  reason: string;
}

export interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'message'
    | 'done'
    | 'error'
    | 'confirm_required';
  sessionId: string;
  iteration?: number;
  tool?: string;
  args?: Record<string, unknown>;
  result?: { success: boolean; output?: string; error?: string };
  durationMs?: number;
  content?: string;
  error?: string;
  requestId?: string;
  ruleId?: string;
  reason?: string;
}

export type ThemePreference = 'light' | 'dark' | 'system';

export interface AppearanceSettings {
  theme: ThemePreference;
  fontSize: number;
}

export type SettingsTab = 'servers' | 'models' | 'appearance' | 'rules';

export interface PolicyRuleView {
  id: string;
  level: 'deny' | 'confirm' | 'allow';
  tools?: string[];
  pattern?: string;
  reason: string;
  enabled?: boolean;
  source?: 'builtin' | 'user' | 'server';
}

export interface SafetySnapshot {
  builtinDeny: PolicyRuleView[];
  builtinConfirm: PolicyRuleView[];
  userRules: PolicyRuleView[];
  disabledConfirmIds: string[];
}

/* ---------------- IPC API 表面 ---------------- */

export interface IpcApi {
  server: {
    list: () => Promise<ServerRecord[]>;
    get: (name: string) => Promise<ServerRecord | undefined>;
    create: (data: ServerFormValues) => Promise<ServerRecord>;
    update: (name: string, data: Partial<ServerFormValues>) => Promise<ServerRecord | undefined>;
    delete: (name: string) => Promise<{ ok: boolean }>;
    test: (name: string) => Promise<ServerTestResult>;
    listDir: (name: string, remotePath: string) => Promise<FileEntry[]>;
    readFile: (name: string, remotePath: string) => Promise<string>;
    writeFile: (name: string, remotePath: string, content: string) => Promise<{ success: boolean }>;
    getNotes: (serverId: number) => Promise<string>;
    saveNotes: (serverId: number, content: string) => Promise<{ ok: boolean }>;
    getKnowledge: (serverId: number) => Promise<string>;
    getProfile: (serverId: number) => Promise<string>;
  };
  terminal: {
    start: (serverId: number, cols: number, rows: number) => Promise<{ ok: boolean }>;
    input: (serverId: number, data: string) => Promise<{ ok: boolean }>;
    resize: (serverId: number, cols: number, rows: number) => Promise<{ ok: boolean }>;
    kill: (serverId: number) => Promise<{ ok: boolean }>;
    onData: (cb: (serverId: number, data: string) => void) => () => void;
    onExit: (cb: (serverId: number, code: number, error?: string) => void) => () => void;
  };
  agent: {
    start: (params: {
      sessionId?: string;
      serverId: number | null;
      input: string;
    }) => Promise<{ sessionId: string }>;
    abort: () => Promise<{ ok: boolean }>;
    onEvent: (cb: (event: AgentEvent) => void) => () => void;
    history: (sessionId: string) => Promise<MessageRecord[]>;
    sessions: () => Promise<AgentSession[]>;
    deleteSession: (sessionId: string) => Promise<{ ok: boolean }>;
    confirm: (payload: { requestId: string; action: 'approve' | 'deny' }) => Promise<{ ok: boolean }>;
  };
  llm: {
    list: () => Promise<LLMConfigRecord[]>;
    create: (data: LLMConfigFormValues) => Promise<LLMConfigRecord>;
    update: (id: number, data: Partial<LLMConfigFormValues>) => Promise<LLMConfigRecord | undefined>;
    delete: (id: number) => Promise<{ ok: boolean }>;
    activate: (id: number) => Promise<LLMConfigRecord | undefined>;
    active: () => Promise<LLMConfigRecord | undefined>;
  };
  settings: {
    get: () => Promise<AppearanceSettings>;
    set: (patch: Partial<AppearanceSettings>) => Promise<AppearanceSettings>;
    nativeTheme: () => Promise<{ shouldUseDarkColors: boolean }>;
    onNativeTheme: (cb: (shouldUseDarkColors: boolean) => void) => () => void;
  };
  safety: {
    get: () => Promise<SafetySnapshot>;
    save: (payload: {
      userRules: PolicyRuleView[];
      disabledConfirmIds: string[];
    }) => Promise<SafetySnapshot>;
    onChanged: (cb: (snapshot: SafetySnapshot) => void) => () => void;
  };
}

declare global {
  interface Window {
    api: IpcApi;
  }
}
