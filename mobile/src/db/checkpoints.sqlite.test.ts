import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { exportLocalBackup, importLocalBackup } from "./backup";
import { addCheckpoint, archiveNode, changeCheckpoint, createNode, listCheckpoints } from "./repository";
import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_9, MIGRATION_11, MIGRATION_12, HIERARCHY_TRIGGERS } from "./schema";
import { RealSQLiteAdapter } from "./testAdapter";

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;
const open: RealSQLiteAdapter[] = [];
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
});
afterEach(() => open.splice(0).forEach((db) => db.close()));

function createDatabase() {
  const raw = new SQL.Database();
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_9, HIERARCHY_TRIGGERS, MIGRATION_11, MIGRATION_12].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  return db;
}

describe("checkpoints", () => {
  it("records completion and removal and survives backup", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const node = await createNode(expo, { title: "Review", nodeType: "life_area" });
    const first = await addCheckpoint(expo, node, "Search done");
    const second = await addCheckpoint(expo, node, "Draft");
    await changeCheckpoint(expo, first, "complete");
    await changeCheckpoint(expo, second, "remove");
    await expect(changeCheckpoint(expo, second, "complete")).rejects.toThrow(/not found/);

    const target = createDatabase();
    await importLocalBackup(target.asExpoDatabase(), await exportLocalBackup(expo));
    const restored = await listCheckpoints(target.asExpoDatabase(), node);
    expect(restored.map((item) => [item.title, Boolean(item.completed_at)])).toEqual([["Search done", true]]);
    expect(target.count("node_checkpoints")).toBe(2);
    expect(db.count("change_log")).toBe(db.count("domain_events"));
  });

  it("refuses blank titles and archived items", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const node = await createNode(expo, { title: "Review", nodeType: "life_area" });
    await expect(addCheckpoint(expo, node, "  ")).rejects.toThrow(/title/);
    await archiveNode(expo, node);
    await expect(addCheckpoint(expo, node, "Late")).rejects.toThrow(/not found/);
  });
});
