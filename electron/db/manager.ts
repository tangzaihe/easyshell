/**
 * 数据库管理器
 * 基于 better-sqlite3(同步 API),封装全部 CRUD 操作
 */
import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { initSchema } from './schema';
import { decryptText, encryptText } from './crypto';
import {
  AgentSessionRecord,
  AppearanceSettings,
  clampFontSize,
  clampMaxFileSizeMB,
  clampEditorMaxFileSizeMB,
  DEFAULT_EDITOR_MAX_FILE_SIZE_MB,
  DEFAULT_MAX_FILE_SIZE_MB,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_UI_FONT_SIZE,
  EditorSettings,
  AgentSettings,
  KnowledgeCategory,
  LLMConfigRecord,
  MessageRecord,
  ServerRecord,
  ThemePreference,
  TransferSettingsStored,
} from '../../src/types';
import { clampMaxIterations, DEFAULT_MAX_ITERATIONS } from '../../src/agent/constants';
import { parseSafetyPolicyJson, SafetyPolicyState } from '../../src/safety/policy';

export interface ServerInput {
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

export interface LLMConfigInput {
  name: string;
  provider: string;
  baseURL: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export class DatabaseManager {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    initSchema(this.db);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }

  get path(): string {
    return this.db.name;
  }

  /* ================= 服务器 ================= */

