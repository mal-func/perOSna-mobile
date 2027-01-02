import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `30000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({
  cancelOccurrenceReminder: vi.fn(), cancelScheduleReminder: vi.fn(), reconcileScheduledReminders: vi.fn(),
  scheduleLocalScheduleReminder: vi.fn(async () => "scheduled"),
}));

import { createLocalRecurrenceRule, createLocalSchedule, createNode, createRelationship, deleteNode, getTrackingMetricsForRange, listNodeRelationships, listSessionsInRange, startLocalSession, transitionLocalSession } from "./repository";
import { DEFAULT_LIFE_AREAS, ensureAction, seedDefaultLifeAreas } from "./threeLevels";
import { addResourceType, logResource, resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { exportLocalBackup, importLocalBackup } from "./backup";
import { childrenOf, loadTree, recentWork } from "./views";
import { MIGRATION_10 } from "./schema";

describe("starter life areas", () => {
  it("seeds useful defaults once and does not recreate a deleted starter category", async () => {
    const adapter = await testDatabase(10);
    const db = adapter.asExpoDatabase();
    const areas = await db.getAllAsync<{ id: string; title: string; properties_json: string }>(
      "SELECT id, title, properties_json FROM memory_nodes WHERE node_type = 'life_area' ORDER BY title",
    );
    expect(areas.map((item) => item.title)).toEqual(DEFAULT_LIFE_AREAS.map((item) => item.title).sort());
    expect(areas.every((item) => JSON.parse(item.properties_json).starterCategory === true)).toBe(true);
    await deleteNode(db, areas[0]!.id);
    expect(await seedDefaultLifeAreas(db)).toBe(false);
    expect(await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM memory_nodes WHERE node_type = 'life_area'"))
      .toEqual({ count: DEFAULT_LIFE_AREAS.length });
  });

  it("still seeds starter categories when an existing install only has the Uncategorised placeholder", async () => {
    const adapter = await testDatabase(9);
    const db = adapter.asExpoDatabase();
    await ensureAction(db);
    await db.execAsync(MIGRATION_10);
    expect(await seedDefaultLifeAreas(db)).toBe(true);
    const areas = await db.getAllAsync<{ title: string }>("SELECT title FROM memory_nodes WHERE node_type = 'life_area'");
    expect(areas.map((item) => item.title)).toContain("Uncategorised");
    for (const starter of DEFAULT_LIFE_AREAS) expect(areas.map((item) => item.title)).toContain(starter.title);
  });

  it("restores starter-category deletion without duplicating defaults", async () => {
    const source = (await testDatabase(10)).asExpoDatabase();
    const target = (await testDatabase(10)).asExpoDatabase();
    const deleted = await source.getFirstAsync<{ id: string }>(
      "SELECT id FROM memory_nodes WHERE title = ? AND node_type = ?", "Research", "life_area",
    );
    await deleteNode(source, deleted!.id);
    await importLocalBackup(target, await exportLocalBackup(source));
    const areas = await target.getAllAsync<{ id: string; title: string; status: string }>(
      "SELECT id, title, status FROM memory_nodes WHERE node_type = ? ORDER BY title", "life_area",
    );
    expect(areas).toHaveLength(DEFAULT_LIFE_AREAS.length);
    expect(areas.find((area) => area.id === deleted!.id)?.status).toBe("deleted");
    expect(areas.find((area) => area.id === deleted!.id)?.title).toBe("Deleted item");
  });

  it("does not add starter categories to an existing database with user-created life areas", async () => {
    const adapter = await testDatabase(9);
    const db = adapter.asExpoDatabase();
    await createNode(db, { title: "My own area", nodeType: "life_area" });
    await db.execAsync(MIGRATION_10);
    expect(await seedDefaultLifeAreas(db)).toBe(false);
    expect(await db.getAllAsync<{ title: string }>("SELECT title FROM memory_nodes WHERE node_type = 'life_area'"))
      .toEqual([{ title: "My own area" }]);
  });
});

describe("deleting hierarchy categories", () => {
  it("deletes a life area and all descendants for good, cancels planning, erases tracked time and keeps resource records", async () => {
    const adapter = await testDatabase(9);
    const db = adapter.asExpoDatabase();
    const area = await createNode(db, { title: "Research", nodeType: "life_area" });
    const activity = await createNode(db, { title: "Reading", nodeType: "activity", parentId: area });
    const action = await createNode(db, { title: "Read paper", nodeType: "action", parentId: activity });
    const siblingArea = await createNode(db, { title: "Health", nodeType: "life_area" });
    const siblingActivity = await createNode(db, { title: "Running", nodeType: "activity", parentId: siblingArea });
    const siblingAction = await createNode(db, { title: "Jog", nodeType: "action", parentId: siblingActivity });
    await createRelationship(db, { sourceId: siblingAction, targetId: action, relationshipType: "related to" });

    const bookResource = await addResourceType(db, "Books", "items");
    await logResource(db, { contextId: action, typeId: bookResource, amount: 2 });

    const sessionId = await startLocalSession(db, { nodeId: action, title: "Read paper", mode: "focus" });
    const session = await db.getFirstAsync<{ started_at: string }>("SELECT started_at FROM tracking_sessions WHERE id = ?", sessionId);
    const end = new Date(Date.parse(session!.started_at) + 60_000).toISOString();
    await transitionLocalSession(db, sessionId, { action: "complete", at: end });

    const scheduleId = await createLocalSchedule(db, {
      nodeId: action, scheduleKind: "time_block", plannedStartAt: new Date(Date.now() + 86_400_000).toISOString(),
      plannedEndAt: new Date(Date.now() + 86_400_000 + 1_800_000).toISOString(), timezone: "UTC",
    });
    const ruleId = await createLocalRecurrenceRule(db, {
      nodeId: action, frequency: "daily", interval: 1, byWeekday: null, localTime: "10:00", timezone: "UTC",
      startDate: "2026-12-25", endDate: null, maxOccurrences: null, durationSeconds: 1800, reminderOffsetSeconds: 600,
    });
    await db.runAsync(
      `INSERT INTO task_occurrences
        (id, recurrence_rule_id, node_id, occurrence_key, scheduled_date, status, created_at, updated_at)
        VALUES ('occ-delete', ?, ?, '2026-12-25', '2026-12-25', 'pending', ?, ?)`,
      ruleId, action, session!.started_at, session!.started_at,
    );
    await db.runAsync(
      `INSERT INTO reminders
        (id, schedule_id, fire_at, status, delivery_channel, created_at, updated_at)
        VALUES ('rem-schedule', ?, ?, 'scheduled', 'local_notification', ?, ?)`,
      scheduleId, end, session!.started_at, session!.started_at,
    );
    await db.runAsync(
      `INSERT INTO reminders
        (id, occurrence_id, fire_at, status, delivery_channel, created_at, updated_at)
        VALUES ('rem-occurrence', 'occ-delete', ?, 'scheduled', 'local_notification', ?, ?)`,
      end, session!.started_at, session!.started_at,
    );

    await deleteNode(db, area);

    const statuses = await db.getAllAsync<{ id: string; status: string }>(
      "SELECT id, status FROM memory_nodes WHERE id IN (?, ?, ?) ORDER BY id", area, activity, action,
    );
    expect(statuses).toHaveLength(3);
    expect(statuses.every((row) => row.status === "deleted")).toBe(true);
    expect((await db.getFirstAsync<{ status: string }>("SELECT status FROM memory_nodes WHERE id = ?", siblingArea))?.status).toBe("active");
    expect((await db.getFirstAsync<{ status: string }>("SELECT status FROM memory_nodes WHERE id = ?", siblingAction))?.status).toBe("active");
    expect((await listNodeRelationships(db, siblingAction)).some((link) => link.relatedNodeId === action)).toBe(false);
    await expect(createRelationship(db, { sourceId: siblingAction, targetId: action, relationshipType: "related to" })).rejects.toThrow("Both relationship endpoints must exist.");

    expect((await db.getFirstAsync<{ status: string }>("SELECT status FROM planning_schedules WHERE id = ?", scheduleId))?.status).toBe("cancelled");
    expect((await db.getFirstAsync<{ status: string }>("SELECT status FROM recurrence_rules WHERE id = ?", ruleId))?.status).toBe("ended");
    expect((await db.getFirstAsync<{ status: string }>("SELECT status FROM task_occurrences WHERE id = 'occ-delete'"))?.status).toBe("dismissed");
    expect(await db.getAllAsync<{ status: string }>("SELECT status FROM reminders WHERE id IN ('rem-schedule', 'rem-occurrence')"))
      .toEqual([{ status: "cancelled" }, { status: "cancelled" }]);

    expect(await listSessionsInRange(db, session!.started_at, end)).toEqual([]);
    expect(await db.getFirstAsync("SELECT COUNT(*) AS count FROM tracking_session_segments")).toEqual({ count: 0 });
    const words = await db.getAllAsync<{ text: string }>(
      "SELECT metadata_json AS text FROM domain_events UNION ALL SELECT payload_json FROM change_log");
    expect(words.filter((row) => row.text.includes("Read paper"))).toEqual([]);
    // The history stays append-only afterwards.
    await expect(db.runAsync("UPDATE domain_events SET metadata_json = '{}'")).rejects.toThrow("append-only");

    const tree = await loadTree(db);
    const report = await resourceReport(db, tree, null);
    expect(report.rows.find((row) => row.id === "uncategorised-removed")?.usage[bookResource]).toBe(2);
    expect(childrenOf(tree, null, "life_area").map((node) => node.id)).toContain(siblingArea);
    expect(childrenOf(tree, null, "life_area").map((node) => node.id)).not.toContain(area);
    expect(await recentWork(db, tree, null)).toEqual([]);
    expect(await db.getFirstAsync("SELECT COUNT(*) AS count FROM domain_events WHERE event_type = 'node_purged'")).toEqual({ count: 3 });
  });

  it("deleting an activity removes its actions but leaves its life area and sibling activity active", async () => {
    const adapter = await testDatabase(9);
    const db = adapter.asExpoDatabase();
    const area = await createNode(db, { title: "Work", nodeType: "life_area" });
    const activity = await createNode(db, { title: "Project", nodeType: "activity", parentId: area });
    const action = await createNode(db, { title: "Draft", nodeType: "action", parentId: activity });
    const sibling = await createNode(db, { title: "Meetings", nodeType: "activity", parentId: area });
    await deleteNode(db, activity);
    const tree = await loadTree(db);
    expect(tree.get(area)?.status).toBe("active");
    expect(tree.get(sibling)?.status).toBe("active");
    expect(tree.get(activity)?.status).toBe("deleted");
    expect(tree.get(action)?.status).toBe("deleted");
    expect(childrenOf(tree, area, "activity").map((node) => node.id)).toEqual([sibling]);
  });
  it("deleting an action leaves its activity and life area intact", async () => {
    const adapter = await testDatabase(9);
    const db = adapter.asExpoDatabase();
    const area = await createNode(db, { title: "Health", nodeType: "life_area" });
    const activity = await createNode(db, { title: "Running", nodeType: "activity", parentId: area });
    const action = await createNode(db, { title: "Morning run", nodeType: "action", parentId: activity });
    await deleteNode(db, action);
    const tree = await loadTree(db);
    expect(tree.get(area)?.status).toBe("active");
    expect(tree.get(activity)?.status).toBe("active");
    expect(tree.get(action)?.status).toBe("deleted");
  });
});

describe("erasing notes for good", () => {
  it("does not bring them back from an older backup", async () => {
    const db = (await testDatabase(10)).asExpoDatabase();
    const area = await createNode(db, { title: "Home", nodeType: "life_area" });
    const activity = await createNode(db, { title: "Garden", nodeType: "activity", parentId: area });
    const action = await createNode(db, { title: "Weeding", nodeType: "action", parentId: activity });
    const note = await createNode(db, { title: "Secret seeds", description: "under the shed", nodeType: "note", parentId: action });
    await startLocalSession(db, { nodeId: action, title: "Weeding", mode: "focus" });
    const backup = await exportLocalBackup(db);
    await deleteNode(db, action);
    await importLocalBackup(db, backup);
    expect(await db.getFirstAsync("SELECT title, description, status FROM memory_nodes WHERE id = ?", note))
      .toEqual({ title: "Deleted item", description: null, status: "deleted" });
    expect(await db.getFirstAsync("SELECT COUNT(*) AS count FROM tracking_sessions")).toEqual({ count: 0 });
    expect(await db.getFirstAsync("SELECT COUNT(*) AS count FROM memory_relationships WHERE relationship_type NOT IN ('contains', 'part of') AND (source_id = ? OR target_id = ?)", action, action)).toEqual({ count: 0 });
  });
});
