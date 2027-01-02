import { afterEach, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `30000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { createDatedNote, listNoteEntries, saveNote } from "./notes";
import { captureActivity, quickCapture, setCaptureActivity } from "./capture";
import { addCheckpoint, changeCheckpoint, createNode, deleteNode, renameCheckpoint, updateNode } from "./repository";
import { testDatabase } from "./testDatabase";

async function action() {
  const database = await testDatabase();
  const db = database.asExpoDatabase();
  const area = await createNode(db, { title: "Work", nodeType: "life_area" });
  const activity = await createNode(db, { title: "Writing", nodeType: "activity", parentId: area });
  const id = await createNode(db, { title: "Draft", nodeType: "action", parentId: activity });
  return { db, id };
}

afterEach(() => vi.useRealTimers());

describe("notes area", () => {
  it("lists notes, ideas and checkpoints together, new ones below", async () => {
    const { db, id } = await action();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-01T09:00:00Z"));
    await createNode(db, { title: "An idea", nodeType: "idea", parentId: id });
    vi.setSystemTime(new Date("2026-05-01T09:01:00Z"));
    await addCheckpoint(db, id, "Outline");
    vi.setSystemTime(new Date("2026-05-01T09:02:00Z"));
    await createNode(db, { title: "A note", nodeType: "note", parentId: id });
    expect((await listNoteEntries(db, id)).map((item) => [item.kind, item.title]))
      .toEqual([["idea", "An idea"], ["checkpoint", "Outline"], ["note", "A note"]]);
  });

  it("quick-captures a note into the uncategorised action and lists its text", async () => {
    const database = await testDatabase();
    const db = database.asExpoDatabase();
    const noteId = await quickCapture(db, { kind: "note", title: "Offline capture survives restart" });
    const parent = await db.getFirstAsync<{ parent_id: string }>(
      "SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?", noteId,
    );
    expect(parent?.parent_id).toBeTruthy();
    expect(await listNoteEntries(db, parent!.parent_id)).toEqual([
      expect.objectContaining({ id: noteId, kind: "note", details: "Offline capture survives restart" }),
    ]);
  });

  it("edits a note and a checkpoint in place, keeping ids and completion", async () => {
    const { db, id } = await action();
    const note = await createNode(db, { title: "Old", nodeType: "note", parentId: id });
    const checkpoint = await addCheckpoint(db, id, "Outline");
    await changeCheckpoint(db, checkpoint, "complete");
    await updateNode(db, note, { title: "New", description: "Body" });
    await renameCheckpoint(db, checkpoint, "Outline v2");
    const entries = await listNoteEntries(db, id);
    expect(entries.find((item) => item.id === note)).toMatchObject({ title: "New", details: "Body" });
    expect(entries.find((item) => item.id === checkpoint)).toMatchObject({ title: "Outline v2" });
    expect(entries.find((item) => item.id === checkpoint)!.completedAt).not.toBeNull();
    await expect(renameCheckpoint(db, checkpoint, "  ")).rejects.toThrow(/title/);
  });

  it("removes a note and it stays removed, with a change recorded", async () => {
    const { db, id } = await action();
    const note = await createNode(db, { title: "Gone", nodeType: "note", parentId: id });
    await deleteNode(db, note);
    expect(await listNoteEntries(db, id)).toEqual([]);
    expect(await db.getFirstAsync("SELECT status FROM memory_nodes WHERE id = ?", note)).toEqual({ status: "deleted" });
    expect(await db.getFirstAsync("SELECT COUNT(*) AS n FROM change_log WHERE entity_id = ? AND operation = 'delete'", note)).toEqual({ n: 1 });
  });

  it("titles a new note with its day and keeps typed titles of older notes", async () => {
    const { db, id } = await action();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 30, 23, 50));
    const old = await createNode(db, { title: "My own title", nodeType: "note", parentId: id });
    vi.setSystemTime(new Date(2026, 11, 30, 23, 55));
    const first = await createDatedNote(db, id, "First thing");
    vi.setSystemTime(new Date(2026, 11, 30, 23, 56));
    await createDatedNote(db, id, "Second thing");
    let entries = await listNoteEntries(db, id);
    expect(entries.map((item) => [item.title, item.details, item.date, item.dateTitled])).toEqual([
      ["My own title", null, "2026-12-30", false],
      ["30 December 2026", "First thing", "2026-12-30", true],
      ["30 December 2026", "Second thing", "2026-12-30", true],
    ]);
    await saveNote(db, entries[1]!, { text: "First thing, moved", date: "2027-01-02" });
    await saveNote(db, entries[0]!, { text: "Body", date: "2026-12-29" });
    entries = await listNoteEntries(db, id);
    expect(entries.find((item) => item.id === first)).toMatchObject({ title: "2 January 2027", date: "2027-01-02" });
    expect(entries.find((item) => item.id === old)).toMatchObject({ title: "My own title", details: "Body", date: "2026-12-29" });
    await expect(createDatedNote(db, id, "   ")).rejects.toThrow(/Write something/);
  });
});

describe("default place for quick notes", () => {
  it("files captures made outside any item in the chosen activity, until it is gone", async () => {
    const { db } = await action();
    const activity = await db.getFirstAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE title = 'Writing'");
    await setCaptureActivity(db, activity!.id);
    const parents = async (id: string) => (await db.getFirstAsync<{ title: string }>(
      `WITH RECURSIVE up(id) AS (SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?
         UNION SELECT e.parent_id FROM memory_hierarchy_edges e JOIN up ON e.child_id = up.id)
       SELECT group_concat(n.title, '|') AS title FROM up JOIN memory_nodes n ON n.id = up.id`, id))!.title;
    expect(await parents(await quickCapture(db, { kind: "note", title: "hello" }))).toContain("Writing");
    await deleteNode(db, activity!.id);
    expect(await captureActivity(db)).toBeNull();
    expect(await parents(await quickCapture(db, { kind: "note", title: "again" }))).toContain("Uncategorised");
  });
});
