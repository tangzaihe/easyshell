/**
 * EasyShell 核心类型契约
 * 桌面端（Electron）与共享引擎使用的接口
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
  /** DeepSeek V4 thinking 等：工具轮次必须原样回传，否则后续请求会 400 */
  reasoningContent?: string | null;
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

export type PrivilegeSource = 'sudo' | 'permission_denied';
export type PrivilegeAction = 'run_in_terminal' | 'skip' | 'deny' | 'timeout';

/** sudo 交接：列出命令，用户在中间终端输入密码后回调 */
export interface PrivilegeHandoffRequest {
  id: string;
  tool: string;
  command: string;
  reason: string;
  source: PrivilegeSource;
  /** 写文件提权：先 SFTP 到 /tmp，终端只跑一行 sudo cp，避免密码提示吞掉后续行 */
  stageWrite?: { destPath: string; content: string };
}

export interface PrivilegeHandoffResult {
  action: PrivilegeAction;
  success?: boolean;
  output?: string;
  exitCode?: number;
  error?: string;
}

/** 对话附件（主进程持有真实路径，模型只见 id/name/size） */
export interface TransferAttachmentMeta {
  id: string;
  name: string;
  size: number;
}

export interface TransferAttachmentLocal extends TransferAttachmentMeta {
  localPath: string;
}

export interface TransferHandle {
  id: string;
  signal: AbortSignal;
}

export interface TransferProgressPayload {
  id: string;
  kind: 'upload' | 'download';
  name: string;
  serverName?: string;
  remotePath: string;
  localPath?: string;
  transferred: number;
  total: number;
}

/** 桌面端注入的传输运行时 */
export interface TransferRuntime {
  resolveAttachment?: (id: string) => TransferAttachmentLocal | undefined;
  downloadDir?: string;
  maxFileBytes?: number;
  allowedExtensions?: string[];
  enforceLocalJail?: boolean;
  isLocalPathAllowed?: (absPath: string, kind: 'upload' | 'download') => boolean;
  beginTransfer?: (info: {
    kind: 'upload' | 'download';
    name: string;
    remotePath: string;
    localPath?: string;
    total: number;
  }) => TransferHandle;
  onTransferProgress?: (p: TransferProgressPayload) => void;
  finishTransfer?: (
    id: string,
    result: { status: 'success' | 'error' | 'cancelled'; error?: string; localPath?: string },
  ) => void;
}

