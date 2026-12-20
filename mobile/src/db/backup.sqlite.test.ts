import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { SQLiteDatabase } from "expo-sqlite";
import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4 } from "./schema";

let randomSeed = 0;
vi.mock("expo-crypto", () => ({
  getRandomBytes: (size: number) => {
    const seed = ++randomSeed;
    return Uint8Array.from({ length: size }, (_, index) => (seed + index) & 0xff);
  },
}));

import { exportEncryptedLocalBackup, importEncryptedLocalBackup, importLocalBackup } from "./backup";

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;

class RealSQLiteAdapter {
  constructor(readonly raw: Database) {}

  async getAllAsync<T>(sql: string, ...values: unknown[]): Promise<T[]> {
    const statement = this.raw.prepare(sql);
    try {
      if (values.length) statement.bind(values as (string | number | null)[]);
      const rows: T[] = [];
      while (statement.step()) rows.push(statement.getAsObject() as T);
      return rows;
    } finally {
      statement.free();
    }
  }

  async getFirstAsync<T>(sql: string, ...values: unknown[]): Promise<T | null> {
    const rows = await this.getAllAsync<T>(sql, ...values);
    return rows[0] ?? null;
  }

  async runAsync(sql: string, ...values: unknown[]): Promise<{ changes: number }> {
    this.raw.run(sql, values as (string | number | null)[]);
    return { changes: this.raw.getRowsModified() };
  }

  async withTransactionAsync<T>(callback: () => Promise<T>): Promise<T> {
    this.raw.exec("BEGIN");
    try {
      const result = await callback();
      this.raw.exec("COMMIT");
      return result;
    } catch (error) {
      this.raw.exec("ROLLBACK");
      throw error;
    }
  }

  async withExclusiveTransactionAsync<T>(callback: (transaction: RealSQLiteAdapter) => Promise<T>): Promise<T> {
    this.raw.exec("BEGIN EXCLUSIVE");
    try {
      const result = await callback(this);
      this.raw.exec("COMMIT");
      return result;
    } catch (error) {
      this.raw.exec("ROLLBACK");
      throw error;
    }
  }

  asExpoDatabase(): SQLiteDatabase {
    return this as unknown as SQLiteDatabase;
  }

  count(table: string): number {
    const statement = this.raw.prepare(`SELECT COUNT(*) AS count FROM "${table}"`);
    try {
      statement.step();
      return Number(statement.getAsObject().count);
    } finally {
      statement.free();
    }
  }

  close(): void {
    this.raw.close();
  }
}

function createDatabase(): RealSQLiteAdapter {
  const raw = new SQL.Database();
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(INITIAL_SCHEMA);
  raw.exec(MIGRATION_2);
  raw.exec(MIGRATION_3);
  raw.exec(MIGRATION_4);
  return new RealSQLiteAdapter(raw);
}

function seedRepresentativeData(db: RealSQLiteAdapter): void {
  const now = "2026-12-20T09:00:00.000Z";
  db.raw.run(
    "INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES (?, 'life_area', 'Research', ?, ?)",
    ["node-parent", now, now],
  );
  db.raw.run(
    "INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES (?, 'task', 'Read a paper', ?, ?)",
    ["node-task", now, now],
  );
  db.raw.run(
    "INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, created_at) VALUES (?, ?, ?, 'contains', ?)",
    ["relationship-1", "node-parent", "node-task", now],
  );
  db.raw.run(
    "INSERT INTO tracking_focus_groups (id, title, started_at, created_at) VALUES (?, ?, ?, ?)",
    ["group-1", "Research block", now, now],
  );
  db.raw.run(
    `INSERT INTO tracking_sessions
      (id, node_id, title, status, started_at, ended_at, current_state_since, focus_group_id, created_at, updated_at)
      VALUES (?, ?, ?, 'completed', ?, ?, NULL, ?, ?, ?)`,
    ["session-1", "node-task", "Read a paper", now, now, "group-1", now, now],
  );
  db.raw.run(
    `INSERT INTO tracking_session_segments
      (id, session_id, mode, started_at, ended_at, created_at)
      VALUES (?, ?, 'focus', ?, ?, ?)`,
    ["segment-1", "session-1", now, now, now],
  );
  db.raw.run(
    "INSERT INTO tracking_focus_group_memberships (id, focus_group_id, session_id, joined_at, left_at) VALUES (?, ?, ?, ?, ?)",
    ["membership-1", "group-1", "session-1", now, now],
  );
  db.raw.run(
    `INSERT INTO planning_schedules
      (id, node_id, schedule_kind, planned_start_at, planned_end_at, timezone, status, created_at, updated_at)
      VALUES (?, ?, 'time_block', ?, ?, 'Asia/Kolkata', 'active', ?, ?)`,
    ["schedule-1", "node-task", now, now, now, now],
  );
  db.raw.run(
    `INSERT INTO recurrence_rules
      (id, node_id, frequency, interval, timezone, start_date, status, created_at, updated_at)
      VALUES (?, ?, 'daily', 1, 'Asia/Kolkata', '2026-12-20', 'active', ?, ?)`,
    ["rule-1", "node-task", now, now],
  );
  db.raw.run(
    `INSERT INTO task_occurrences
      (id, recurrence_rule_id, node_id, schedule_id, occurrence_key, scheduled_date, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '2026-12-20', 'pending', ?, ?)`,
    ["occurrence-1", "rule-1", "node-task", "schedule-1", "2026-12-20", now, now],
  );
  db.raw.run(
    `INSERT INTO reminders
      (id, occurrence_id, fire_at, status, delivery_channel, idempotency_key, delivery_revision, created_at, updated_at)
      VALUES (?, ?, ?, 'scheduled', 'expo:device-local-id', 'occurrence:occurrence-1', 1, ?, ?)`,
    ["reminder-1", "occurrence-1", now, now, now],
  );
  db.raw.run(
    `INSERT INTO domain_events
      (id, event_type, entity_type, entity_id, node_id, session_id, occurred_at, recorded_at)
      VALUES (?, 'session_completed', 'session', ?, ?, ?, ?, ?)`,
    ["event-1", "session-1", "node-task", "session-1", now, now],
  );
  db.raw.run(
    "INSERT INTO change_log (id, entity_type, entity_id, operation, payload_json, created_at) VALUES (?, 'session', ?, 'transition', '{}', ?)",
    ["change-1", "session-1", now],
  );
  db.raw.run(
    "INSERT INTO inbox_items (id, title, body, status, created_at, updated_at) VALUES (?, ?, ?, 'open', ?, ?)",
    ["inbox-1", "Remember this", "A capture", now, now],
  );
  db.raw.run(
    "INSERT INTO tracking_session_corrections (id, session_id, reason, segments_json, corrected_at) VALUES (?, ?, ?, '[]', ?)",
    ["correction-1", "session-1", "Fix historical time", now],
  );

  for (let index = 0; index < 600; index += 1) {
    const id = `bulk-node-${index}`;
    db.raw.run(
      "INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES (?, 'note', ?, ?, ?)",
      [id, `Research note ${index}`, now, now],
    );
    db.raw.run(
      `INSERT INTO domain_events
        (id, event_type, entity_type, entity_id, node_id, occurred_at, recorded_at)
        VALUES (?, 'note_created', 'node', ?, ?, ?, ?)`,
      [`bulk-event-${index}`, id, id, now, now],
    );
  }
}

