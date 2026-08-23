/**
 * SQLite 建表 SQL
 */
import type BetterSqlite3 from 'better-sqlite3';

export const SCHEMA_SQL = `
-- 服务器配置
CREATE TABLE IF NOT EXISTS servers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL UNIQUE,
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL DEFAULT 22,
  username      TEXT NOT NULL,
  auth_type     TEXT NOT NULL DEFAULT 'password',
  password      BLOB,
  private_key   BLOB,
  private_key_path TEXT,
  passphrase    BLOB,
  description   TEXT,
  tags          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- LLM 配置
CREATE TABLE IF NOT EXISTS llm_configs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  provider      TEXT NOT NULL DEFAULT 'openai',
  base_url      TEXT NOT NULL,
  api_key       BLOB,
  model         TEXT NOT NULL,
  temperature   REAL,
  max_tokens    INTEGER,
  is_active     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- AI 对话会话
CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,
  server_id     INTEGER,
  title         TEXT NOT NULL DEFAULT '新对话',
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
);

-- 消息记录
CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    TEXT NOT NULL,
  role          TEXT NOT NULL,
  content       TEXT,
  tool_call_id  TEXT,
  tool_calls    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- 工具调用审计日志
CREATE TABLE IF NOT EXISTS tool_call_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    TEXT,
  server_id     INTEGER,
  tool_name     TEXT NOT NULL,
  arguments     TEXT,
  purpose       TEXT,
  result_output TEXT,
  success       INTEGER NOT NULL DEFAULT 1,
  duration_ms   INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE SET NULL
);

-- 服务器知识档案(系统画像 + 运维日志 + 用户备注)
CREATE TABLE IF NOT EXISTS server_knowledge (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id     INTEGER NOT NULL,
  category      TEXT NOT NULL,
  key           TEXT NOT NULL,
  content       TEXT NOT NULL,
  source        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(server_id, category, key),
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_server ON server_knowledge(server_id);
CREATE INDEX IF NOT EXISTS idx_tool_logs_server ON tool_call_logs(server_id);
CREATE INDEX IF NOT EXISTS idx_sessions_server ON sessions(server_id);

-- 应用设置(外观等 KV)
CREATE TABLE IF NOT EXISTS app_settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);

-- 命令安全策略(全局用户规则)
CREATE TABLE IF NOT EXISTS safety_policies (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  scope         TEXT NOT NULL,
  server_id     INTEGER,
  rules_json    TEXT NOT NULL,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
);
`;

export function initSchema(db: BetterSqlite3.Database): void {
  db.exec(SCHEMA_SQL);
  ensureColumn(db, 'tool_call_logs', 'purpose', 'TEXT');
}

function ensureColumn(
  db: BetterSqlite3.Database,
  table: string,
  column: string,
  typeSql: string,
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeSql}`);
}
