import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => {
  const held = new Map<string, { identifier: string; content: { data: Record<string, unknown> }; at: number }>();
  let next = 0;
  return {
    held,
    getPermissionsAsync: vi.fn(async () => ({ granted: true })),
    requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
    setNotificationChannelAsync: vi.fn(async () => undefined),
    setNotificationCategoryAsync: vi.fn(async () => undefined),
    getAllScheduledNotificationsAsync: vi.fn(async () => [...held.values()]),
    cancelScheduledNotificationAsync: vi.fn(async (id: string) => { held.delete(id); }),
    scheduleNotificationAsync: vi.fn(async (input: { content: { data: Record<string, unknown> }; trigger: { date: Date } }) => {
      const identifier = `n${next++}`;
      held.set(identifier, { identifier, content: input.content, at: input.trigger.date.getTime() });
      return identifier;
    }),
  };
});

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock("expo-notifications", () => ({
  ...phone, AndroidImportance: { HIGH: 4 }, AndroidNotificationVisibility: { PRIVATE: 0 }, SchedulableTriggerInputTypes: { DATE: "date" },
}));

import { reconcileScheduledReminders } from "../notifications";
import { planItem, reschedule, setReminder } from "./plan";
import { searchLocalNodes } from "./repository";
import { testDatabase } from "./testDatabase";
import { insertNode } from "./threeLevels";
import { loadTree, plannedItems } from "./views";

const HOUR = 3_600_000;

async function action() {
  const db = (await testDatabase(11)).asExpoDatabase();
  const area = await insertNode(db, { nodeType: "life_area", title: "Work" });
  const activity = await insertNode(db, { nodeType: "activity", title: "Writing", parentId: area });
  return { db, id: await insertNode(db, { nodeType: "action", title: "Draft", parentId: activity }), activity };
}
const items = async (db: Awaited<ReturnType<typeof action>>["db"]) => plannedItems(db, await loadTree(db), null);
const alarms = () => [...phone.held.values()].map((item) => item.at).sort((a, b) => a - b);

describe("reminders of planned times", () => {
  beforeEach(() => phone.held.clear());

  it("keeps the lead time when a one-off moves, and adds none that was not wanted", async () => {
    const { db, id } = await action();
    const start = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR);
    await planItem(db, { nodeId: id, title: "Draft", start, durationMinutes: 60, repeat: "none", remindMinutes: 30 });
    expect(alarms()).toEqual([start.getTime() - HOUR / 2]);
    const later = new Date(start.getTime() + HOUR);
    await reschedule(db, (await items(db))[0]!, later);
    expect(alarms()).toEqual([later.getTime() - HOUR / 2]);

    await setReminder(db, (await items(db))[0]!, null);
    await reschedule(db, (await items(db))[0]!, start);
    expect(alarms()).toEqual([]);
    await setReminder(db, (await items(db))[0]!, 10);
    expect(alarms()).toEqual([start.getTime() - 10 * 60_000]);
  });

  it("keeps the reminder of a moved occurrence", async () => {
    const { db, id } = await action();
    const start = new Date(Date.now() + 26 * HOUR);
    start.setSeconds(0, 0);
    await planItem(db, { nodeId: id, title: "Draft", start, durationMinutes: 60, repeat: "daily", remindMinutes: 15 });
    const first = (await items(db)).find((item) => Date.parse(item.at) === start.getTime())!;
    const before = alarms().length;
    const later = new Date(start.getTime() + HOUR);
    await reschedule(db, first, later);
    expect(alarms()).toContain(later.getTime() - 15 * 60_000);
    expect(alarms()).not.toContain(start.getTime() - 15 * 60_000);
    expect(alarms()).toHaveLength(before);
  });

  it("does not withdraw an alarm Android has not delivered yet", async () => {
    const { db, id } = await action();
    await planItem(db, { nodeId: id, title: "Draft", start: new Date(Date.now() + HOUR), durationMinutes: 30, repeat: "none", remindMinutes: 0 });
    await db.runAsync("UPDATE reminders SET fire_at = ?", new Date(Date.now() - 60_000).toISOString());
    await reconcileScheduledReminders(db);
    await reconcileScheduledReminders(db);
    expect(phone.held.size).toBe(1);
  });

  it("does not match the markup of a formatted note", async () => {
    const { db, activity } = await action();
    await insertNode(db, { nodeType: "note", title: "Plain", parentId: await insertNode(db, { nodeType: "action", title: "Read", parentId: activity }) });
    await db.runAsync("UPDATE memory_nodes SET properties_json = ?, description = 'milk' WHERE title = 'Plain'", JSON.stringify({ richBody: "<ul data-type=\"checkbox\"><li>milk</li></ul>" }));
    expect(await searchLocalNodes(db, "checkbox")).toEqual([]);
    expect((await searchLocalNodes(db, "milk")).map((item) => item.title)).toEqual(["Plain"]);
  });
});
