import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `40000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { retime } from "../timeline/edit";
import { correctLocalSession, createNode, listCurrentSessions, recordPastSession, removeSession, startLocalSession } from "./repository";
import { exportLocalBackup, importLocalBackup } from "./backup";
import { testDatabase } from "./testDatabase";
import { allSessions } from "./views";

async function action() {
  const database = await testDatabase();
  const db = database.asExpoDatabase();
  const area = await createNode(db, { title: "Work", nodeType: "life_area" });
  const activity = await createNode(db, { title: "Writing", nodeType: "activity", parentId: area });
  const id = await createNode(db, { title: "Draft", nodeType: "action", parentId: activity });
  return { db, id };
}

describe("editing history", () => {
  it("records time after the fact as a finished session with its own change entry", async () => {
    const { db, id } = await action();
    const session = await recordPastSession(db, { nodeId: id, mode: "focus", startedAt: "2026-01-02T23:30:00.000Z", endedAt: "2026-01-03T00:30:00.000Z" });
    expect(await allSessions(db)).toMatchObject([{ id: session, status: "completed", title: "Draft", endedAt: "2026-01-03T00:30:00.000Z" }]);
    expect(await db.getFirstAsync("SELECT COUNT(*) AS n FROM domain_events WHERE session_id = ? AND event_type = 'session_recorded'", session)).toEqual({ n: 1 });
    await expect(recordPastSession(db, { nodeId: id, mode: "focus", startedAt: "2026-01-02T10:00:00.000Z", endedAt: "2026-01-02T09:00:00.000Z" })).rejects.toThrow(/after the start/);
    await expect(recordPastSession(db, { nodeId: id, mode: "focus", startedAt: "2026-01-02T10:00:00.000Z", endedAt: "2999-01-01T00:00:00.000Z" })).rejects.toThrow(/passed/);
  });

  it("ends a session left running, keeping its identity", async () => {
    const { db, id } = await action();
    const session = await startLocalSession(db, { nodeId: id, title: "Draft", mode: "focus" });
    const [running] = await listCurrentSessions(db);
    const started = Date.parse(running!.startedAt);
    const later = started + 3_600_000;
    await correctLocalSession(db, session, "Edited times", retime(running!, started - 600_000, started - 1, later), new Date(later).toISOString(), true);
    expect(await listCurrentSessions(db)).toEqual([]);
    expect(await allSessions(db)).toMatchObject([{ id: session, status: "completed", endedAt: new Date(started - 1).toISOString() }]);
  });
});

describe("removing a record made by mistake", () => {
  it("takes the session out of history, even a corrected one, and older backups do not return it", async () => {
    const { db, id } = await action();
    const backupSource = await recordPastSession(db, { nodeId: id, mode: "focus", startedAt: "2026-01-02T09:00:00.000Z", endedAt: "2026-01-02T10:00:00.000Z" });
    const backup = await exportLocalBackup(db);
    await correctLocalSession(db, backupSource, "Edited times", [{ mode: "focus", startedAt: "2026-01-02T09:00:00.000Z", endedAt: "2026-01-02T09:30:00.000Z" }]);
    await removeSession(db, backupSource);
    await importLocalBackup(db, backup);
    expect(await allSessions(db)).toEqual([]);
    await expect(removeSession(db, backupSource)).rejects.toThrow("already gone");
  });
});
