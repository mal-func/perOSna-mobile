import { afterEach, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `30000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { listNoteEntries } from "./notes";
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
});
