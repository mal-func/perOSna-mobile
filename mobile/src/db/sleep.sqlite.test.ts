import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `50000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({}));

import { nextSteps } from "./insights";
import { addCheckpoint, changeCheckpoint, correctLocalSession, createNode, listCheckpoints, setTaskStatus, startLocalSession, updateNode } from "./repository";
import { endSleep, sleepState, startSleep } from "./sleep";
import { testDatabase } from "./testDatabase";
import { allSessions, loadTree } from "./views";

async function world() {
  const db = (await testDatabase()).asExpoDatabase();
  const area = await createNode(db, { title: "Work", nodeType: "life_area" });
  const activity = await createNode(db, { title: "Writing", nodeType: "activity", parentId: area });
  const action = await createNode(db, { title: "Draft", nodeType: "action", parentId: activity });
  return { db, area, activity, action };
}

describe("sleep", () => {
  it("is one Background session on one Sleep action, leaving other work alone", async () => {
    const { db, action } = await world();
    const other = await startLocalSession(db, { nodeId: action, title: "Draft", mode: "focus" });
    const [first, second] = await Promise.all([startSleep(db), startSleep(db)]);
    expect(second).toBe(first);
    expect(await startSleep(db)).toBe(first);
    const running = (await sleepState(db)).active!;
    expect(running.status).toBe("background");
    await endSleep(db, running.id);
    const after = await sleepState(db);
    expect(after.active).toBeNull();
    expect(after.last!.id).toBe(first);
    expect((await allSessions(db)).find((session) => session.id === other)!.status).toBe("focus");
    await startSleep(db);
    const tree = await loadTree(db);
    expect([...tree.values()].filter((node) => node.title === "Sleep" && node.type === "action")).toHaveLength(1);
  });

  it("takes corrected times across midnight and refuses an end before the start", async () => {
    const { db } = await world();
    const id = await startSleep(db);
    await endSleep(db, id);
    const night = { mode: "background" as const, startedAt: "2026-01-01T17:30:00.000Z", endedAt: "2026-01-02T01:30:00.000Z" };
    await correctLocalSession(db, id, "Corrected sleep times", [night], new Date().toISOString());
    const { last, active } = await sleepState(db);
    expect(active).toBeNull();
    expect([last!.startedAt, last!.endedAt]).toEqual([night.startedAt, night.endedAt]);
    await expect(correctLocalSession(db, id, "Corrected sleep times", [{ ...night, endedAt: night.startedAt }])).rejects.toThrow();
    expect((await allSessions(db)).filter((session) => session.id === id)).toHaveLength(1);
  });
});

describe("next steps on Home", () => {
  it("lists open actions with a next step or an open checkpoint only", async () => {
    const { db, activity, action } = await world();
    const second = await createNode(db, { title: "Edit", nodeType: "action", parentId: activity });
    await updateNode(db, action, { title: "Draft", nextStep: "Write the ending" });
    await addCheckpoint(db, second, "Read it aloud");
    expect((await nextSteps(db, await loadTree(db))).map((item) => [item.title, item.text]).sort()).toEqual([
      ["Draft", "Write the ending"], ["Edit", "☐ Read it aloud"],
    ]);
    await changeCheckpoint(db, (await listCheckpoints(db, second))[0]!.id, "complete");
    await setTaskStatus(db, action, "completed");
    expect(await nextSteps(db, await loadTree(db))).toEqual([]);
  });
});
