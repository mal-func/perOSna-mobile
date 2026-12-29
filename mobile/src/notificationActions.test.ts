import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `20000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { startPlannedAction } from "./notificationActions";
import { listCurrentSessions, createNode, startLocalSession, transitionLocalSession } from "./db/repository";
import { testDatabase } from "./db/testDatabase";

async function actionTree() {
  const adapter = await testDatabase();
  const db = adapter.asExpoDatabase();
  const area = await createNode(db, { title: "Research", nodeType: "life_area" });
  const activity = await createNode(db, { title: "Reading", nodeType: "activity", parentId: area });
  const action = await createNode(db, { title: "Read paper", nodeType: "action", parentId: activity });
  return { db, area, action };
}

describe("notification Start action", () => {
  it("starts an action when no session exists and does not duplicate an active session", async () => {
    const { db, action } = await actionTree();
    expect(await startPlannedAction(db, action)).toBe("started");
    expect(await startPlannedAction(db, action)).toBe("already_active");
    expect((await listCurrentSessions(db)).filter((session) => session.nodeId === action)).toHaveLength(1);
  });

  it("resumes an existing paused session instead of returning without starting it", async () => {
    const { db, action } = await actionTree();
    const session = await startLocalSession(db, { nodeId: action, title: "Read paper", mode: "focus" });
    await transitionLocalSession(db, session, { action: "pause", at: new Date(Date.now() + 60_000).toISOString() });

    expect(await startPlannedAction(db, action, new Date(Date.now() + 120_000).toISOString())).toBe("resumed");
    const current = (await listCurrentSessions(db)).find((item) => item.id === session);
    expect(current?.status).toBe("focus");
    expect(current?.segments.at(-1)?.endedAt).toBeNull();
  });

  it("does not start a life area or activity from an action reminder", async () => {
    const { db, area } = await actionTree();
    expect(await startPlannedAction(db, area)).toBe("not_action");
    expect(await startPlannedAction(db, null)).toBe("missing");
    expect(await listCurrentSessions(db)).toHaveLength(0);
  });
});
