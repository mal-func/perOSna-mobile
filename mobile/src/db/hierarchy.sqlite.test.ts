import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { importLocalBackup } from "./backup";
import {
  addNodeAttachment, archiveNode, createLocalSchedule, createNode, createRelationship, deleteNodeAttachment, getBreadcrumbs,
  getNodeAttachmentData, listChildren, listLocalSchedules, listNodeAttachments, listParentCandidates, moveNode,
  searchLocalNodes, setTaskStatusBulk, startLocalSession, updateLocalSchedule, updateLocalSessionContextNote,
  updateNode, updateRelationship,
} from "./repository";
import { testDatabase } from "./testDatabase";
import type { RealSQLiteAdapter } from "./testAdapter";

const parentsOf = async (db: RealSQLiteAdapter, child: string) =>
  (await db.getAllAsync<{ parent_id: string }>("SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?", child))
    .map((row) => row.parent_id);

async function fixture() {
  const db = await testDatabase();
  const expo = db.asExpoDatabase();
  const area = await createNode(expo, { title: "Research", nodeType: "life_area" });
  const activity = await createNode(expo, { title: "Review", nodeType: "activity", parentId: area });
  const action = await createNode(expo, { title: "Read", nodeType: "action", parentId: activity });
  return { db, expo, area, activity, action };
}

describe("hierarchy integrity", () => {
  it("rejects writes that break the three levels without leaving partial rows", async () => {
    const { db, expo, area, action } = await fixture();
    const before = db.count("memory_nodes");
    await expect(createNode(expo, { title: "x", nodeType: "action", parentId: area })).rejects.toThrow(/only be placed under/);
    await expect(createNode(expo, { title: "x", nodeType: "activity", parentId: action })).rejects.toThrow(/only be placed under/);
    await expect(createNode(expo, { title: "x", nodeType: "note" })).rejects.toThrow(/belongs/);
    expect(db.count("memory_nodes")).toBe(before);
    expect(db.count("change_log")).toBe(db.count("domain_events"));
  });

  it("moves an item atomically, keeping children and cross-links", async () => {
    const { db, expo, area, activity, action } = await fixture();
    const other = await createNode(expo, { title: "Health", nodeType: "life_area" });
    const link = await createRelationship(expo, { sourceId: activity, targetId: area, relationshipType: "uses" });
    await moveNode(expo, activity, other);
    expect(await parentsOf(db, activity)).toEqual([other]);
    expect(await parentsOf(db, action)).toEqual([activity]);
    await expect(updateRelationship(expo, link, "contains")).rejects.toThrow(/Use Move/);
    expect((await listParentCandidates(expo, "activity", activity)).map((row) => row.id).sort()).toEqual([area, other].sort());
    await expect(moveNode(expo, activity, null)).rejects.toThrow();
    expect((await getBreadcrumbs(expo, action)).map((item) => item.id)).toEqual([other, activity]);
  });

  it("normalises an older backup and keeps conflicting parents as cross-links", async () => {
    const { db, expo, activity, action } = await fixture();
    const row = (id: string, node_type: string) => ({ id, node_type, title: id, created_at: "now", updated_at: "now" });
    const backup = JSON.stringify({ format: "perosna-local-backup", version: 1, exportedAt: "now", tables: {
      memory_nodes: [row("old-subject", "subject")],
      memory_relationships: [{ id: "second", source_id: "old-subject", target_id: action, relationship_type: "contains", created_at: "now" }],
    } });
    expect(await importLocalBackup(expo, backup)).toMatchObject({ inserted: 2, demoted: 1 });
    expect(await parentsOf(db, action)).toEqual([activity]);
    expect(await db.getFirstAsync("SELECT node_type FROM memory_nodes WHERE id = 'old-subject'")).toEqual({ node_type: "activity" });
    // The triggers are back afterwards.
    await expect(createNode(expo, { title: "x", nodeType: "action", parentId: "missing" })).rejects.toThrow();
    expect(() => db.raw.run("INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, created_at) VALUES ('z', 'old-subject', ?, 'contains', 'now')", [action]))
      .toThrow(/hierarchy/);
  });
});

