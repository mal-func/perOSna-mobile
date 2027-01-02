import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `40000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({}));

import { buildReport } from "./report";
import { archiveNode, createNode, deleteNode, listDeleted, restoreDeleted, setAvailability, startLocalSession, windowsOf } from "./repository";
import { testDatabase } from "./testDatabase";
import { loadTree } from "./views";

async function world() {
  const db = (await testDatabase()).asExpoDatabase();
  const area = await createNode(db, { title: "Work", nodeType: "life_area" });
  const activity = await createNode(db, { title: "Writing", nodeType: "activity", parentId: area });
  const action = await createNode(db, { title: "Draft", nodeType: "action", parentId: activity });
  const old = await createNode(db, { title: "Old", nodeType: "action", parentId: activity });
  return { db, area, activity, action, old };
}

// Older versions only hid what was deleted; those items must stay restorable.
async function hide(db: Awaited<ReturnType<typeof world>>["db"], root: string) {
  const rows = await db.getAllAsync<{ id: string; status: string }>(
    `WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT e.child_id FROM memory_hierarchy_edges e JOIN s ON e.parent_id = s.id)
     SELECT n.id, n.status FROM memory_nodes n JOIN s ON s.id = n.id WHERE n.status <> 'deleted'`, root);
  for (const row of rows) {
    await db.runAsync("UPDATE memory_nodes SET status = 'deleted' WHERE id = ?", row.id);
    await db.runAsync(
      "INSERT INTO domain_events (id, event_type, entity_type, entity_id, node_id, occurred_at, recorded_at, metadata_json) VALUES (?, 'node_deleted', 'node', ?, ?, ?, ?, ?)",
      `hide-${root}-${row.id}`, row.id, row.id, new Date().toISOString(), new Date().toISOString(),
      JSON.stringify({ deletedRootId: root, previousStatus: row.status }));
  }
}

describe("restoring items an older version hid", () => {
  it("brings back everything deleted together, as it was", async () => {
    const { db, area, action, old } = await world();
    await archiveNode(db, old);
    await hide(db, area);
    expect((await listDeleted(db)).map((item) => item.title)).toEqual(["Work"]);
    await restoreDeleted(db, area);
    const tree = await loadTree(db);
    expect([tree.get(area)!.status, tree.get(action)!.status, tree.get(old)!.status]).toEqual(["active", "active", "archived"]);
    expect(await listDeleted(db)).toEqual([]);
  });

  it("asks for the parent first when it is gone too", async () => {
    const { db, activity, action } = await world();
    await hide(db, action);
    await hide(db, activity);
    await expect(restoreDeleted(db, action)).rejects.toThrow("Restore Writing first.");
  });
});

describe("usual times and reports", () => {
  it("keeps several windows and still reads a single old one", async () => {
    const { db, activity } = await world();
    const windows = [{ weekdays: [0], from: "09:00", to: "11:00" }, { weekdays: [5], from: "15:00", to: "18:00" }];
    await setAvailability(db, activity, windows);
    const row = await db.getFirstAsync<{ properties_json: string }>("SELECT properties_json FROM memory_nodes WHERE id = ?", activity);
    expect(windowsOf(JSON.parse(row!.properties_json).availability)).toEqual(windows);
    expect(windowsOf(windows[0])).toEqual([windows[0]]);
    await expect(setAvailability(db, activity, [{ weekdays: [1], from: "12:00", to: "11:00" }])).rejects.toThrow("end time");
  });

  it("counts only the time inside the chosen range", async () => {
    const { db, action, area } = await world();
    await startLocalSession(db, { nodeId: action, title: "Draft", mode: "focus" });
    const now = Date.now();
    const report = await buildReport(db, await loadTree(db), now - 86_400_000, now + 60_000);
    expect(report.sessions).toBe(1);
    expect(report.areas.map((row) => [row.id, row.seconds > 0])).toEqual([[area, true]]);
    expect((await buildReport(db, await loadTree(db), 0, 1000)).sessions).toBe(0);
  });
});
