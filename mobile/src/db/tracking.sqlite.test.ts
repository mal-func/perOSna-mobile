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
  createLocalFocusGroup, createNode, getCurrentFocusGroup, getInactivityThreshold, getTrackingMetricsForRange, listCurrentSessions, listSessionsInRange,
  setInactivityThreshold, setSessionFocusGroup, startLocalSession, transitionLocalSession,
} from "./repository";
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

async function start(db: RealSQLiteAdapter, mode: "focus" | "background") {
  const expo = db.asExpoDatabase();
  const node = await createNode(expo, { title: mode, nodeType: "life_area" });
  return startLocalSession(expo, { nodeId: node, title: mode, mode });
}

describe("tracking controls", () => {
  it("does not open a second session for the same item on a double tap", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const node = await createNode(expo, { title: "Once", nodeType: "life_area" });
    const input = { nodeId: node, title: "Once", mode: "focus" as const };
    const [first, second] = await Promise.all([startLocalSession(expo, input), startLocalSession(expo, input)]);
    expect(second).toBe(first);
    await transitionLocalSession(expo, first, { action: "pause", at: new Date().toISOString() });
    expect(await startLocalSession(expo, input)).toBe(first);
    expect(await listCurrentSessions(expo)).toMatchObject([{ id: first, status: "focus" }]);
  });

  it("keeps one Focus: starting, resuming or refocusing sends the other to the background", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const first = await start(db, "focus");
    const second = await start(db, "focus");
    const status = async () => Object.fromEntries((await listCurrentSessions(expo)).map((item) => [item.id, item.status]));
    expect(await status()).toEqual({ [first]: "background", [second]: "focus" });
    const at = () => new Date().toISOString();
    await transitionLocalSession(expo, first, { action: "set-mode", mode: "focus", at: at() });
    expect(await status()).toEqual({ [first]: "focus", [second]: "background" });
    await transitionLocalSession(expo, second, { action: "pause", at: at() });
    await transitionLocalSession(expo, second, { action: "resume", mode: "focus", at: at() });
    expect(await status()).toEqual({ [first]: "background", [second]: "focus" });
    // Starting something in the background leaves the Focus alone.
    await start(db, "background");
    expect((await status())[second]).toBe("focus");
  });

  it("joins and leaves a focus group while keeping membership history", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const focus = await start(db, "focus");
    const background = await start(db, "background");
    const group = await createLocalFocusGroup(expo, "Block");
    await expect(setSessionFocusGroup(expo, background, group)).rejects.toThrow(/Only Focus/);
    await setSessionFocusGroup(expo, focus, group);
    await setSessionFocusGroup(expo, focus, group);
    expect((await getCurrentFocusGroup(expo))!.sessionIds).toEqual([focus]);
    await setSessionFocusGroup(expo, focus, null);
    expect((await getCurrentFocusGroup(expo))!.sessionIds).toEqual([]);
    await setSessionFocusGroup(expo, focus, group);
    expect(db.count("tracking_focus_group_memberships")).toBe(2);
    expect(await listCurrentSessions(expo)).toHaveLength(2);
  });

  it("applies the chosen threshold and restores it", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const id = await start(db, "background");
    db.raw.run("UPDATE tracking_sessions SET current_state_since = ? WHERE id = ?", [new Date(Date.now() - 45 * 60_000).toISOString(), id]);
    const flagged = async () => (await listCurrentSessions(expo))[0]!.inactivityReviewRecommended;
    expect(await flagged()).toBe(false);
    await setInactivityThreshold(expo, 1800);
    expect(await flagged()).toBe(true);
    await expect(setInactivityThreshold(expo, 5)).rejects.toThrow(/one minute/);

    const target = createDatabase();
    await importLocalBackup(target.asExpoDatabase(), await exportLocalBackup(expo));
    expect(await getInactivityThreshold(target.asExpoDatabase())).toBe(1800);
  });
});

describe("timeline history", () => {
  it("finds old sessions beyond the recent limit and scopes totals", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const old = await start(db, "focus");
    for (let index = 0; index < 101; index += 1) await start(db, "background");
    db.raw.run("UPDATE tracking_sessions SET started_at = '2025-01-05T10:00:00.000Z', status = 'completed', current_state_since = NULL, ended_at = '2025-01-05T11:00:00.000Z' WHERE id = ?", [old]);
    db.raw.run("UPDATE tracking_session_segments SET started_at = '2025-01-05T10:00:00.000Z', ended_at = '2025-01-05T11:00:00.000Z' WHERE session_id = ?", [old]);
    const from = "2025-01-05T00:00:00.000Z";
    const to = "2025-01-06T00:00:00.000Z";
    const sessions = await listSessionsInRange(expo, from, to);
    expect(sessions.map((session) => session.id)).toEqual([old]);
    expect((await getTrackingMetricsForRange(expo, from, to)).focusSeconds).toBe(3600);
    expect((await getTrackingMetricsForRange(expo, from, to, new Set([sessions[0]!.nodeId!]))).focusSeconds).toBe(3600);
    expect((await getTrackingMetricsForRange(expo, from, to, new Set(["elsewhere"]))).focusSeconds).toBe(0);
  });
});
