import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `10000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({
  cancelOccurrenceReminder: vi.fn(), cancelScheduleReminder: vi.fn(), reconcileScheduledReminders: vi.fn(),
  scheduleLocalScheduleReminder: vi.fn(async () => "scheduled"),
}));

import { quickCapture } from "./capture";
import { addPersonToAction, listActionPeople, listPeople, removePersonFromAction } from "./people";
import { planItem, reschedule } from "./plan";
import { createNode } from "./repository";
import { addResourceType, logResource, resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { applyThreeLevels } from "./threeLevels";
import { containedWith, itemTimeline, loadTree, pathLabel, plannedItems, sharedRelations } from "./views";

async function world() {
  const adapter = await testDatabase();
  const db = adapter.asExpoDatabase();
  const area = await createNode(db, { title: "Health", nodeType: "life_area" });
  const running = await createNode(db, { title: "Running", nodeType: "activity", parentId: area });
  const cooking = await createNode(db, { title: "Cooking", nodeType: "activity", parentId: area });
  const jog = await createNode(db, { title: "Jog", nodeType: "action", parentId: running });
  const soup = await createNode(db, { title: "Soup", nodeType: "action", parentId: cooking });
  return { adapter, db, area, running, cooking, jog, soup };
}

describe("quick capture", () => {
  it("files things under the untitled levels of wherever it was used, reusing them", async () => {
    const { db, running } = await world();
    const loose = await quickCapture(db, { kind: "note", title: "Loose thought" });
    const second = await quickCapture(db, { kind: "action", title: "Call the bank" });
    const here = await quickCapture(db, { kind: "note", title: "Shoes", contextId: running });
    const tree = await loadTree(db);
    expect(pathLabel(tree, loose)).toBe("Uncategorised › Untitled activity › Untitled action");
    expect(pathLabel(tree, second)).toBe("Uncategorised › Untitled activity");
    expect(pathLabel(tree, here)).toBe("Health › Running › Untitled action");
  });
});

describe("people and relations", () => {
  it("relates actions and activities through a shared person, and keeps equal names apart", async () => {
    const { db, running, cooking, jog, soup } = await world();
    const ravi = await addPersonToAction(db, jog, { name: "Ravi" });
    const otherRavi = await addPersonToAction(db, soup, { name: "Ravi" });
    expect(otherRavi).not.toBe(ravi);
    let tree = await loadTree(db);
    expect(await sharedRelations(db, tree, jog)).toEqual([]);
    await addPersonToAction(db, soup, { personId: ravi });
    tree = await loadTree(db);
    expect((await sharedRelations(db, tree, jog)).map((item) => item.id)).toEqual([soup]);
    expect((await sharedRelations(db, tree, running)).map((item) => item.id)).toEqual([cooking]);
    expect(containedWith(tree, running).map((item) => item.id)).toEqual([cooking]);
    expect((await listPeople(db)).find((person) => person.id === ravi)?.actions).toBe(2);
    await removePersonFromAction(db, soup, ravi);
    expect((await listActionPeople(db, soup)).map((person) => person.id)).toEqual([otherRavi]);
    await expect(addPersonToAction(db, running, { name: "Sam" })).rejects.toThrow("actions");
  });

  it("carries people recorded before version 9 onto the actions they belonged to", async () => {
    const adapter = await testDatabase(8);
    const insert = (id: string, type: string, properties = "{}") => adapter.raw.run(
      "INSERT INTO memory_nodes (id, node_type, title, properties_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'now', 'now')", [id, type, id, properties]);
    insert("Asha", "person");
    insert("Ring", "task", '{"assignedPersonId":"Asha"}');
    await applyThreeLevels(adapter.asExpoDatabase());
    expect((await listActionPeople(adapter.asExpoDatabase(), "Ring")).map((person) => person.name)).toEqual(["Asha"]);
  });
});

describe("resources", () => {
  it("totals logged amounts and splits them one level down", async () => {
    const { db, area, running, cooking, jog, soup } = await world();
    const fuel = await addResourceType(db, "Fuel", "litres");
    await logResource(db, { contextId: jog, typeId: "resource-money", amount: 100 });
    await logResource(db, { contextId: soup, typeId: "resource-money", amount: 40 });
    await logResource(db, { contextId: cooking, typeId: fuel, amount: 2 });
    const tree = await loadTree(db);
    const report = await resourceReport(db, tree, area);
    expect(report.total["resource-money"]).toBe(140);
    expect(report.total[fuel]).toBe(2);
    expect(report.rows.map((row) => [row.id, row.usage["resource-money"] ?? 0])).toEqual([[running, 100], [cooking, 40]]);
    await expect(logResource(db, { contextId: jog, typeId: fuel, amount: 0 })).rejects.toThrow("above zero");
  });
});

describe("planning", () => {
  it("shows scheduled and repeating actions, with unplanned ones after them on the timeline", async () => {
    const { db, area, jog, soup } = await world();
    const start = new Date(Date.now() + 86_400_000);
    await planItem(db, { nodeId: jog, title: "Jog", start, durationMinutes: 30, repeat: "none", remindMinutes: null });
    const tree = await loadTree(db);
    expect((await plannedItems(db, tree, null)).map((item) => [item.nodeId, item.at])).toEqual([[jog, start.toISOString()]]);
    expect((await itemTimeline(db, tree, area)).map((card) => [card.nodeId, card.kind])).toEqual([[jog, "planned"], [soup, "unplanned"]]);
    await planItem(db, { nodeId: soup, title: "Soup", start, durationMinutes: 30, repeat: "daily", remindMinutes: null });
    expect((await plannedItems(db, tree, new Set([soup]))).filter((item) => item.repeats).length).toBeGreaterThan(30);
  });

  it("keeps date-only and deadline plans distinct, and moves one without losing its kind", async () => {
    const { db, jog, soup } = await world();
    const start = new Date(Date.now() + 86_400_000);
    await planItem(db, { nodeId: jog, title: "Jog", start, durationMinutes: 30, repeat: "none", remindMinutes: null, kind: "day" });
    await planItem(db, { nodeId: soup, title: "Soup", start, durationMinutes: 30, repeat: "none", remindMinutes: null, kind: "deadline" });
    const tree = await loadTree(db);
    const before = await plannedItems(db, tree, null);
    expect(before.map((item) => [item.nodeId, item.allDay, item.deadline]).sort()).toEqual([[jog, true, false], [soup, false, true]].sort());
    const later = new Date(start.getTime() + 2 * 86_400_000);
    await reschedule(db, before.find((item) => item.nodeId === soup)!, later);
    expect((await plannedItems(db, tree, new Set([soup]))).map((item) => [item.at, item.deadline])).toEqual([[later.toISOString(), true]]);
  });
});
