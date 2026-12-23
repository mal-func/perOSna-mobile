import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { exportLocalBackup, importLocalBackup } from "./backup";
import {
  addCheckpoint, archiveNode, changeCheckpoint, createNode, getResumption, setNodeCompleted,
  updateNode, updateNodeContext,
} from "./repository";
import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6 } from "./schema";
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
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  return db;
}

async function seedActivity(db: RealSQLiteAdapter) {
  const expo = db.asExpoDatabase();
  const area = await createNode(expo, { title: "Research", nodeType: "life_area" });
  const activity = await createNode(expo, { title: "Review", nodeType: "activity", parentId: area });
  const task = await createNode(expo, { title: "Read", nodeType: "task", parentId: activity });
  return { expo, area, activity, task };
}

describe("task lifecycle and resumption", () => {
  it("completes and reopens a task without archiving it", async () => {
    const db = createDatabase();
    const { expo, area, activity, task } = await seedActivity(db);
    await setNodeCompleted(expo, task, true);
    await expect(setNodeCompleted(expo, task, true)).rejects.toThrow(/already completed/);
    const done = await getResumption(expo, activity);
    expect(done!.tasks[0]).toMatchObject({ id: task, status: "active" });
    expect(done!.tasks[0]!.completed_at).toBeTruthy();
    await setNodeCompleted(expo, task, false);
    expect((await getResumption(expo, activity))!.tasks[0]!.completed_at).toBeNull();
    await expect(setNodeCompleted(expo, area, true)).rejects.toThrow(/Only tasks/);
    await archiveNode(expo, task);
    await expect(setNodeCompleted(expo, task, true)).rejects.toThrow(/not found/);
  });

  it("keeps next step, note and checkpoints independent and through backup", async () => {
    const db = createDatabase();
    const { expo, activity } = await seedActivity(db);
    await updateNodeContext(expo, activity, { reentryNote: "Stopped at section 3" });
    await updateNodeContext(expo, activity, { nextStep: "Summarise" });
    await updateNode(expo, activity, { title: "Literature review" });
    const first = await addCheckpoint(expo, activity, "Search done");
    const second = await addCheckpoint(expo, activity, "Draft");
    await changeCheckpoint(expo, first, "complete");
    await changeCheckpoint(expo, second, "remove");

    const target = createDatabase();
    await importLocalBackup(target.asExpoDatabase(), await exportLocalBackup(expo));
    const resumed = await getResumption(target.asExpoDatabase(), activity);
    expect(resumed).toMatchObject({ reentryNote: "Stopped at section 3", nextStep: "Summarise" });
    expect(resumed!.checkpoints.map((item) => [item.title, Boolean(item.completed_at)])).toEqual([["Search done", true]]);
    expect(target.count("node_checkpoints")).toBe(2);
  });

  it("totals tracked time using corrected intervals", async () => {
    const db = createDatabase();
    const { expo, activity } = await seedActivity(db);
    db.raw.run("INSERT INTO tracking_sessions (id, node_id, title, status, started_at, ended_at, created_at, updated_at) VALUES ('s', ?, 'Review', 'completed', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z', 'x', 'x')", [activity]);
    db.raw.run("INSERT INTO tracking_session_segments (id, session_id, mode, started_at, ended_at, created_at) VALUES ('g', 's', 'focus', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z', 'x')");
    expect((await getResumption(expo, activity))!.focusSeconds).toBe(3600);
    db.raw.run("INSERT INTO tracking_session_corrections (id, session_id, reason, segments_json, corrected_at) VALUES ('c', 's', 'short', ?, '2026-12-02T00:00:00.000Z')",
      [JSON.stringify([{ mode: "background", startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:30:00.000Z" }])]);
    expect(await getResumption(expo, activity)).toMatchObject({ focusSeconds: 0, backgroundSeconds: 1800 });
  });
});
