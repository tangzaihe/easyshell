/**
 * EasyShell 核心类型契约
 * 定义 CLI 与 Electron 共享的全部接口与类型
 */

export type ProviderType = 'openai' | 'ollama' | 'anthropic' | 'custom';

/** LLM 配置 */
export interface LLMConfig {
  provider: ProviderType | string;
  baseURL: string;
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

/** SSH 连接配置 */
export interface SSHConfig {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
}

/** 服务器档案 */
export interface ServerProfile {
  name: string;
  description?: string;
  tags?: string[];
  ssh: SSHConfig;
  enabledTools?: string[];
}

/** 全局配置(CLI) */
export interface SmartShellConfig {
  llm: LLMConfig;
  servers: ServerProfile[];
  defaultTools?: string[];
  maxIterations?: number;
  systemPrompt?: string;
}

export type AgentRole = 'system' | 'user' | 'assistant' | 'tool';

/** 工具调用请求(OpenAI function calling 格式) */
export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

/** Agent 消息 */
export interface AgentMessage {
  role: AgentRole;
  content?: string | null;
  toolCallId?: string;
  toolCalls?: ToolCall[];
}

/** 工具定义(parameters 为 JSON Schema) */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

/** 高危命令确认请求 */
export interface ConfirmRequest {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  ruleId: string;
  reason: string;
  risk: 'confirm';
}

export type ConfirmAction = 'approve' | 'deny' | 'timeout';

/** 工具执行上下文 */
export interface ToolContext {
  server?: ServerProfile;
  sshManager?: SSHManager;
  configPath?: string;
  /** 命中 confirm 时回调；缺省且未 assumeYes 则拒绝执行 */
  onConfirmRequired?: (req: ConfirmRequest) => Promise<ConfirmAction>;
  /** 仅跳过 confirm，永不跳过 deny（CLI 自动化） */
  safetyAssumeYes?: boolean;
  /** 确认等待超时，默认 120000ms */
  confirmTimeoutMs?: number;
  [key: string]: unknown;
}

/** 工具执行结果 */
export interface ToolResult {
  success: boolean;
  output?: string;
  error?: string;
  data?: unknown;
}

export type ToolExecutor = (
  args: Record<string, unknown>,
  context: ToolContext,
) => Promise<ToolResult>;

/** 已注册工具(定义 + 执行函数) */
export interface RegisteredTool {
  definition: ToolDefinition;
  executor: ToolExecutor;
}

export type ErrorStrategy = 'abort' | 'continue' | 'retry';

/** Playbook 步骤 */
export interface PlaybookStep {
  name: string;
  tool: string;
  args?: Record<string, unknown>;
  onError?: ErrorStrategy;
  retries?: number;
}

/** Playbook 定义 */
export interface Playbook {
  name: string;
  description?: string;
  target: string | string[];
  steps: PlaybookStep[];
  requireConfirmation?: boolean;
}

/** SSH 会话管理器接口 */
export interface SSHManager {
  connect(): Promise<void>;
  exec(
    command: string,
    options?: { cwd?: string; timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>;
  upload(localPath: string, remotePath: string): Promise<void>;
  download(remotePath: string, localPath: string): Promise<void>;
  readFile(remotePath: string): Promise<string>;
  writeFile(remotePath: string, content: string, mode?: number): Promise<void>;
  exists(path: string): Promise<boolean>;
  disconnect(): void;
}

/** 工具调用审计日志条目 */
export interface ToolCallLogEntry {
  tool: string;
  args: Record<string, unknown>;
  result: ToolResult;
  durationMs: number;
  timestamp: string;
}

/** Agent 执行结果 */
export interface AgentResult {
  response: string;
  messages: AgentMessage[];
  toolCallLog: ToolCallLogEntry[];
  maxIterationsReached: boolean;
}

/** LLM 响应 */
export interface LLMResponse {
  content?: string | null;
  toolCalls?: ToolCall[];
  finishReason?: string;
}

/** Agent 引擎选项(回调 + 配置) */
/** 可注入的 LLM 聊天接口(便于单测 stub,无需真实网络) */
export interface LLMChat {
  chat(messages: AgentMessage[], tools?: ToolDefinition[]): Promise<LLMResponse>;
}

export interface AgentEngineOptions {
  maxIterations?: number;
  systemPrompt?: string;
  tools?: string[];
  /** 注入自定义 LLM(如 StubLLM);缺省使用 LLMProvider(config) */
  llm?: LLMChat;
  onThinking?: (iteration: number) => void;
  onToolCall?: (tool: string, args: Record<string, unknown>) => void;
  onToolResult?: (
    tool: string,
    result: ToolResult,
    args: Record<string, unknown>,
    durationMs: number,
  ) => void;
  onAssistantMessage?: (content: string) => void;
  onConfirmRequired?: (req: ConfirmRequest) => Promise<ConfirmAction>;
}

/* ---------------- 桌面端(数据库)相关类型 ---------------- */

export type KnowledgeCategory = 'profile' | 'ops_log' | 'user_notes';

/** 服务器知识档案条目 */
export interface KnowledgeEntry {
  serverId: number;
  category: KnowledgeCategory;
  key: string;
  content: string;
  source?: string;
}

/** 结构化运维记忆(落库前可先序列化为单行文本) */
export interface OpsLogEntry {
  at: string;
  tool: string;
  success: boolean;
  summary: string;
  sessionId?: string;
}

export type ServerAuthType = 'password' | 'privateKey' | 'privateKeyPath';

/** 数据库中的服务器记录 */
export interface ServerRecord {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: ServerAuthType;
  password?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  description?: string;
  tags?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** 数据库中的 LLM 配置记录 */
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

export type ThemePreference = 'light' | 'dark' | 'system';

export interface AppearanceSettings {
  theme: ThemePreference;
  fontSize: number;
}

/** Agent 会话记录 */
export interface AgentSessionRecord {
  id: string;
  serverId: number | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/** 消息记录(含会话) */
export interface MessageRecord {
  id: number;
  sessionId: string;
  role: AgentRole;
  content?: string | null;
  toolCallId?: string;
  toolCalls?: string | null;
  createdAt: string;
}

/** 工具调用审计记录 */
export interface ToolCallLogRecord {
  id: number;
  sessionId?: string;
  serverId?: number;
  toolName: string;
  arguments: string;
  resultOutput?: string;
  success: boolean;
  durationMs?: number;
  createdAt: string;
}
