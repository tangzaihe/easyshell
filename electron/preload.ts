/**
 * Preload 桥接
 * 通过 contextBridge 安全暴露 IPC API 给渲染进程
 * 安全配置:contextIsolation=true, nodeIntegration=false, sandbox=false
 */
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';

export interface ServerCreateInput {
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

export interface LLMCreateInput {
  name: string;
  provider: string;
  baseURL: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export interface AgentStartParams {
  sessionId?: string;
  serverId: number | null;
  input: string;
  attachmentIds?: string[];
}

export interface TransferAttachment {
  id: string;
  name: string;
  size: number;
}

export interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'message'
    | 'done'
    | 'error'
    | 'aborted'
    | 'confirm_required'
    | 'privilege_required'
    | 'transfer_progress'
    | 'transfer_done';
  sessionId: string;
  runId?: number;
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
  command?: string;
  serverId?: number | null;
  source?: string;
  transferId?: string;
  kind?: 'upload' | 'download';
  name?: string;
  serverName?: string;
  remotePath?: string;
  localPath?: string;
  transferred?: number;
  total?: number;
  status?: 'success' | 'error' | 'cancelled';
}

const api = {
  server: {
    list: () => ipcRenderer.invoke('server:list'),
    get: (name: string) => ipcRenderer.invoke('server:get', name),
    create: (data: ServerCreateInput) => ipcRenderer.invoke('server:create', data),
    update: (name: string, data: Partial<ServerCreateInput>) =>
      ipcRenderer.invoke('server:update', name, data),
    delete: (name: string) => ipcRenderer.invoke('server:delete', name),
    test: (name: string) => ipcRenderer.invoke('server:test', name),
    fsIdentity: (name: string) => ipcRenderer.invoke('server:fsIdentity', name),
    listDir: (name: string, remotePath: string) =>
      ipcRenderer.invoke('server:listDir', name, remotePath),
    readFile: (name: string, remotePath: string) =>
      ipcRenderer.invoke('server:readFile', name, remotePath),
    writeFile: (name: string, remotePath: string, content: string) =>
      ipcRenderer.invoke('server:writeFile', name, remotePath, content),
    getNotes: (serverId: number) => ipcRenderer.invoke('server:getNotes', serverId),
    saveNotes: (serverId: number, content: string) =>
      ipcRenderer.invoke('server:saveNotes', serverId, content),
    getKnowledge: (serverId: number) => ipcRenderer.invoke('server:getKnowledge', serverId),
    getProfile: (serverId: number) => ipcRenderer.invoke('server:getProfile', serverId),
  },
  terminal: {
    start: (serverId: number, cols: number, rows: number) =>
      ipcRenderer.invoke('terminal:start', serverId, cols, rows),
    input: (serverId: number, data: string) =>
      ipcRenderer.invoke('terminal:input', serverId, data),
    resize: (serverId: number, cols: number, rows: number) =>
      ipcRenderer.invoke('terminal:resize', serverId, cols, rows),
    kill: (serverId: number) => ipcRenderer.invoke('terminal:kill', serverId),
    onData: (cb: (serverId: number, data: string) => void) => {
      const listener = (_e: IpcRendererEvent, serverId: number, data: string) =>
        cb(serverId, data);
      ipcRenderer.on('terminal:onData', listener);
      return () => ipcRenderer.removeListener('terminal:onData', listener);
    },
    onExit: (cb: (serverId: number, code: number, error?: string) => void) => {
      const listener = (_e: IpcRendererEvent, serverId: number, code: number, error?: string) =>
        cb(serverId, code, error);
      ipcRenderer.on('terminal:onExit', listener);
      return () => ipcRenderer.removeListener('terminal:onExit', listener);
    },
  },
  agent: {
    start: (params: AgentStartParams) => ipcRenderer.invoke('agent:start', params),
    abort: () => ipcRenderer.invoke('agent:abort'),
    pickFiles: () =>
      ipcRenderer.invoke('agent:pickFiles') as Promise<{
        attachments: TransferAttachment[];
        errors: string[];
      }>,
    stagePaths: (paths: string[]) =>
      ipcRenderer.invoke('agent:stagePaths', paths) as Promise<{
        attachments: TransferAttachment[];
        errors: string[];
      }>,
    cancelTransfer: (transferId: string) =>
      ipcRenderer.invoke('agent:cancelTransfer', transferId) as Promise<{ ok: boolean }>,
    openPath: (localPath: string) => ipcRenderer.invoke('agent:openPath', localPath),
    revealPath: (localPath: string) => ipcRenderer.invoke('agent:revealPath', localPath),
    onEvent: (cb: (event: AgentEvent) => void) => {
      const listener = (_e: IpcRendererEvent, event: AgentEvent) => cb(event);
      ipcRenderer.on('agent:event', listener);
      return () => ipcRenderer.removeListener('agent:event', listener);
    },
    history: (sessionId: string) => ipcRenderer.invoke('agent:history', sessionId),
    sessions: () => ipcRenderer.invoke('agent:sessions'),
    deleteSession: (sessionId: string) =>
      ipcRenderer.invoke('agent:deleteSession', sessionId),
    confirm: (payload: {
      requestId: string;
      action: 'approve' | 'deny' | 'run_in_terminal' | 'skip';
    }) => ipcRenderer.invoke('agent:confirm', payload),
  },
  llm: {
    list: () => ipcRenderer.invoke('llm:list'),
    create: (data: LLMCreateInput) => ipcRenderer.invoke('llm:create', data),
    update: (id: number, data: Partial<LLMCreateInput>) =>
      ipcRenderer.invoke('llm:update', id, data),
    delete: (id: number) => ipcRenderer.invoke('llm:delete', id),
    activate: (id: number) => ipcRenderer.invoke('llm:activate', id),
    active: () => ipcRenderer.invoke('llm:active'),
    probeTools: (id?: number) =>
      ipcRenderer.invoke('llm:probeTools', id) as Promise<{
        ok: boolean;
        supportsTools: boolean;
        message: string;
      }>,
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch: {
      appearance?: {
        theme?: 'light' | 'dark' | 'system';
        fontSize?: number;
        terminalFontSize?: number;
      };
      transfer?: {
        downloadRoot?: string;
        maxFileSizeMB?: number;
        allowedExtensions?: string[];
      };
      editor?: {
        maxFileSizeMB?: number;
      };
      agent?: {
        maxIterations?: number;
      };
    }) => ipcRenderer.invoke('settings:set', patch),
    pickDirectory: () =>
      ipcRenderer.invoke('settings:pickDirectory') as Promise<
        { canceled: true } | { canceled: false; path: string }
      >,
    nativeTheme: () => ipcRenderer.invoke('settings:nativeTheme'),
    onNativeTheme: (cb: (shouldUseDarkColors: boolean) => void) => {
      const listener = (_e: IpcRendererEvent, dark: boolean) => cb(dark);
      ipcRenderer.on('settings:nativeThemeChanged', listener);
      return () => ipcRenderer.removeListener('settings:nativeThemeChanged', listener);
    },
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion') as Promise<string>,
    openUserGuide: () => ipcRenderer.invoke('app:openUserGuide') as Promise<{ ok: boolean }>,
    openLogs: () => ipcRenderer.invoke('app:openLogs') as Promise<{ ok: boolean }>,
    checkUpdate: () =>
      ipcRenderer.invoke('app:checkUpdate') as Promise<{
        state: string;
        message: string;
        version?: string;
        percent?: number;
      }>,
    quitAndInstall: () => ipcRenderer.invoke('app:quitAndInstall') as Promise<{ ok: boolean }>,
    onUpdate: (
      cb: (status: {
        state: string;
        message: string;
        version?: string;
        percent?: number;
      }) => void,
    ) => {
      const listener = (
        _e: IpcRendererEvent,
        status: { state: string; message: string; version?: string; percent?: number },
      ) => cb(status);
      ipcRenderer.on('app:update', listener);
      return () => ipcRenderer.removeListener('app:update', listener);
    },
  },
  safety: {
    get: () => ipcRenderer.invoke('safety:get'),
    save: (payload: {
      userRules: Array<Record<string, unknown>>;
      disabledConfirmIds: string[];
    }) => ipcRenderer.invoke('safety:save', payload),
    onChanged: (cb: (snapshot: unknown) => void) => {
      const listener = (_e: IpcRendererEvent, snapshot: unknown) => cb(snapshot);
      ipcRenderer.on('safety:changed', listener);
      return () => ipcRenderer.removeListener('safety:changed', listener);
    },
  },
};

export type IpcApi = typeof api;

contextBridge.exposeInMainWorld('api', api);