  listServers(): ServerRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM servers ORDER BY id')
      .all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapServer(r));
  }

  getServer(name: string): ServerRecord | undefined {
    const row = this.db.prepare('SELECT * FROM servers WHERE name = ?').get(name) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapServer(row) : undefined;
  }

  getServerById(id: number): ServerRecord | undefined {
    const row = this.db.prepare('SELECT * FROM servers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapServer(row) : undefined;
  }

  insertServer(data: ServerInput): ServerRecord {
    const info = this.db
      .prepare(
        `INSERT INTO servers
           (name, host, port, username, auth_type, password, private_key, private_key_path, passphrase, description, tags)
         VALUES
           (@name, @host, @port, @username, @authType, @password, @privateKey, @privateKeyPath, @passphrase, @description, @tags)`,
      )
      .run({
        name: data.name,
        host: data.host,
        port: data.port,
        username: data.username,
        authType: data.authType,
        password: encryptText(data.password),
        privateKey: encryptText(data.privateKey),
        privateKeyPath: data.privateKeyPath ?? null,
        passphrase: encryptText(data.passphrase),
        description: data.description ?? null,
        tags: data.tags ?? null,
      });
    const created = this.getServerById(Number(info.lastInsertRowid));
    if (!created) throw new Error('创建服务器失败');
    return created;
  }

  updateServer(name: string, data: Partial<ServerInput>): void {
    const existing = this.getServer(name);
    if (!existing) throw new Error(`服务器 ${name} 不存在`);
    const merged = { ...existing, ...data } as ServerInput;
    this.db
      .prepare(
        `UPDATE servers SET
           host=@host, port=@port, username=@username, auth_type=@authType,
           password=@password, private_key=@privateKey, private_key_path=@privateKeyPath,
           passphrase=@passphrase, description=@description, tags=@tags,
           updated_at=datetime('now','localtime')
         WHERE id=@id`,
      )
      .run({
        id: existing.id,
        host: merged.host,
        port: merged.port,
        username: merged.username,
        authType: merged.authType,
        password: encryptText(merged.password),
        privateKey: encryptText(merged.privateKey),
        privateKeyPath: merged.privateKeyPath ?? null,
        passphrase: encryptText(merged.passphrase),
        description: merged.description ?? null,
        tags: merged.tags ?? null,
      });
  }

  deleteServer(name: string): void {
    this.db.prepare('DELETE FROM servers WHERE name = ?').run(name);
  }

  private mapServer(r: Record<string, unknown>): ServerRecord {
    return {
      id: r.id as number,
      name: r.name as string,
      host: r.host as string,
      port: r.port as number,
      username: r.username as string,
      authType: r.auth_type as ServerRecord['authType'],
      password: decryptText(r.password as Buffer | null),
      privateKey: decryptText(r.private_key as Buffer | null),
      privateKeyPath: (r.private_key_path as string | null) ?? undefined,
      passphrase: decryptText(r.passphrase as Buffer | null),
      description: (r.description as string | null) ?? undefined,
      tags: (r.tags as string | null) ?? undefined,
      createdAt: (r.created_at as string | null) ?? undefined,
      updatedAt: (r.updated_at as string | null) ?? undefined,
    };
  }

  /* ================= LLM 配置 ================= */

  listLLMConfigs(): LLMConfigRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM llm_configs ORDER BY is_active DESC, id DESC')
      .all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapLLMConfig(r));
  }

  getActiveLLMConfig(): LLMConfigRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM llm_configs WHERE is_active = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    return row ? this.mapLLMConfig(row) : undefined;
  }

  insertLLMConfig(data: LLMConfigInput): LLMConfigRecord {
    const info = this.db
      .prepare(
        `INSERT INTO llm_configs (name, provider, base_url, api_key, model, temperature, max_tokens)
         VALUES (@name, @provider, @baseURL, @apiKey, @model, @temperature, @maxTokens)`,
      )
      .run({
        name: data.name,
        provider: data.provider,
        baseURL: data.baseURL,
        apiKey: encryptText(data.apiKey),
        model: data.model,
        temperature: data.temperature ?? null,
        maxTokens: data.maxTokens ?? null,
      });
    const created = this.db
      .prepare('SELECT * FROM llm_configs WHERE id = ?')
      .get(info.lastInsertRowid) as unknown as Record<string, unknown>;
    return this.mapLLMConfig(created);
  }

  updateLLMConfig(id: number, data: Partial<LLMConfigInput>): void {
    const existing = this.db
      .prepare('SELECT * FROM llm_configs WHERE id = ?')
      .get(id) as unknown as Record<string, unknown> | undefined;
    if (!existing) throw new Error(`LLM 配置 ${id} 不存在`);
    const mapped = this.mapLLMConfig(existing);
    const merged = { ...mapped, ...data };
    const apiKey =
      data.apiKey === undefined || data.apiKey === '' ? mapped.apiKey : data.apiKey;
    this.db
      .prepare(
        `UPDATE llm_configs SET
           name=@name, provider=@provider, base_url=@baseURL, api_key=@apiKey,
           model=@model, temperature=@temperature, max_tokens=@maxTokens,
           updated_at=datetime('now','localtime')
         WHERE id=@id`,
      )
      .run({
        id,
        name: merged.name,
        provider: merged.provider,
        baseURL: merged.baseURL,
        apiKey: encryptText(apiKey),
        model: merged.model,
        temperature: merged.temperature ?? null,
        maxTokens: merged.maxTokens ?? null,
      });
  }

  deleteLLMConfig(id: number): void {
    this.db.prepare('DELETE FROM llm_configs WHERE id = ?').run(id);
  }

  activateLLMConfig(id: number): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE llm_configs SET is_active = 0').run();
      this.db.prepare('UPDATE llm_configs SET is_active = 1, updated_at=datetime(\'now\',\'localtime\') WHERE id = ?').run(id);
    });
    tx();
  }

  private mapLLMConfig(r: Record<string, unknown>): LLMConfigRecord {
    return {
      id: r.id as number,
      name: r.name as string,
      provider: r.provider as string,
      baseURL: r.base_url as string,
      apiKey: decryptText(r.api_key as Buffer | null),
      model: r.model as string,
      temperature: (r.temperature as number | null) ?? undefined,
      maxTokens: (r.max_tokens as number | null) ?? undefined,
      isActive: (r.is_active as number) === 1,
    };
  }

  /* ================= 会话 ================= */

  createSession(serverId: number | null, title = '新对话'): AgentSessionRecord {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO sessions (id, server_id, title) VALUES (?, ?, ?)')
      .run(id, serverId, title);
    return this.getSession(id)!;
  }

  getSession(id: string): AgentSessionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id as string,
      serverId: (row.server_id as number | null) ?? null,
      title: row.title as string,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  listSessions(): AgentSessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM sessions ORDER BY updated_at DESC')
      .all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as string,
      serverId: (r.server_id as number | null) ?? null,
      title: r.title as string,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    }));
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  renameSession(id: string, title: string): void {
    this.db
      .prepare(`UPDATE sessions SET title=?, updated_at=datetime('now','localtime') WHERE id=?`)
      .run(title, id);
  }

  private touchSession(id: string): void {
    this.db
      .prepare(`UPDATE sessions SET updated_at=datetime('now','localtime') WHERE id=?`)
      .run(id);
  }

  /* ================= 消息 ================= */

  insertMessage(msg: {
    sessionId: string;
    role: string;
    content?: string | null;
    toolCallId?: string;
    toolCalls?: string | null;
  }): MessageRecord {
    const info = this.db
      .prepare(
        `INSERT INTO messages (session_id, role, content, tool_call_id, tool_calls)
         VALUES (@sessionId, @role, @content, @toolCallId, @toolCalls)`,
      )
      .run({
        sessionId: msg.sessionId,
        role: msg.role,
        content: msg.content ?? null,
        toolCallId: msg.toolCallId ?? null,
        toolCalls: msg.toolCalls ?? null,
      });
    this.touchSession(msg.sessionId);
    const row = this.db
      .prepare('SELECT * FROM messages WHERE id = ?')
      .get(info.lastInsertRowid) as unknown as Record<string, unknown>;
    return {
      id: row.id as number,
      sessionId: row.session_id as string,
      role: row.role as MessageRecord['role'],
      content: (row.content as string | null) ?? null,
      toolCallId: (row.tool_call_id as string | null) ?? undefined,
      toolCalls: (row.tool_calls as string | null) ?? null,
      createdAt: row.created_at as string,
    };
  }

  listMessages(sessionId: string): MessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY id')
      .all(sessionId) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      sessionId: r.session_id as string,
      role: r.role as MessageRecord['role'],
      content: (r.content as string | null) ?? null,
      toolCallId: (r.tool_call_id as string | null) ?? undefined,
      toolCalls: (r.tool_calls as string | null) ?? null,
      createdAt: r.created_at as string,
    }));
  }

  /* ================= 工具调用日志 ================= */

  /**
   * 工具结果热路径：消息 + 调用日志 + 可选 ops 在同一事务内写入，减少主进程同步 fsync 次数。
   */
  persistToolStep(input: {
    sessionId: string;
    serverId?: number | null;
    toolName: string;
    argsJson?: string;
    purpose?: string | null;
    envelope: string;
    toolCallId?: string;
    resultOutput?: string;
    success: boolean;
    durationMs?: number;
    opsLogContent?: string | null;
  }): void {
    const run = this.db.transaction(() => {
      this.insertMessage({
        sessionId: input.sessionId,
        role: 'tool',
        toolCallId: input.toolCallId,
        content: input.envelope,
      });
      this.insertToolCallLog({
        sessionId: input.sessionId,
        serverId: input.serverId ?? undefined,
        toolName: input.toolName,
        arguments: input.argsJson,
        purpose: input.purpose ?? undefined,
        resultOutput: input.resultOutput,
        success: input.success,
        durationMs: input.durationMs,
      });
      if (input.serverId != null && input.opsLogContent) {
        this.addOpsLog(input.serverId, input.opsLogContent, 'agent');
      }
    });
    run();
  }

  countToolCallLogs(sessionId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM tool_call_logs WHERE session_id = ?')
      .get(sessionId) as { n: number };
    return Number(row.n);
  }

  insertToolCallLog(log: {
    sessionId?: string;
    serverId?: number;
    toolName: string;
    arguments?: string;
    purpose?: string;
    resultOutput?: string;
    success: boolean;
    durationMs?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO tool_call_logs (session_id, server_id, tool_name, arguments, purpose, result_output, success, duration_ms)
         VALUES (@sessionId, @serverId, @toolName, @arguments, @purpose, @resultOutput, @success, @durationMs)`,
      )
      .run({
        sessionId: log.sessionId ?? null,
        serverId: log.serverId ?? null,
        toolName: log.toolName,
        arguments: log.arguments ?? null,
        purpose: log.purpose ?? null,
        resultOutput: log.resultOutput ?? null,
        success: log.success ? 1 : 0,
        durationMs: log.durationMs ?? null,
      });
  }

  /* ================= 知识档案 ================= */

  upsertKnowledge(entry: {
    serverId: number;
    category: KnowledgeCategory | string;
    key: string;
    content: string;
    source?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO server_knowledge (server_id, category, key, content, source)
         VALUES (@serverId, @category, @key, @content, @source)
         ON CONFLICT(server_id, category, key) DO UPDATE SET
           content=excluded.content, source=excluded.source, updated_at=datetime('now','localtime')`,
      )
      .run({
        serverId: entry.serverId,
        category: entry.category,
        key: entry.key,
        content: entry.content,
        source: entry.source ?? null,
      });
  }

  /** 追加一条运维日志(key 取时间戳+短随机,避免同毫秒覆盖) */
  addOpsLog(serverId: number, content: string, source = 'agent'): void {
    const key = `${new Date().toISOString()}-${randomUUID().slice(0, 8)}`;
    this.upsertKnowledge({ serverId, category: 'ops_log', key, content, source });
  }

  getKnowledgeContent(serverId: number, category: string, key: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT content FROM server_knowledge WHERE server_id=? AND category=? AND key=?`,
      )
      .get(serverId, category, key) as { content: string } | undefined;
    return row?.content;
  }

  /**
   * 组装注入 Agent 的知识档案:
   * 用户备注(全量) → 系统画像(全量,隐藏 collected_at) → 近期运维(限流)
   */
  getKnowledgeSummary(serverId: number, recentOpsLimit = 10): string {
    const notes = this.db
      .prepare(
        `SELECT content FROM server_knowledge
         WHERE server_id=? AND category='user_notes' ORDER BY id`,
      )
      .all(serverId) as Array<{ content: string }>;

    const profile = this.db
      .prepare(
        `SELECT key, content FROM server_knowledge
         WHERE server_id=? AND category='profile' AND key!='collected_at' ORDER BY id`,
      )
      .all(serverId) as Array<{ key: string; content: string }>;

    const ops = this.db
      .prepare(
        `SELECT content FROM server_knowledge
         WHERE server_id=? AND category='ops_log'
         ORDER BY id DESC LIMIT ?`,
      )
      .all(serverId, recentOpsLimit) as Array<{ content: string }>;

    const parts: string[] = [];
    if (notes.length > 0) {
      parts.push('## 用户备注');
      for (const r of notes) parts.push(`- ${r.content}`);
    }
    if (profile.length > 0) {
      parts.push('## 系统画像');
      for (const r of profile) parts.push(`- ${r.key}: ${r.content}`);
    }
    if (ops.length > 0) {
      parts.push('## 近期运维记录');
      // 查询为新→旧,注入时改为旧→新更符合阅读习惯
      for (const r of [...ops].reverse()) parts.push(`- ${r.content}`);
    }
    return parts.join('\n');
  }

  getUserNotes(serverId: number): string {
    const row = this.db
      .prepare(
        `SELECT content FROM server_knowledge WHERE server_id=? AND category='user_notes' AND key='notes'`,
      )
      .get(serverId) as { content: string } | undefined;
    return row?.content ?? '';
  }

  saveUserNotes(serverId: number, content: string): void {
    this.upsertKnowledge({ serverId, category: 'user_notes', key: 'notes', content, source: 'user' });
  }

  getProfile(serverId: number): string {
    const rows = this.db
      .prepare(
        `SELECT key, content FROM server_knowledge WHERE server_id=? AND category='profile' ORDER BY id`,
      )
      .all(serverId) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => `${r.key}: ${r.content}`).join('\n');
  }

  hasProfile(serverId: number): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS x FROM server_knowledge WHERE server_id=? AND category='profile' LIMIT 1`,
      )
      .get(serverId);
    return !!row;
  }

  cleanOldOpsLogs(serverId: number, keepCount = 30): void {
    this.db
      .prepare(
        `DELETE FROM server_knowledge
         WHERE server_id=? AND category='ops_log'
           AND id NOT IN (
             SELECT id FROM server_knowledge
             WHERE server_id=? AND category='ops_log'
             ORDER BY id DESC LIMIT ?
           )`,
      )
      .run(serverId, serverId, keepCount);
  }

  /* ================= 应用设置 ================= */

  getAppSetting(key: string): string | undefined {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value;
  }

  setAppSetting(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      )
      .run(key, value);
  }

  getAppearance(): AppearanceSettings {
    const themeRaw = this.getAppSetting('appearance.theme');
    const theme: ThemePreference =
      themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'system' ? themeRaw : 'dark';
    const fontSize = clampFontSize(this.getAppSetting('appearance.fontSize'), DEFAULT_UI_FONT_SIZE);
    const terminalFontSize = clampFontSize(
      this.getAppSetting('appearance.terminalFontSize'),
      DEFAULT_TERMINAL_FONT_SIZE,
    );
    return { theme, fontSize, terminalFontSize };
  }

  setAppearance(patch: Partial<AppearanceSettings>): AppearanceSettings {
    if (patch.theme) this.setAppSetting('appearance.theme', patch.theme);
    if (patch.fontSize != null) {
      this.setAppSetting(
        'appearance.fontSize',
        String(clampFontSize(patch.fontSize, DEFAULT_UI_FONT_SIZE)),
      );
    }
    if (patch.terminalFontSize != null) {
      this.setAppSetting(
        'appearance.terminalFontSize',
        String(clampFontSize(patch.terminalFontSize, DEFAULT_TERMINAL_FONT_SIZE)),
      );
    }
    return this.getAppearance();
  }

  getTransferStored(): TransferSettingsStored {
    const root = this.getAppSetting('transfer.downloadRoot') ?? '';
    const maxFileSizeMB = clampMaxFileSizeMB(
      this.getAppSetting('transfer.maxFileSizeMB'),
      DEFAULT_MAX_FILE_SIZE_MB,
    );
    let allowedExtensions: string[] = [];
    const raw = this.getAppSetting('transfer.allowedExtensions');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) allowedExtensions = parsed.map((x) => String(x));
      } catch {
        allowedExtensions = raw.split(/[,，\s]+/).filter(Boolean);
      }
    }
    return { downloadRoot: root, maxFileSizeMB, allowedExtensions };
  }

  setTransferStored(patch: Partial<TransferSettingsStored>): TransferSettingsStored {
    if (patch.downloadRoot !== undefined) {
      this.setAppSetting('transfer.downloadRoot', patch.downloadRoot);
    }
    if (patch.maxFileSizeMB != null) {
      this.setAppSetting(
        'transfer.maxFileSizeMB',
        String(clampMaxFileSizeMB(patch.maxFileSizeMB)),
      );
    }
    if (patch.allowedExtensions) {
      this.setAppSetting('transfer.allowedExtensions', JSON.stringify(patch.allowedExtensions));
    }
    return this.getTransferStored();
  }

  getEditor(): EditorSettings {
    return {
      maxFileSizeMB: clampEditorMaxFileSizeMB(
        this.getAppSetting('editor.maxFileSizeMB'),
        DEFAULT_EDITOR_MAX_FILE_SIZE_MB,
      ),
    };
  }

  setEditor(patch: Partial<EditorSettings>): EditorSettings {
    if (patch.maxFileSizeMB != null) {
      this.setAppSetting(
        'editor.maxFileSizeMB',
        String(clampEditorMaxFileSizeMB(patch.maxFileSizeMB)),
      );
    }
    return this.getEditor();
  }

  getAgent(): AgentSettings {
    return {
      maxIterations: clampMaxIterations(
        this.getAppSetting('agent.maxIterations'),
        DEFAULT_MAX_ITERATIONS,
      ),
    };
  }

  setAgent(patch: Partial<AgentSettings>): AgentSettings {
    if (patch.maxIterations != null) {
      this.setAppSetting(
        'agent.maxIterations',
        String(clampMaxIterations(patch.maxIterations)),
      );
    }
    return this.getAgent();
  }

  /* ================= 安全策略 ================= */

  getSafetyPolicy(): SafetyPolicyState {
    const row = this.db
      .prepare(`SELECT rules_json FROM safety_policies WHERE scope='global' ORDER BY id LIMIT 1`)
      .get() as { rules_json: string } | undefined;
    return parseSafetyPolicyJson(row?.rules_json);
  }

  saveSafetyPolicy(state: SafetyPolicyState): SafetyPolicyState {
    const payload = JSON.stringify({
      userRules: state.userRules ?? [],
      disabledConfirmIds: state.disabledConfirmIds ?? [],
    });
    const existing = this.db
      .prepare(`SELECT id FROM safety_policies WHERE scope='global' ORDER BY id LIMIT 1`)
      .get() as { id: number } | undefined;
    if (existing) {
      this.db
        .prepare(
          `UPDATE safety_policies SET rules_json=?, updated_at=datetime('now','localtime') WHERE id=?`,
        )
        .run(payload, existing.id);
    } else {
      this.db
        .prepare(`INSERT INTO safety_policies (scope, rules_json) VALUES ('global', ?)`)
        .run(payload);
    }
    return this.getSafetyPolicy();
  }
}
