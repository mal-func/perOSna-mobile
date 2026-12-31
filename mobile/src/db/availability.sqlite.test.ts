import { describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

import { periodAvailability } from "./availability";
import { createLocalRecurrenceRule, createLocalSchedule, materializeLocalOccurrences, rescheduleLocalOccurrence, listLocalOccurrences } from "./repository";
import { testDatabase } from "./testDatabase";
import { insertNode } from "./threeLevels";
import { loadTree } from "./views";

describe("availability from the database", () => {
  it("expands repeats far beyond what is written down, without counting a written one twice", async () => {
    const db = (await testDatabase(11)).asExpoDatabase();
    const area = await insertNode(db, { nodeType: "life_area", title: "Health" });
    const activity = await insertNode(db, { nodeType: "activity", title: "Rest", parentId: area });
    const sleep = await insertNode(db, { nodeType: "action", title: "Sleep", parentId: activity });
    const rule = await createLocalRecurrenceRule(db, {
      nodeId: sleep, frequency: "daily", interval: 1, byWeekday: null, localTime: "23:00", timezone: "UTC",
      startDate: "2026-12-01", endDate: null, maxOccurrences: null, durationSeconds: 8 * 3600, reminderOffsetSeconds: null,
    });
    await materializeLocalOccurrences(db, rule, "2026-12-01", "2026-12-03");
    const tree = await loadTree(db);
    const range = (from: string, to: string) => periodAvailability(db, tree, new Date(from), new Date(to), 0);
    // The night before reaches seven hours in; the night that starts takes one more.
    expect((await range("2026-12-03T00:00:00Z", "2026-12-04T00:00:00Z")).planned.occupied).toBe(8 * 3600);
    expect((await range("2027-06-10T00:00:00Z", "2027-06-11T00:00:00Z")).planned.effort).toBe(8 * 3600);

    const second = (await listLocalOccurrences(db)).find((item) => item.scheduledDate === "2026-12-02")!;
    await rescheduleLocalOccurrence(db, second.id, { scheduledDate: "2026-12-10", scheduledStartAt: "2026-12-10T10:00:00.000Z", scheduledEndAt: "2026-12-10T11:00:00.000Z", deadlineAt: null });
    expect((await range("2026-12-02T12:00:00Z", "2026-12-03T12:00:00Z")).planned.occupied).toBe(0);
    await createLocalSchedule(db, { nodeId: sleep, scheduleKind: "time_block", plannedStartAt: "2026-12-02T13:00:00.000Z", plannedEndAt: "2026-12-02T14:00:00.000Z", timezone: "UTC" });
    expect((await range("2026-12-02T12:00:00Z", "2026-12-03T12:00:00Z")).planned.occupied).toBe(3600);
  });
});