describe("item details", () => {
  it("hides archived children unless asked and continues past the page size", async () => {
    const { expo, activity } = await fixture();
    const extra = await createNode(expo, { title: "b", nodeType: "action", parentId: activity });
    expect(await listChildren(expo, activity, { limit: 1 })).toMatchObject({ hasMore: true });
    await archiveNode(expo, extra);
    expect((await listChildren(expo, activity)).items).toHaveLength(1);
    expect((await listChildren(expo, activity, { includeArchived: true })).items).toHaveLength(2);
  });

  it("keeps unrelated properties when editing and changing status in bulk", async () => {
    const { db, expo, action } = await fixture();
    await db.runAsync("UPDATE memory_nodes SET properties_json = ? WHERE id = ?", JSON.stringify({ custom: { a: "b" } }), action);
    await updateNode(expo, action, { title: "Read", dueDate: "2026-12-30", nextStep: "Chapter 2" });
    expect(await setTaskStatusBulk(expo, [action], "completed")).toBe(1);
    expect(await setTaskStatusBulk(expo, [action], "completed")).toBe(0);
    const row = await db.getFirstAsync<{ properties_json: string }>("SELECT properties_json FROM memory_nodes WHERE id = ?", action);
    expect(JSON.parse(row!.properties_json)).toMatchObject({ custom: { a: "b" }, dueDate: "2026-12-30", nextStep: "Chapter 2", taskStatus: "completed" });
    await expect(updateNode(expo, action, { title: "Read", dueDate: "2026-02-30" })).rejects.toThrow(/valid calendar date/);
  });

  it("stores attachments locally", async () => {
    const { expo, action } = await fixture();
    const note = await createNode(expo, { title: "Paper", nodeType: "note", parentId: action });
    const id = await addNodeAttachment(expo, { nodeId: note, fileName: "a.txt", mimeType: "text/plain", sizeBytes: 1, contentBase64: "YQ==" });
    expect(await listNodeAttachments(expo, note)).toHaveLength(1);
    expect((await getNodeAttachmentData(expo, String(id)))?.contentBase64).toBe("YQ==");
    await deleteNodeAttachment(expo, String(id));
    expect(await listNodeAttachments(expo, note)).toEqual([]);
  });

  it("records session notes and edits schedules", async () => {
    const { db, expo, action } = await fixture();
    const session = await startLocalSession(expo, { nodeId: action, title: "Read", mode: "focus" });
    await updateLocalSessionContextNote(expo, session, "Stopped at page 4");
    expect(await db.getFirstAsync("SELECT context_note FROM tracking_sessions WHERE id = ?", session)).toEqual({ context_note: "Stopped at page 4" });
    const id = await createLocalSchedule(expo, { nodeId: action, scheduleKind: "time_block", timezone: "Asia/Kolkata", plannedStartAt: "2027-01-05T03:30:00.000Z", plannedEndAt: "2027-01-05T04:30:00.000Z" });
    await updateLocalSchedule(expo, id, { plannedStartAt: "2027-01-06T03:30:00.000Z", plannedEndAt: "2027-01-06T04:30:00.000Z" });
    expect((await listLocalSchedules(expo))[0]!.plannedStartAt).toBe("2027-01-06T03:30:00.000Z");
  });

  it("searches within a branch, by type and page by page", async () => {
    const { expo, area, activity } = await fixture();
    const other = await createNode(expo, { title: "Health", nodeType: "life_area" });
    await createNode(expo, { title: "Review sleep", nodeType: "activity", parentId: other });
    expect((await searchLocalNodes(expo, "review", { scopeNodeId: area })).map((row) => row.id)).toEqual([activity]);
    expect(await searchLocalNodes(expo, "review", { nodeTypes: ["action"] })).toEqual([]);
    const first = await searchLocalNodes(expo, "review", { limit: 1 });
    const second = await searchLocalNodes(expo, "review", { limit: 1, offset: 1 });
    expect(new Set([first[0]!.id, second[0]!.id]).size).toBe(2);
  });
});
