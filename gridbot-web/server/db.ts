import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";

export type DbDialect = "postgres" | "sqlite";

export interface DbAdapter {
  dialect: DbDialect;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}

function toPgSql(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

class PostgresAdapter implements DbAdapter {
  dialect: DbDialect = "postgres";
  private pool: Pool;

  constructor(connectionString: string) {
    const disableSsl = process.env.PG_SSL === "false" || connectionString.includes("localhost") || connectionString.includes("127.0.0.1");
    this.pool = new Pool({
      connectionString,
      ssl: disableSsl ? false : { rejectUnauthorized: false },
    });
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(toPgSql(sql), params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async run(sql: string, params: unknown[] = []): Promise<void> {
    await this.pool.query(toPgSql(sql), params);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class SqliteAdapter implements DbAdapter {
  dialect: DbDialect = "sqlite";
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (string | number | bigint | Uint8Array | null)[];
    return stmt.all(...normalized) as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (string | number | bigint | Uint8Array | null)[];
    const row = stmt.get(...normalized) as T | undefined;
    return row ?? null;
  }

  async run(sql: string, params: unknown[] = []): Promise<void> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (string | number | bigint | Uint8Array | null)[];
    stmt.run(...normalized);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export async function createDatabase(explicitSqlitePath?: string): Promise<DbAdapter> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const adapter: DbAdapter =
    databaseUrl && !explicitSqlitePath
      ? new PostgresAdapter(databaseUrl)
      : new SqliteAdapter(
          explicitSqlitePath ??
            path.resolve(process.env.DATA_DIR || "./data", "gridbot.db")
        );

  await initSchema(adapter);
  return adapter;
}

async function initSchema(db: DbAdapter): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`,
    `CREATE TABLE IF NOT EXISTS user_progress (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      progress_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_lab_states (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      experiment_key TEXT NOT NULL,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, experiment_key)
    )`,
    `CREATE TABLE IF NOT EXISTS saved_snapshots (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      experiment_key TEXT NOT NULL,
      map_name TEXT NOT NULL,
      episodes INTEGER NOT NULL,
      solved_at INTEGER,
      state_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_snapshots_user_id ON saved_snapshots(user_id, created_at)`,
  ];

  for (const sql of statements) {
    await db.run(sql);
  }

  // Safe migration for existing databases created before the `role` column existed
  if (db.dialect === "sqlite") {
    const columns = await db.query<{ name: string }>("PRAGMA table_info(users)");
    if (!columns.some((col) => col.name === "role")) {
      await db.run("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    }
  } else {
    await db.run("ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'");
  }
}
