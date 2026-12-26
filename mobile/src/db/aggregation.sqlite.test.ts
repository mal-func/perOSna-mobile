import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `20000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({
  cancelOccurrenceReminder: vi.fn(), cancelScheduleReminder: vi.fn(), reconcileScheduledReminders: vi.fn(),
  scheduleLocalScheduleReminder: vi.fn(async () => "scheduled"),
}));

import { initializeDatabase } from "./initialize";
import { offBy, planActual } from "./insights";
import { listTransactions } from "./ledger";
import { defineMetric, recordObservation, summariseMetrics } from "./metrics";
import { createNode, deleteNode } from "./repository";
import { logResource, resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { describeNode, loadTree, subtree, type PlannedItem } from "./views";

async function world(version: 9 | 10 = 9) {
  const adapter = await testDatabase(version);
  const db = adapter.asExpoDatabase();
  const area = await createNode(db, { title: "Fitness", nodeType: "life_area" });
  const running = await createNode(db, { title: "Running", nodeType: "activity", parentId: area });
  const lifting = await createNode(db, { title: "Lifting", nodeType: "activity", parentId: area });
  const jog = await createNode(db, { title: "Jog", nodeType: "action", parentId: running });
  const squat = await createNode(db, { title: "Squat", nodeType: "action", parentId: lifting });
  return { adapter, db, area, running, lifting, jog, squat };
}

describe("aggregation at each level", () => {
  it("rolls measurements up from action to activity to area", async () => {
    const { db, area, running, jog, squat } = await world();
    const metricId = await defineMetric(db, { name: "Heart points", unit: "", aggregation: "sum" });
    await recordObservation(db, { metricId, value: 5, contextId: jog });
    await recordObservation(db, { metricId, value: 7, contextId: squat });
    const tree = await loadTree(db);
    const total = async (id: string) => (await summariseMetrics(db, subtree(tree, id)))[0]?.value;
    expect([await total(jog), await total(running), await total(area)]).toEqual([5, 5, 12]);
  });

  it("rolls resource use up the same way", async () => {
    const { db, area, running, jog, squat } = await world();
    await logResource(db, { typeId: "resource-money", amount: 100, contextId: jog });
    await logResource(db, { typeId: "resource-money", amount: 40, contextId: squat });
    const tree = await loadTree(db);
    const total = async (id: string) => (await resourceReport(db, tree, id)).total["resource-money"];
    expect([await total(jog), await total(running), await total(area)]).toEqual([100, 100, 140]);
  });

  it("names a deleted action as removed wherever its history is shown", async () => {
    const { db, jog } = await world();
    await deleteNode(db, jog);
    expect(describeNode(await loadTree(db), jog)).toEqual({ title: "Uncategorised", removed: true, path: "Removed action: Jog" });
  });
});

describe("upgrading a version 10 database", () => {
  it("moves old resource entries into the ledger once", async () => {
    const { adapter, db, jog } = await world(10);
    adapter.raw.run(
      "INSERT INTO resource_entries (id, node_id, resource_type_id, amount, note, occurred_at, created_at) VALUES (?, ?, 'resource-money', 25, 'bus', ?, ?)",
      ["entry-1", jog, "2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z"],
    );
    await initializeDatabase(db);
    await initializeDatabase(db);
    expect(await db.getFirstAsync("PRAGMA user_version;")).toEqual({ user_version: 11 });
    const rows = await listTransactions(db);
    expect(rows.map((row) => [row.kind, row.delta, row.node_id])).toEqual([["consumption", -25, jog]]);
  });
});

describe("planned against actual", () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
  const block: PlannedItem = {
    key: "s:1", source: "schedule", id: "1", nodeId: "n", title: "Jog", at: at(10, 23), end: at(11, 1),
    allDay: false, deadline: false, repeats: false, status: "pending", period: false, targetSeconds: null,
  };
  const session = (startedAt: string, endedAt: string | null) => ({ startedAt, endedAt }) as Parameters<typeof planActual>[1][number];

  it("compares a block that runs past midnight with the session that started nearest to it", () => {
    const result = planActual(block, [session(at(10, 8), at(10, 9)), session(at(10, 23, 12), at(11, 0, 50))]);
    expect([result?.startMinutes, result?.endMinutes]).toEqual([12, -10]);
    expect([offBy(12), offBy(-10), offBy(0)]).toEqual(["12m late", "10m early", "on time"]);
  });

  it("says nothing when no work started that day or the plan has no time", () => {
    expect(planActual(block, [session(at(11, 0, 5), null)])).toBeNull();
    expect(planActual({ ...block, allDay: true }, [session(at(10, 23), null)])).toBeNull();
  });
});
