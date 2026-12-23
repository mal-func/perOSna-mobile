import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NODE_TYPES, canContain } from "@perosna/domain";

let uuidSeed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++uuidSeed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { importLocalBackup } from "./backup";
import {
  createNode, createRelationship, listParentCandidates, moveNode, processInboxItem,
  createInboxItem, listInboxItems, updateRelationship, archiveNode, updateNode, setTaskStatus, setTaskStatusBulk,
  getBreadcrumbs, listChildren, listUnfiled, listLibraryNodes, searchLocalNodes, createLocalSchedule, listLocalSchedules, updateLocalSchedule, listWorkspaceNodes, listLocalMilestones, startLocalSession, updateLocalSessionContextNote, addNodeAttachment, listNodeAttachments, getNodeAttachmentData, deleteNodeAttachment,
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

function createDatabase(migrations = [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8]) {
  const raw = new SQL.Database();
  migrations.forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  return db;
}

function rawNode(db: RealSQLiteAdapter, id: string, type: string) {
  db.raw.run("INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES (?, ?, ?, 'now', 'now')", [id, type, id]);
}
function rawEdge(db: RealSQLiteAdapter, id: string, source: string, target: string, type = "contains") {
  db.raw.run("INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, created_at) VALUES (?, ?, ?, ?, 'now')", [id, source, target, type]);
}
const parentsOf = async (db: RealSQLiteAdapter, child: string) =>
  (await db.getAllAsync<{ parent_id: string }>("SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?", child))
    .map((row) => row.parent_id);

async function seed(db: RealSQLiteAdapter) {
  const expo = db.asExpoDatabase();
  const area = await createNode(expo, { title: "Research", nodeType: "life_area" });
  const subject = await createNode(expo, { title: "Cognitive Science", nodeType: "subject", parentId: area });
  const topic = await createNode(expo, { title: "Emotion Regulation", nodeType: "subject", parentId: subject });
  const activity = await createNode(expo, { title: "Literature Review", nodeType: "activity", parentId: topic });
  const task = await createNode(expo, { title: "Read", nodeType: "task", parentId: activity });
  return { expo, area, subject, topic, activity, task };
}

describe("hierarchy integrity", () => {
  it("database triggers agree with the shared rules for every type pair", () => {
    const db = createDatabase();
    const types = [...NODE_TYPES, "custom_type"];
    types.forEach((type) => { rawNode(db, `p-${type}`, type); rawNode(db, `c-${type}`, type); });
    let edge = 0;
    for (const parent of types) for (const child of types) {
      let accepted = true;
      try {
        rawEdge(db, `e${++edge}`, `p-${parent}`, `c-${child}`);
        db.raw.run("DELETE FROM memory_relationships WHERE id = ?", [`e${edge}`]);
      } catch { accepted = false; }
      expect(accepted, `${parent} -> ${child}`).toBe(canContain(parent, child));
    }
  });

  it("blocks second parents and cycles even for direct SQL writes", () => {
    const db = createDatabase();
    ["a", "b", "c"].forEach((id) => rawNode(db, id, "subject"));
    rawEdge(db, "ab", "a", "b");
    expect(() => rawEdge(db, "cb", "c", "b")).toThrow(/already has a parent/);
    expect(() => rawEdge(db, "cb2", "b", "c", "part of")).toThrow(/already has a parent/);
    rawEdge(db, "bc", "b", "c");
    expect(() => rawEdge(db, "ca", "c", "a")).toThrow(/inside itself/);
    rawEdge(db, "cross", "c", "a", "related to");
    expect(() => db.raw.run("UPDATE memory_relationships SET relationship_type = 'contains' WHERE id = 'cross'")).toThrow(/inside itself/);
  });

  it("rejects invalid repository writes without leaving partial rows", async () => {
    const db = createDatabase();
    const { expo, area, subject, topic, activity, task } = await seed(db);
    const nodes = db.count("memory_nodes");
    const events = db.count("domain_events");
    await expect(createNode(expo, { title: "Loose", nodeType: "task", parentId: area })).rejects.toThrow(/only be placed under: activity/);
    await createInboxItem(expo, "Capture");
    const [item] = await listInboxItems(expo);
    await expect(processInboxItem(expo, item!.id, "task", subject)).rejects.toThrow(/only be placed under/);
    await expect(createRelationship(expo, { sourceId: area, targetId: activity, relationshipType: "contains" })).rejects.toThrow(/already has a parent/);
    await expect(moveNode(expo, subject, topic)).rejects.toThrow(/own descendants/);
    await expect(moveNode(expo, activity, null)).rejects.toThrow(/needs a parent/);
    expect(db.count("memory_nodes")).toBe(nodes);
    expect(db.count("domain_events")).toBe(events + 1); // only the capture
    expect(await parentsOf(db, task)).toEqual([activity]);
  });

  it("moves an item atomically, keeping children and cross-links", async () => {
    const db = createDatabase();
    const { expo, area, subject, activity, task } = await seed(db);
    const link = await createRelationship(expo, { sourceId: activity, targetId: subject, relationshipType: "uses" });
    await moveNode(expo, activity, area);
    expect(await parentsOf(db, activity)).toEqual([area]);
    expect(await parentsOf(db, task)).toEqual([activity]);
    expect(await db.getFirstAsync("SELECT id FROM memory_relationships WHERE id = ?", link)).not.toBeNull();
    await expect(updateRelationship(expo, link, "contains")).rejects.toThrow(/Use Move/);
    const candidates = (await listParentCandidates(expo, "subject", subject)).map((row) => row.id);
    expect(candidates).toEqual([area]);
  });

  it("migrates existing invalid hierarchy data without deleting it", () => {
    const db = createDatabase([INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4]);
    ["a", "b"].forEach((id) => rawNode(db, id, "life_area"));
    rawNode(db, "t", "task");
    rawEdge(db, "at", "a", "t");
    rawEdge(db, "bt", "b", "t");
    db.raw.exec(MIGRATION_5);
    db.raw.exec(MIGRATION_6);
    db.raw.exec(MIGRATION_7);
    db.raw.exec(MIGRATION_8);
    expect(db.count("memory_relationships")).toBe(2);
  });

  it("restores conflicting parent links as cross-links and stays idempotent", async () => {
    const db = createDatabase();
    ["a", "b", "c"].forEach((id) => rawNode(db, id, "subject"));
    rawEdge(db, "local", "a", "c");
    const row = (id: string, source: string) => ({ id, source_id: source, target_id: "c", relationship_type: "contains", properties_json: "{}", created_at: "now" });
    const backup = JSON.stringify({ format: "perosna-local-backup", version: 1, exportedAt: "now",
      tables: { memory_relationships: [row("incoming", "b"), row("same-link", "a")] } });
    expect(await importLocalBackup(db.asExpoDatabase(), backup)).toEqual({ inserted: 1, skipped: 1, demoted: 1 });
    expect(await parentsOf(db, "c")).toEqual(["a"]);
    expect(await db.getFirstAsync<{ relationship_type: string }>("SELECT relationship_type FROM memory_relationships WHERE id = 'incoming'"))
      .toEqual({ relationship_type: "related to" });
    expect(await importLocalBackup(db.asExpoDatabase(), backup)).toEqual({ inserted: 0, skipped: 2 });
  });
});

describe("hierarchy navigation reads", () => {
  it("returns breadcrumbs, direct children and unfiled items", async () => {
    const db = createDatabase();
    const { expo, area, subject, topic, activity, task } = await seed(db);
    expect((await getBreadcrumbs(expo, task)).map((item) => item.id)).toEqual([area, subject, topic, activity]);
    expect((await listChildren(expo, area)).items.map((item) => [item.id, item.child_count])).toEqual([[subject, 1]]);
    const loose = await createNode(expo, { title: "100% loose", nodeType: "task" });
    expect((await listUnfiled(expo)).items.map((item) => item.id)).toEqual([loose]);
    expect((await listLibraryNodes(expo, { query: "100%" })).items.map((item) => item.id)).toEqual([loose]);
    expect((await listChildren(expo, area, { query: "%" })).items).toEqual([]);
  });

  it("continues past the page size and hides archived items unless asked", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const area = await createNode(expo, { title: "Area", nodeType: "life_area" });
    const ids: string[] = [];
    for (const title of ["a", "b", "c"]) ids.push(await createNode(expo, { title, nodeType: "subject", parentId: area }));
    expect(await listChildren(expo, area, { limit: 2 })).toMatchObject({ hasMore: true });
    await archiveNode(expo, ids[0]!);
    expect((await listChildren(expo, area)).items).toHaveLength(2);
    expect((await listChildren(expo, area, { includeArchived: true })).items).toHaveLength(3);
  });

  it("filters Library by type, title and archive state while continuing beyond each page", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const area = await createNode(expo, { title: "Research", nodeType: "life_area" });
    const first = await createNode(expo, { title: "Alpha notes", nodeType: "note" });
    const second = await createNode(expo, { title: "Beta notes", nodeType: "note" });
    const subject = await createNode(expo, { title: "Alpha subject", nodeType: "subject", parentId: area });
    await archiveNode(expo, second);

    const activeNotes = await listLibraryNodes(expo, { nodeType: "note", query: "notes" });
    expect(activeNotes.items.map((item) => item.id)).toEqual([first]);
    expect(activeNotes.hasMore).toBe(false);

    const archivedNotes = await listLibraryNodes(expo, { nodeType: "note", status: "archived" });
    expect(archivedNotes.items.map((item) => item.id)).toEqual([second]);

    const allActive = await listLibraryNodes(expo, { limit: 2 });
    expect(allActive.items).toHaveLength(2);
    expect(allActive.hasMore).toBe(true);
    const nextPage = await listLibraryNodes(expo, { limit: 20 });
    expect(nextPage.items.map((item) => item.id)).toContain(subject);
  });

  it("moves optional hierarchy items, updates breadcrumbs and exposes them as unfiled", async () => {
    const db = createDatabase();
    const { expo, area, subject, topic, activity, task } = await seed(db);

    await expect(moveNode(expo, subject, topic)).rejects.toThrow(/own descendants/);
    await moveNode(expo, topic, area);
    expect((await getBreadcrumbs(expo, topic)).map((item) => item.id)).toEqual([area]);
    expect(await parentsOf(db, activity)).toEqual([topic]);
    expect(await parentsOf(db, task)).toEqual([activity]);

    await moveNode(expo, topic, null);
    expect(await parentsOf(db, topic)).toEqual([]);
    expect((await listUnfiled(expo)).items.map((item) => item.id)).toContain(topic);
    await expect(moveNode(expo, activity, null)).rejects.toThrow(/needs a parent/);
  });

  it("stops breadcrumbs at ambiguous legacy parentage instead of choosing arbitrarily", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const first = await createNode(expo, { title: "First area", nodeType: "life_area" });
    const second = await createNode(expo, { title: "Second area", nodeType: "life_area" });
    const subject = await createNode(expo, { title: "Subject", nodeType: "subject", parentId: first });
    // Simulate conflicting pre-migration data by bypassing the schema-5 insert guard.
    db.raw.exec("DROP TRIGGER memory_hierarchy_guard_insert");
    rawEdge(db, "legacy-second-parent", second, subject);
    expect(await getBreadcrumbs(expo, subject)).toEqual([]);
  });

  it("persists task lifecycle and resumption fields separately from archival", async () => {
    const db = createDatabase();
    const { expo, activity } = await seed(db);
    const task = await createNode(expo, { title: "Prepare analysis", nodeType: "task", parentId: activity });
    await db.runAsync(
      "UPDATE memory_nodes SET properties_json = ? WHERE id = ?",
      JSON.stringify({ reentryNote: "Continue from model comparison", customField: "preserve me" }), task,
    );

    await setTaskStatus(expo, task, "in_progress");
    let row = await db.getFirstAsync<{ properties_json: string; status: string }>(
      "SELECT properties_json, status FROM memory_nodes WHERE id = ?", task,
    );
    let properties = JSON.parse(row!.properties_json) as Record<string, unknown>;
    expect(properties.taskStatus).toBe("in_progress");
    expect(properties.reentryNote).toBe("Continue from model comparison");
    expect(properties.customField).toBe("preserve me");
    expect(row!.status).toBe("active");

    await updateNode(expo, task, {
      title: "Prepare analysis", description: "Compare model fits",
      reentryNote: "Resume at the robustness checks",
      nextStep: "Run posterior predictive checks",
      checkpoint: "All candidate models compared",
    });
    row = await db.getFirstAsync<{ properties_json: string; status: string }>(
      "SELECT properties_json, status FROM memory_nodes WHERE id = ?", task,
    );
    properties = JSON.parse(row!.properties_json) as Record<string, unknown>;
    expect(properties.nextStep).toBe("Run posterior predictive checks");
    expect(properties.checkpoint).toBe("All candidate models compared");
    expect(properties.taskStatus).toBe("in_progress");
    expect(properties.customField).toBe("preserve me");

    await setTaskStatus(expo, task, "completed");
    row = await db.getFirstAsync<{ properties_json: string; status: string }>(
      "SELECT properties_json, status FROM memory_nodes WHERE id = ?", task,
    );
    properties = JSON.parse(row!.properties_json) as Record<string, unknown>;
    expect(properties.taskStatus).toBe("completed");
    expect(typeof properties.completedAt).toBe("string");
    expect(row!.status).toBe("active");

    await setTaskStatus(expo, task, "todo");
    row = await db.getFirstAsync<{ properties_json: string; status: string }>(
      "SELECT properties_json, status FROM memory_nodes WHERE id = ?", task,
    );
    properties = JSON.parse(row!.properties_json) as Record<string, unknown>;
    expect(properties.taskStatus).toBe("todo");
    expect(properties.completedAt).toBeUndefined();
    const eventCountBeforeNoop = db.count("domain_events");
    await setTaskStatus(expo, task, "todo");
    expect(db.count("domain_events")).toBe(eventCountBeforeNoop);
    await expect(setTaskStatus(expo, activity, "completed")).rejects.toThrow(/only tasks and actions/i);
    expect((await db.getAllAsync<{ event_type: string }>(
      "SELECT event_type FROM domain_events WHERE node_id = ? ORDER BY occurred_at", task,
    )).map((event) => event.event_type).sort()).toEqual([
      "node_created", "node_updated", "task_status_changed", "task_status_changed", "task_status_changed",
    ].sort());
  });

  it("stores typed resource, person, event and place metadata without a schema migration", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const resource = await createNode(expo, { title: "Paper", nodeType: "resource" });
    const person = await createNode(expo, { title: "Collaborator", nodeType: "person" });
    const event = await createNode(expo, { title: "Conference", nodeType: "event" });
    const place = await createNode(expo, { title: "Library", nodeType: "place" });

    await updateNode(expo, resource, {
      title: "Paper", resourceUrl: "https://example.org/paper", source: "Journal", creator: "A. Author",
    });
    await updateNode(expo, person, { title: "Collaborator", personRole: "Co-author", personContext: "Discuss the draft", preferredContact: "Email", lastContactDate: "2026-12-20", followUpDate: "2027-01-05" });
    await updateNode(expo, event, { title: "Conference", eventDate: "2027-03-14", eventLocation: "Delhi", milestoneStatus: "achieved", milestoneReflection: "Presented the work and received useful feedback." });
    await updateNode(expo, place, { title: "Library", placeAddress: "Campus central library" });

    const properties = async (id: string) => {
      const row = await db.getFirstAsync<{ properties_json: string }>(
        "SELECT properties_json FROM memory_nodes WHERE id = ?", id,
      );
      return JSON.parse(row!.properties_json) as Record<string, unknown>;
    };
    expect(await properties(resource)).toMatchObject({
      resourceUrl: "https://example.org/paper", source: "Journal", creator: "A. Author",
    });
    await updateNode(expo, resource, { title: "Paper revised" });
    expect(await properties(resource)).toMatchObject({
      resourceUrl: "https://example.org/paper", source: "Journal", creator: "A. Author",
    });
    await updateNode(expo, resource, { title: "Paper revised", resourceUrl: "" });
    expect(await properties(resource)).toMatchObject({ source: "Journal", creator: "A. Author" });
    expect((await properties(resource)).resourceUrl).toBeUndefined();
    expect(await properties(person)).toMatchObject({ personRole: "Co-author", personContext: "Discuss the draft", preferredContact: "Email", lastContactDate: "2026-12-20", followUpDate: "2027-01-05" });
    await expect(updateNode(expo, person, { title: "Collaborator", followUpDate: "2027-02-30" }))
      .rejects.toThrow(/Follow-up date must be a valid calendar date/);
    expect(await properties(event)).toMatchObject({ eventDate: "2027-03-14", eventLocation: "Delhi", milestoneStatus: "achieved", milestoneReflection: "Presented the work and received useful feedback." });
    await updateNode(expo, event, { title: "Conference", milestoneStatus: "celebrated" });
    expect(await properties(event)).toMatchObject({ milestoneStatus: "celebrated", milestoneReflection: "Presented the work and received useful feedback." });
    await expect(updateNode(expo, event, { title: "Conference", milestoneStatus: "unknown" as never }))
      .rejects.toThrow(/Milestone status must be/);
    await expect(updateNode(expo, event, { title: "Conference", eventDate: "2027-02-30" }))
      .rejects.toThrow(/YYYY-MM-DD/);
    expect(await properties(place)).toMatchObject({ placeAddress: "Campus central library" });
  });

  it("stores resource attachments locally and records add/remove history", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const resource = await createNode(expo, { title: "Reference paper", nodeType: "resource" });
    const attachmentId = await addNodeAttachment(expo, {
      nodeId: resource, fileName: "../paper.pdf", mimeType: "application/pdf",
      sizeBytes: 5, contentBase64: "aGVsbG8=",
    });
    expect(await listNodeAttachments(expo, resource)).toMatchObject([{
      id: attachmentId, nodeId: resource, fileName: "paper.pdf",
      mimeType: "application/pdf", sizeBytes: 5,
    }]);
    expect(await getNodeAttachmentData(expo, attachmentId)).toEqual({
      fileName: "paper.pdf", mimeType: "application/pdf", contentBase64: "aGVsbG8=",
    });
    const task = await createNode(expo, { title: "Not a resource", nodeType: "task" });
    await expect(addNodeAttachment(expo, {
      nodeId: task, fileName: "notes.txt", sizeBytes: 5, contentBase64: "aGVsbG8=",
    })).rejects.toThrow(/only be attached to resources/);
    await expect(addNodeAttachment(expo, {
      nodeId: resource, fileName: "large.pdf", sizeBytes: 5 * 1024 * 1024 + 1, contentBase64: "aGVsbG8=",
    })).rejects.toThrow(/5 MB or smaller/);
    await deleteNodeAttachment(expo, attachmentId);
    expect(await listNodeAttachments(expo, resource)).toEqual([]);
    expect(await getNodeAttachmentData(expo, attachmentId)).toBeNull();
    expect((await db.getAllAsync<{ event_type: string }>(
      "SELECT event_type FROM domain_events WHERE entity_id = ? ORDER BY occurred_at, id", attachmentId,
    )).map((event) => event.event_type)).toEqual(["node_attachment_added", "node_attachment_deleted"]);
  });

  it("persists session-specific context notes as append-only history", async () => {
    const db = createDatabase();
    const { expo, activity } = await seed(db);
    const sessionId = await startLocalSession(expo, {
      nodeId: activity, title: "Literature review", mode: "focus",
      contextNote: "Compare the two competing explanations.",
    });
    let row = await db.getFirstAsync<{ context_note: string | null }>(
      "SELECT context_note FROM tracking_sessions WHERE id = ?", sessionId,
    );
    expect(row?.context_note).toBe("Compare the two competing explanations.");
    await updateLocalSessionContextNote(expo, sessionId, "Next: extract predictions and compare evidence.");
    row = await db.getFirstAsync<{ context_note: string | null }>(
      "SELECT context_note FROM tracking_sessions WHERE id = ?", sessionId,
    );
    expect(row?.context_note).toBe("Next: extract predictions and compare evidence.");
    expect(db.count("domain_events")).toBeGreaterThan(0);
    expect(await db.getFirstAsync<{ event_type: string; session_id: string }>(
      "SELECT event_type, session_id FROM domain_events WHERE event_type = 'session_context_updated' ORDER BY occurred_at DESC LIMIT 1",
    )).toMatchObject({ event_type: "session_context_updated", session_id: sessionId });
    await updateLocalSessionContextNote(expo, sessionId, null);
    row = await db.getFirstAsync<{ context_note: string | null }>(
      "SELECT context_note FROM tracking_sessions WHERE id = ?", sessionId,
    );
    expect(row?.context_note).toBeNull();
    await expect(updateLocalSessionContextNote(expo, "missing-session", "Note")).rejects.toThrow(/not found/);
    await expect(updateLocalSessionContextNote(expo, sessionId, "x".repeat(10001))).rejects.toThrow(/10,000 characters/);
  });

  it("updates multiple task statuses atomically and skips idempotent transitions", async () => {
    const db = createDatabase();
    const { expo, area, activity, task } = await seed(db);
    const action = await createNode(expo, { title: "Draft abstract", nodeType: "action", parentId: activity });
    await expect(setTaskStatusBulk(expo, [task, action, area], "completed")).rejects.toThrow(/Only tasks and actions/);
    const initial = await db.getAllAsync<{ id: string; properties_json: string }>(
      "SELECT id, properties_json FROM memory_nodes WHERE id IN (?, ?)", task, action,
    );
    expect(initial.every((row) => !JSON.parse(row.properties_json).taskStatus)).toBe(true);
    expect(await setTaskStatusBulk(expo, [task, action], "completed")).toBe(2);
    expect(await setTaskStatusBulk(expo, [task, action], "completed")).toBe(0);
    const completed = await db.getAllAsync<{ properties_json: string }>(
      "SELECT properties_json FROM memory_nodes WHERE id IN (?, ?)", task, action,
    );
    expect(completed.every((row) => JSON.parse(row.properties_json).taskStatus === "completed")).toBe(true);
  });

  it("persists task due dates without overwriting other task metadata", async () => {
    const db = createDatabase();
    const { expo, activity } = await seed(db);
    const task = await createNode(expo, { title: "Submit draft", nodeType: "task", parentId: activity });
    const person = await createNode(expo, { title: "Collaborator", nodeType: "person" });
    await updateNode(expo, task, {
      title: "Submit draft",
      nextStep: "Finish discussion",
      dueDate: "2027-01-15", taskPriority: "high", estimatedMinutes: 60, assignedPersonId: person,
    });
    let row = await db.getFirstAsync<{ properties_json: string }>(
      "SELECT properties_json FROM memory_nodes WHERE id = ?", task,
    );
    expect(JSON.parse(row!.properties_json)).toMatchObject({
      dueDate: "2027-01-15", taskPriority: "high", estimatedMinutes: "60", assignedPersonId: person,
      nextStep: "Finish discussion",
    });
    await expect(updateNode(expo, task, { title: "Submit draft", dueDate: "2027-02-30" }))
      .rejects.toThrow(/Due date must be a valid calendar date/);
    await expect(updateNode(expo, task, { title: "Submit draft", taskPriority: "critical" as never }))
      .rejects.toThrow(/Task priority must be/);
    await expect(updateNode(expo, task, { title: "Submit draft", estimatedMinutes: 1.5 }))
      .rejects.toThrow(/Estimated duration must be/);
    await expect(updateNode(expo, task, { title: "Submit draft", assignedPersonId: "missing-person" }))
      .rejects.toThrow(/Choose an active person/);
    await updateNode(expo, task, { title: "Submit draft", dueDate: null });
    row = await db.getFirstAsync<{ properties_json: string; status: string }>(
      "SELECT properties_json, status FROM memory_nodes WHERE id = ?", task,
    );
    expect(JSON.parse(row!.properties_json)).toMatchObject({ nextStep: "Finish discussion" });
    expect(JSON.parse(row!.properties_json).dueDate).toBeUndefined();
  });

  it("persists all supported schedule kinds while retaining date-only semantics", async () => {
    const db = createDatabase();
    const { expo, area, activity } = await seed(db);
    const timezone = "Asia/Kolkata";
    await createLocalSchedule(expo, {
      nodeId: activity, scheduleKind: "time_block",
      plannedStartAt: "2027-01-10T09:00:00+05:30",
      plannedEndAt: "2027-01-10T10:00:00+05:30", timezone,
    });
    await createLocalSchedule(expo, {
      nodeId: area, scheduleKind: "period",
      plannedStartDate: "2027-01-01", plannedEndDate: "2027-01-31",
      targetDurationSeconds: 7200, timezone,
    });
    await createLocalSchedule(expo, {
      nodeId: activity, scheduleKind: "deadline",
      deadlineAt: "2027-02-01T17:00:00+05:30", timezone,
    });
    await createLocalSchedule(expo, {
      nodeId: null, scheduleKind: "availability",
      plannedStartDate: "2027-01-01", plannedEndDate: "2027-01-07", timezone,
    });
    const schedules = await listLocalSchedules(expo);
    expect(schedules.map((item) => item.scheduleKind).sort()).toEqual([
      "availability", "deadline", "period", "time_block",
    ]);
    const period = schedules.find((item) => item.scheduleKind === "period");
    expect(period).toMatchObject({
      plannedStartDate: "2027-01-01", plannedEndDate: "2027-01-31",
      targetDurationSeconds: 7200, timezone,
    });
    expect(period?.plannedStartAt).toBeNull();
    const availability = schedules.find((item) => item.scheduleKind === "availability");
    expect(availability?.nodeId).toBeNull();
    expect(availability?.plannedStartDate).toBe("2027-01-01");
    await updateLocalSchedule(expo, period!.id, {
      plannedStartDate: "2027-01-02", plannedEndDate: "2027-02-01",
    });
    const updatedPeriod = (await listLocalSchedules(expo)).find((item) => item.id === period!.id);
    expect(updatedPeriod).toMatchObject({ plannedStartDate: "2027-01-02", plannedEndDate: "2027-02-01" });
    const deadline = schedules.find((item) => item.scheduleKind === "deadline")!;
    await updateLocalSchedule(expo, deadline.id, { deadlineAt: "2027-02-02T17:00:00+05:30" });
    expect((await listLocalSchedules(expo)).find((item) => item.id === deadline.id)?.deadlineAt)
      .toBe("2027-02-02T11:30:00.000Z");
    await expect(createLocalSchedule(expo, {
      nodeId: activity, scheduleKind: "availability",
      plannedStartDate: "2027-01-01", plannedEndDate: "2027-01-07", timezone,
    })).rejects.toThrow(/user-level/);
    await expect(createLocalSchedule(expo, {
      nodeId: activity, scheduleKind: "deadline", timezone,
    })).rejects.toThrow(/require deadlineAt/);
  });

  it("paginates workspace nodes and applies the search term before pagination", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    for (let index = 0; index < 205; index += 1) {
      await createNode(expo, {
        title: "Research resource " + String(index).padStart(3, "0"),
        nodeType: index % 2 === 0 ? "resource" : "artifact",
        description: index % 3 === 0 ? "shared source" : null,
      });
    }
    await createNode(expo, { title: "Unrelated person", nodeType: "person" });
    const first = await listWorkspaceNodes(expo, ["resource", "artifact"], { query: "research resource", limit: 100 });
    const second = await listWorkspaceNodes(expo, ["resource", "artifact"], { query: "research resource", limit: 100, offset: 100 });
    const third = await listWorkspaceNodes(expo, ["resource", "artifact"], { query: "research resource", limit: 100, offset: 200 });
    expect(first.items).toHaveLength(100);
    expect(first.hasMore).toBe(true);
    expect(second.items).toHaveLength(100);
    expect(second.hasMore).toBe(true);
    expect(third.items).toHaveLength(5);
    expect(third.hasMore).toBe(false);
    expect(new Set([...first.items, ...second.items, ...third.items].map((item) => item.id)).size).toBe(205);
    const noMatch = await listWorkspaceNodes(expo, ["resource"], { query: "person" });
    expect(noMatch.items).toEqual([]);
  });

  it("lists dated milestones for the offline calendar in date order", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const later = await createNode(expo, { title: "Conference", nodeType: "event" });
    const earlier = await createNode(expo, { title: "Submit abstract", nodeType: "moment" });
    await createNode(expo, { title: "Undated idea", nodeType: "event" });
    await updateNode(expo, later, { title: "Conference", eventDate: "2027-03-14", eventLocation: "Delhi", milestoneStatus: "achieved" });
    await updateNode(expo, earlier, { title: "Submit abstract", eventDate: "2027-02-01" });
    expect(await listLocalMilestones(expo)).toEqual([
      { id: earlier, title: "Submit abstract", eventDate: "2027-02-01", eventLocation: null, status: "planned" },
      { id: later, title: "Conference", eventDate: "2027-03-14", eventLocation: "Delhi", status: "achieved" },
    ]);
  });

  it("returns typed workspace metadata for people and milestones", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const person = await createNode(expo, { title: "Collaborator", nodeType: "person" });
    const milestone = await createNode(expo, { title: "Submit paper", nodeType: "event" });
    await updateNode(expo, person, { title: "Collaborator", preferredContact: "Email", followUpDate: "2027-01-05" });
    await updateNode(expo, milestone, { title: "Submit paper", eventDate: "2027-02-01", milestoneStatus: "planned" });
    const people = await listWorkspaceNodes(expo, ["person"], { query: "collaborator" });
    const milestones = await listWorkspaceNodes(expo, ["event"], { query: "submit paper" });
    expect(JSON.parse(people.items[0]!.properties_json)).toMatchObject({
      preferredContact: "Email", followUpDate: "2027-01-05",
    });
    expect(JSON.parse(milestones.items[0]!.properties_json)).toMatchObject({
      eventDate: "2027-02-01", milestoneStatus: "planned",
    });
  });

  it("continues local search beyond the first result page without duplicates", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    for (let index = 0; index < 105; index += 1) {
      await createNode(expo, { title: "Pagination result " + String(index).padStart(3, "0"), nodeType: "note" });
    }
    const first = await searchLocalNodes(expo, "pagination", { limit: 100, offset: 0 });
    const second = await searchLocalNodes(expo, "pagination", { limit: 100, offset: 100 });
    expect(first).toHaveLength(100);
    expect(second).toHaveLength(5);
    expect(new Set([...first, ...second].map((item) => item.id)).size).toBe(105);
  });

  it("filters paginated local search by one or more node types", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const note = await createNode(expo, { title: "Shared query note", nodeType: "note" });
    const task = await createNode(expo, { title: "Shared query task", nodeType: "task" });
    const idea = await createNode(expo, { title: "Shared query idea", nodeType: "idea" });
    expect((await searchLocalNodes(expo, "shared query", { nodeTypes: ["task"] })).map((item) => item.id))
      .toEqual([task]);
    expect((await searchLocalNodes(expo, "shared query", { nodeTypes: ["note", "idea"] }))
      .map((item) => item.id).sort()).toEqual([note, idea].sort());
    expect((await searchLocalNodes(expo, "shared query", { nodeTypes: ["task"], limit: 1, offset: 1 })))
      .toEqual([]);
  });

  it("searches locally within a hierarchy branch without leaking sibling areas", async () => {
    const db = createDatabase();
    const expo = db.asExpoDatabase();
    const research = await createNode(expo, { title: "Research", nodeType: "life_area" });
    const subject = await createNode(expo, { title: "Emotion regulation", nodeType: "subject", parentId: research });
    const activity = await createNode(expo, {
      title: "Literature review", nodeType: "activity", parentId: subject,
      description: "Read empirical papers about regulation strategies",
    });
    const otherArea = await createNode(expo, { title: "Personal", nodeType: "life_area" });
    const unrelated = await createNode(expo, {
      title: "Regulation notes", nodeType: "note", parentId: otherArea,
    });
    const archived = await createNode(expo, {
      title: "Archived regulation", nodeType: "note", parentId: research,
    });
    await archiveNode(expo, archived);

    expect((await searchLocalNodes(expo, "regulation")).map((item) => item.id).sort()).toEqual([subject, activity, unrelated].sort());
    expect((await searchLocalNodes(expo, "regulation", { scopeNodeId: research })).map((item) => item.id).sort())
      .toEqual([subject, activity].sort());
    expect((await searchLocalNodes(expo, "regulation", { scopeNodeId: subject })).map((item) => item.id).sort())
      .toEqual([subject, activity].sort());
    expect((await searchLocalNodes(expo, "regulation", { scopeNodeId: research, includeArchived: true })).map((item) => item.id))
      .toContain(archived);
    expect((await searchLocalNodes(expo, "regulation", { scopeNodeId: otherArea })).map((item) => item.id))
      .toEqual([unrelated]);
    expect(await searchLocalNodes(expo, "   ")).toEqual([]);
  });
});
