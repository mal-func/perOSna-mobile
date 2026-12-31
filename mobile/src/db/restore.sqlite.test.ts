import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size).fill(++seed % 251),
}));

import { exportEncryptedLocalBackup, exportLocalBackup, importLocalBackup, verifyEncryptedBackup } from "./backup";
import { DATABASE_VERSION, INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_9, MIGRATION_10, MIGRATION_11, MIGRATION_12, HIERARCHY_TRIGGERS } from "./schema";
import { RealSQLiteAdapter } from "./testAdapter";

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;
const open: RealSQLiteAdapter[] = [];
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
});
afterEach(() => open.splice(0).forEach((db) => db.close()));

/** foreignKeys=false mimics the separate connection used by exclusive transactions on a device. */
function createDatabase(foreignKeys = false) {
  const raw = new SQL.Database();
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_9, HIERARCHY_TRIGGERS, MIGRATION_10, MIGRATION_11, MIGRATION_12].forEach((sql) => raw.exec(sql));
  raw.exec(`PRAGMA foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  return db;
}

const AT = "2026-12-20T09:00:00.000Z";
const node = { id: "n", node_type: "life_area", title: "Read", created_at: AT, updated_at: AT };
const rule = { id: "rule", node_id: "n", frequency: "daily", timezone: "UTC", start_date: "2026-12-20", created_at: AT, updated_at: AT };
const occurrence = (id: string) => ({ id, recurrence_rule_id: "rule", node_id: "n", occurrence_key: "2026-12-20", scheduled_date: "2026-12-20", created_at: AT, updated_at: AT });
const backup = (tables: Record<string, unknown[]>, extra: object = {}) =>
  JSON.stringify({ format: "perosna-local-backup", version: 1, exportedAt: AT, ...extra, tables });
const run = (db: RealSQLiteAdapter, raw: string) => importLocalBackup(db.asExpoDatabase(), raw);

describe("restore safety", () => {
  it("keeps the tracking-start boundary when restoring into a fresh install", async () => {
    const source = createDatabase();
    source.raw.run("UPDATE user_tracking_state SET tracking_started_at = ?", [AT]);
    const target = createDatabase();
    await run(target, await exportLocalBackup(source.asExpoDatabase()));
    const state = () => target.getFirstAsync<{ tracking_started_at: string }>("SELECT tracking_started_at FROM user_tracking_state");
    expect(await state()).toEqual({ tracking_started_at: AT });
    // A value already on this device is never replaced.
    await run(target, backup({ user_tracking_state: [{ user_id: "local-user", tracking_started_at: "2020-01-01T00:00:00.000Z", updated_at: AT }] }));
    expect(await state()).toEqual({ tracking_started_at: AT });
  });

  it("rejects broken links even when the connection does not enforce them", async () => {
    const db = createDatabase();
    const raw = backup({ memory_nodes: [node], memory_relationships: [
      { id: "r", source_id: "n", target_id: "missing", relationship_type: "related to", created_at: AT },
    ] });
    await expect(run(db, raw)).rejects.toThrow(/broken links/);
    expect(db.count("memory_nodes")).toBe(0);
  });

  it("fails on invalid rows instead of reporting them as duplicates", async () => {
    const db = createDatabase();
    await expect(run(db, backup({ memory_nodes: [node, { ...node, id: "blank", title: "  " }] }))).rejects.toThrow(/CHECK/);
    expect(db.count("memory_nodes")).toBe(0);
  });

  it("merges an occurrence both devices generated, moving its reminder across", async () => {
    const db = createDatabase(true);
    await run(db, backup({ memory_nodes: [node], recurrence_rules: [rule], task_occurrences: [occurrence("local")] }));
    await run(db, backup({ memory_nodes: [node], recurrence_rules: [rule], task_occurrences: [occurrence("remote")], reminders: [
      { id: "rem", occurrence_id: "remote", fire_at: AT, idempotency_key: "occurrence:remote", created_at: AT, updated_at: AT },
    ] }));
    expect(db.count("task_occurrences")).toBe(1);
    expect(await db.getFirstAsync("SELECT occurrence_id, idempotency_key FROM reminders"))
      .toEqual({ occurrence_id: "local", idempotency_key: "occurrence:local" });
  });

  it("does not reopen a session that is completed on this device", async () => {
    const db = createDatabase(true);
    const session = { id: "s", title: "Read", status: "completed", started_at: AT, ended_at: AT, created_at: AT, updated_at: AT };
    await run(db, backup({ tracking_sessions: [session] }));
    await run(db, backup({ tracking_session_segments: [{ id: "g", session_id: "s", mode: "focus", started_at: AT, ended_at: null, created_at: AT }] }));
    expect(db.count("tracking_session_segments")).toBe(0);
  });

  it("refuses backups from a newer app and accepts older ones", async () => {
    const db = createDatabase();
    await expect(run(db, backup({ memory_nodes: [node] }, { schemaVersion: DATABASE_VERSION + 1 }))).rejects.toThrow(/newer version/);
    expect(await run(db, backup({ memory_nodes: [node] }))).toEqual({ inserted: 1, skipped: 0 });
  });

  it("verifies an encrypted file without writing anything", async () => {
    const source = createDatabase();
    await run(source, backup({ memory_nodes: [node] }));
    const file = await exportEncryptedLocalBackup(source.asExpoDatabase(), "correct horse battery");
    const report = await verifyEncryptedBackup(file, "correct horse battery");
    expect(report.counts.memory_nodes).toBe(1);
    await expect(verifyEncryptedBackup(file, "wrong passphrase!!")).rejects.toThrow(/Could not decrypt/);
  });
});