/** 工具执行上下文 */
export interface ToolContext {
  server?: ServerProfile;
  sshManager?: SSHManager;
  /** 命中 confirm 时回调；缺省则拒绝执行 */
  onConfirmRequired?: (req: ConfirmRequest) => Promise<ConfirmAction>;
  /** sudo / 权限失败时改走交互终端；缺省则返回需手动执行的错误 */
  onPrivilegeHandoff?: (req: PrivilegeHandoffRequest) => Promise<PrivilegeHandoffResult>;
  /** 确认等待超时，默认 120000ms */
  confirmTimeoutMs?: number;
  /** 文件上传/下载（桌面端注入） */
  transfers?: TransferRuntime;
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

export interface TransferIoOptions {
  onProgress?: (transferred: number, total: number) => void;
  signal?: AbortSignal;
}

export interface RemoteStat {
  isDirectory: boolean;
  size: number;
}

/** SSH 会话管理器接口 */
export interface SSHManager {
  connect(): Promise<void>;
  exec(
    command: string,
    options?: { cwd?: string; timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>;
  upload(localPath: string, remotePath: string, opts?: TransferIoOptions): Promise<void>;
  download(remotePath: string, localPath: string, opts?: TransferIoOptions): Promise<void>;
  readFile(remotePath: string): Promise<string>;
  writeFile(remotePath: string, content: string, mode?: number): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(remotePath: string): Promise<RemoteStat | null>;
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
  reasoningContent?: string | null;
  toolCalls?: ToolCall[];
  finishReason?: string;
}

/** Agent 引擎选项(回调 + 配置) */
/** 可注入的 LLM 聊天接口(便于单测 stub,无需真实网络) */
export interface LLMChatOptions {
  toolChoice?: 'auto' | 'required';
  signal?: AbortSignal;
  disableThinking?: boolean;
}

export interface LLMChat {
  chat(
    messages: AgentMessage[],
    tools?: ToolDefinition[],
    opts?: LLMChatOptions,
  ): Promise<LLMResponse>;
}

export interface AgentEngineOptions {
  maxIterations?: number;
  systemPrompt?: string;
  tools?: string[];
  /** 注入自定义 LLM(如 StubLLM);缺省使用 LLMProvider(config) */
  llm?: LLMChat;
  onThinking?: (iteration: number) => void;
  onToolCall?: (
    tool: string,
    args: Record<string, unknown>,
    info?: { toolCallId: string; batch: ToolCall[]; reasoningContent?: string | null },
  ) => void;
  onToolResult?: (
    tool: string,
    result: ToolResult,
    args: Record<string, unknown>,
    durationMs: number,
    info?: { toolCallId: string },
  ) => void;
  onAssistantMessage?: (content: string) => void;
  onConfirmRequired?: (req: ConfirmRequest) => Promise<ConfirmAction>;
  onPrivilegeHandoff?: (req: PrivilegeHandoffRequest) => Promise<PrivilegeHandoffResult>;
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

export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 18;
export const DEFAULT_UI_FONT_SIZE = 14;
export const DEFAULT_TERMINAL_FONT_SIZE = 13;

export function clampFontSize(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)));
}

export interface AppearanceSettings {
  theme: ThemePreference;
  fontSize: number;
  terminalFontSize: number;
}

export const DEFAULT_MAX_FILE_SIZE_MB = 512;
export const MIN_MAX_FILE_SIZE_MB = 1;
export const HARD_MAX_FILE_SIZE_MB = 4096;
export const DEFAULT_TRANSFER_FOLDER = 'EasyShell';

export function clampMaxFileSizeMB(value: unknown, fallback = DEFAULT_MAX_FILE_SIZE_MB): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(HARD_MAX_FILE_SIZE_MB, Math.max(MIN_MAX_FILE_SIZE_MB, Math.round(n)));
}

/** 文件传输偏好（downloadRoot 空字符串表示使用系统默认） */
export interface TransferSettingsStored {
  downloadRoot: string;
  maxFileSizeMB: number;
  allowedExtensions: string[];
}

/** 给 UI / IPC 的已解析传输设置 */
export interface TransferSettings {
  downloadRoot: string;
  downloadRootIsDefault: boolean;
  maxFileSizeMB: number;
  allowedExtensions: string[];
}

export const DEFAULT_EDITOR_MAX_FILE_SIZE_MB = 10;
export const MIN_EDITOR_MAX_FILE_SIZE_MB = 1;
/** 编辑器在渲染进程内存中打开全文，上限低于传输 */
export const HARD_EDITOR_MAX_FILE_SIZE_MB = 32;

export function clampEditorMaxFileSizeMB(
  value: unknown,
  fallback = DEFAULT_EDITOR_MAX_FILE_SIZE_MB,
): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(HARD_EDITOR_MAX_FILE_SIZE_MB, Math.max(MIN_EDITOR_MAX_FILE_SIZE_MB, Math.round(n)));
}

export interface EditorSettings {
  maxFileSizeMB: number;
}

export interface AgentSettings {
  /** 单轮对话最多工具迭代次数 */
  maxIterations: number;
}

export interface AppSettings {
  appearance: AppearanceSettings;
  transfer: TransferSettings;
  editor: EditorSettings;
  agent: AgentSettings;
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
  purpose?: string;
  resultOutput?: string;
  success: boolean;
  durationMs?: number;
  createdAt: string;
}
