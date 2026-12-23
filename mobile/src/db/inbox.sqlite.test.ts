import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import {
  archiveInboxItem, createInboxItem, listInboxItems, processInboxItem, restoreInboxItem, updateInboxItem,
} from "./repository";
import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8 } from "./schema";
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
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  return db;
}

describe("inbox lifecycle", () => {
  it("edits, archives, restores and processes once, keeping the original capture", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    await createInboxItem(expo, "Original", "first thought");
    const id = (await listInboxItems(expo))[0]!.id;
    await updateInboxItem(expo, id, "Edited", "");
    await archiveInboxItem(expo, id);
    await expect(updateInboxItem(expo, id, "Nope")).rejects.toThrow(/not found/);
    expect((await listInboxItems(expo, { status: "archived" }))[0]).toMatchObject({ title: "Edited", body: null });
    await restoreInboxItem(expo, id);

    const node = await processInboxItem(expo, id, "note");
    await expect(processInboxItem(expo, id, "note")).rejects.toThrow(/not found/);
    await expect(restoreInboxItem(expo, id)).rejects.toThrow(/not found/);
    expect(db.count("memory_nodes")).toBe(1);
    expect((await listInboxItems(expo, { status: "processed" }))[0]).toMatchObject({ destination_id: node, destination_type: "note" });
    const captured = await db.getFirstAsync<{ metadata_json: string }>("SELECT metadata_json FROM domain_events WHERE event_type = 'inbox_item_captured'");
    expect(JSON.parse(captured!.metadata_json)).toMatchObject({ title: "Original", body: "first thought" });
  });
});