describe("encrypted backup against real SQLite", () => {
  const databases: RealSQLiteAdapter[] = [];
  beforeAll(async () => {
    SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
  });
  afterEach(() => {
    while (databases.length) databases.pop()?.close();
    randomSeed = 0;
  });
  const database = () => {
    const db = createDatabase();
    databases.push(db);
    return db;
  };

  it("round-trips a large relational dataset and disables device-local reminder IDs", async () => {
    const source = database();
    seedRepresentativeData(source);
    const encrypted = await exportEncryptedLocalBackup(source.asExpoDatabase(), "correct horse battery staple");
    const target = database();
    const result = await importEncryptedLocalBackup(target.asExpoDatabase(), encrypted, "correct horse battery staple");

    expect(result.inserted).toBeGreaterThan(600);
    expect(target.count("memory_nodes")).toBe(source.count("memory_nodes"));
    expect(target.count("domain_events")).toBe(source.count("domain_events"));
    expect(target.count("tracking_sessions")).toBe(1);
    expect(target.count("tracking_session_segments")).toBe(1);
    expect(target.count("memory_relationships")).toBe(1);
    expect(target.count("task_occurrences")).toBe(1);
    expect(target.count("inbox_items")).toBe(1);
    expect(target.count("tracking_session_corrections")).toBe(1);
    expect(target.raw.exec("PRAGMA foreign_key_check")).toHaveLength(0);

    const reminder = await target.getFirstAsync<{ status: string; delivery_channel: string }>(
      "SELECT status, delivery_channel FROM reminders WHERE id = 'reminder-1'",
    );
    expect(reminder).toEqual({ status: "cancelled", delivery_channel: "local_notification" });

    const secondImport = await importEncryptedLocalBackup(target.asExpoDatabase(), encrypted, "correct horse battery staple");
    expect(secondImport.inserted).toBe(0);
    expect(secondImport.skipped).toBe(result.inserted);
  });

  it("does not mutate the target when the passphrase is wrong", async () => {
    const source = database();
    seedRepresentativeData(source);
    const encrypted = await exportEncryptedLocalBackup(source.asExpoDatabase(), "correct horse battery staple");
    const target = database();
    target.raw.run(
      "INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES ('keep', 'note', 'Keep me', 'now', 'now')",
    );
    await expect(importEncryptedLocalBackup(target.asExpoDatabase(), encrypted, "incorrect passphrase")).rejects.toThrow(/decrypt/i);
    expect(target.count("memory_nodes")).toBe(1);
    expect((await target.getFirstAsync<{ title: string }>("SELECT title FROM memory_nodes WHERE id = 'keep'"))?.title).toBe("Keep me");
  });

  it("rolls back all imported rows when a later foreign-key constraint fails", async () => {
    const target = database();
    const backup = JSON.stringify({
      format: "perosna-local-backup",
      version: 1,
      exportedAt: "2026-12-20T09:00:00.000Z",
      tables: {
        memory_nodes: [{ id: "new-node", node_type: "note", title: "Should roll back", created_at: "now", updated_at: "now" }],
        memory_relationships: [{ id: "bad-link", source_id: "new-node", target_id: "missing-node", relationship_type: "related to", created_at: "now" }],
      },
    });
    await expect(importLocalBackup(target.asExpoDatabase(), backup)).rejects.toThrow();
    expect(target.count("memory_nodes")).toBe(0);
    expect(target.count("memory_relationships")).toBe(0);
  });

  it("rejects malformed envelope fields before opening a database transaction", async () => {
    const target = database();
    const malformed = JSON.stringify({
      format: "perosna-encrypted-backup",
      version: 1,
      cipher: "xchacha20-poly1305",
      kdf: "pbkdf2-sha256",
      iterations: 310000,
      salt: "not-base64!",
      nonce: "not-base64!",
      ciphertext: "not-base64!",
    });
    await expect(importEncryptedLocalBackup(target.asExpoDatabase(), malformed, "correct horse battery staple")).rejects.toThrow(/decrypt/i);
    expect(target.count("memory_nodes")).toBe(0);
  });
});
