import { createDatedNote, listNoteEntries, saveNote } from "./notes";
import { toggleCheck } from "../richText";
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

import { dateTitle, dayKey } from "../timeline/month";
import { quickCapture } from "./capture";
import { areaSummaries, returnCandidates } from "./insights";
import { addPersonToAction, listActionPeople, listPeople, listPersonActions, removePersonFromAction, setPersonNote } from "./people";
import { adherence, homePlanSections, mostActiveAreas, pickUp } from "./insights";
import { currentPlan, planItem, reminderChoiceFromOffset, removePlan, reschedule, settlePlanned } from "./plan";
import { createNode, listLocalRecurrenceRules, setAvailability, setDomainOrder, startLocalSession, transitionLocalSession, updateNode } from "./repository";
import { addResourceType, logResource, resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { applyThreeLevels } from "./threeLevels";
import { allSessions, childrenOf, containedWith, isDormant, itemTimeline, lastWorkedByNode, loadTree, pathLabel, plannedEnd, plannedItems, recentWork, sharedRelations } from "./views";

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
    expect(tree.get(loose)!.title).toBe(dateTitle(dayKey(Date.now())));
    expect(await db.getFirstAsync("SELECT description FROM memory_nodes WHERE id = ?", loose)).toEqual({ description: "Loose thought" });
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
    expect((await listPersonActions(db, ravi)).map((action) => [action.title, action.activity_title, action.life_area_title])).toEqual([
      ["Soup", "Cooking", "Health"], ["Jog", "Running", "Health"],
    ]);
    await setPersonNote(db, ravi, "Runs on Sundays");
    expect((await listActionPeople(db, soup)).find((person) => person.id === ravi)).toMatchObject({ note: "Runs on Sundays", where: expect.stringContaining("Jog") });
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

describe("derived relations", () => {
  it("relates actions and activities through shared non-time, non-money resource use", async () => {
    const { db, running, cooking, jog, soup } = await world();
    const fuel = await addResourceType(db, "Fuel", "litres");
    await logResource(db, { contextId: jog, typeId: fuel, amount: 2 });
    await logResource(db, { contextId: soup, typeId: fuel, amount: 1 });
    // Shared money use must not create a conceptual relationship.
    await logResource(db, { contextId: jog, typeId: "resource-money", amount: 20 });
    await logResource(db, { contextId: soup, typeId: "resource-money", amount: 35 });
    const tree = await loadTree(db);
    expect((await sharedRelations(db, tree, jog)).map((item) => item.id)).toEqual([soup]);
    expect((await sharedRelations(db, tree, running)).map((item) => item.id)).toEqual([cooking]);
  });
});

describe("resources", () => {
  it("counts time with nothing running as idle, from the first session, for everything only", async () => {
    const { db, area, jog } = await world();
    const hour = 3_600_000;
    const now = Date.now();
    const iso = (hoursAgo: number) => new Date(now - hoursAgo * hour).toISOString();
    let tree = await loadTree(db);
    expect((await resourceReport(db, tree, null)).total.idle).toBeUndefined();
    const session = await startLocalSession(db, { nodeId: jog, title: "Jog", mode: "focus" });
    await db.runAsync("UPDATE user_tracking_state SET tracking_started_at = ?", iso(5));
    await db.runAsync("UPDATE tracking_sessions SET started_at = ?, current_state_since = ? WHERE id = ?", iso(4), iso(4), session);
    await db.runAsync("UPDATE tracking_session_segments SET started_at = ? WHERE session_id = ?", iso(4), session);
    await transitionLocalSession(db, session, { action: "pause", at: iso(3) });
    tree = await loadTree(db);
    const report = await resourceReport(db, tree, null, null, iso(0));
    expect(report.total.time).toBe(3600);
    expect(report.total.idle).toBe(4 * 3600);
    expect(report.idle.map((gap) => gap.start)).toEqual([iso(3), iso(5)]);
    expect((await resourceReport(db, tree, null, iso(2), iso(0))).total.idle).toBe(2 * 3600);
    expect((await resourceReport(db, tree, area)).total.idle).toBeUndefined();
  });

  it("files global and contextual resource use under the correct placeholder action", async () => {
    const { db, running } = await world();
    await logResource(db, { typeId: "resource-money", amount: 15 });
    await logResource(db, { contextId: running, typeId: "resource-money", amount: 10 });
    const tree = await loadTree(db);
    const entries = await db.getAllAsync<{ node_id: string; title: string }>(
      "SELECT r.node_id, n.title FROM resource_transactions r JOIN memory_nodes n ON n.id = r.node_id ORDER BY r.created_at, r.id",
    );
    expect(entries.map((entry) => `${pathLabel(tree, entry.node_id)} › ${entry.title}`).sort()).toEqual([
      "Health › Running › Untitled action",
      "Uncategorised › Untitled activity › Untitled action",
    ].sort());
  });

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
  it("restores the reminder choice when editing a recurring plan", () => {
    expect(reminderChoiceFromOffset(undefined)).toBe(0);
    expect(reminderChoiceFromOffset(null)).toBeNull();
    expect(reminderChoiceFromOffset(0)).toBe(0);
    expect(reminderChoiceFromOffset(600)).toBe(10);
    expect(reminderChoiceFromOffset(3600)).toBe(60);
    expect(reminderChoiceFromOffset(86400)).toBe(1440);
    expect(reminderChoiceFromOffset(900)).toBe(15);
    expect(reminderChoiceFromOffset(2700)).toBe("custom");
  });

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

describe("periods, targets and planned against actual", () => {
  it("compares a period with the work inside and outside it, and keeps its length when moved", async () => {
    const { db, running, jog } = await world();
    const now = Date.now();
    const first = new Date(now - 3 * 86_400_000);
    await planItem(db, {
      nodeId: running, title: "Running", start: first, durationMinutes: 0, repeat: "none", remindMinutes: null,
      kind: "period", periodEnd: new Date(now + 3 * 86_400_000), targetHours: 2,
    });
    const session = await startLocalSession(db, { nodeId: jog, title: "Jog", mode: "focus" });
    await transitionLocalSession(db, session, { action: "complete", at: new Date(now + 3_600_000).toISOString() });
    const tree = await loadTree(db);
    const home = homePlanSections(await plannedItems(db, tree, null), now);
    expect(home.upcoming.map((item) => item.nodeId)).toContain(running);
    const report = await adherence(db, tree, running, now + 7_200_000);
    expect(report.periods).toHaveLength(1);
    expect(report.periods[0]).toMatchObject({ targetSeconds: 7200, outsideSeconds: 0, pending: 1, over: false });
    expect(report.periods[0]!.insideSeconds).toBeGreaterThan(3500);

    const item = (await plannedItems(db, tree, null))[0]!;
    await reschedule(db, item, new Date(now));
    const moved = (await plannedItems(db, tree, null))[0]!;
    expect(moved).toMatchObject({ period: true, targetSeconds: 7200 });
    expect(Math.round((Date.parse(moved.end!) - Date.parse(moved.at)) / 86_400_000)).toBe(7);
  });

  it("keeps one plan per item: a new one replaces it, and what is past stays to be marked", async () => {
    const { db, jog } = await world();
    const yesterday = new Date(Date.now() - 86_400_000);
    yesterday.setHours(9, 0, 0, 0);
    await planItem(db, { nodeId: jog, title: "Jog", start: yesterday, durationMinutes: 30, repeat: "daily", remindMinutes: null });
    const tomorrow = new Date(Date.now() + 86_400_000);
    await planItem(db, { nodeId: jog, title: "Jog", start: tomorrow, durationMinutes: 45, repeat: "none", remindMinutes: null });
    const tree = await loadTree(db);
    const now = Date.now();
    const all = await plannedItems(db, tree, null);
    expect(all.filter((item) => plannedEnd(item) >= now).map((item) => [item.source, item.at])).toEqual([["schedule", tomorrow.toISOString()]]);
    const late = all.filter((item) => plannedEnd(item) < now);
    expect(late.length).toBeGreaterThan(0);
    expect(await currentPlan(db, jog)).toMatchObject({ repeat: "none", minutes: 45 });

    await settlePlanned(db, late[0]!, "done");
    for (const item of late.slice(1)) await settlePlanned(db, item, "skipped");
    expect((await allSessions(db)).map((session) => [session.nodeId, session.startedAt])).toEqual([[jog, late[0]!.at]]);
    expect((await plannedItems(db, tree, null)).filter((item) => plannedEnd(item) < now && item.status !== "completed")).toEqual([]);

    await removePlan(db, jog);
    expect(await currentPlan(db, jog)).toBeNull();
  });

  it("records nothing for a skipped time and settles a one-off plan either way", async () => {
    const { db, jog, soup } = await world();
    const start = new Date(Date.now() - 7_200_000);
    await planItem(db, { nodeId: jog, title: "Jog", start, durationMinutes: 30, repeat: "none", remindMinutes: null });
    await planItem(db, { nodeId: soup, title: "Soup", start, durationMinutes: 30, repeat: "none", remindMinutes: null });
    const tree = await loadTree(db);
    const items = await plannedItems(db, tree, null);
    await settlePlanned(db, items.find((item) => item.nodeId === jog)!, "skipped");
    expect(await allSessions(db)).toEqual([]);
    await settlePlanned(db, items.find((item) => item.nodeId === soup)!, "done");
    expect((await allSessions(db)).map((session) => session.nodeId)).toEqual([soup]);
    expect(await plannedItems(db, tree, null)).toEqual([]);
  });
});

describe("home suggestions and dormancy", () => {
  it("offers paused or next-step work, ranks areas by time and marks month-old activities dormant", async () => {
    const { db, area, running, jog } = await world();
    const session = await startLocalSession(db, { nodeId: jog, title: "Jog", mode: "focus" });
    await transitionLocalSession(db, session, { action: "complete", at: new Date(Date.now() + 600_000).toISOString() });
    await updateNode(db, jog, { title: "Jog", nextStep: "Buy shoes" });
    const tree = await loadTree(db);
    const recent = await recentWork(db, tree, null);
    expect(recent[0]).toMatchObject({ nodeId: jog, title: "Jog", status: "completed", endedAt: expect.any(String) });
    const later = Date.now() + 2 * 86_400_000;
    expect(await pickUp(db, tree)).toEqual([]);
    expect(await pickUp(db, tree, later)).toEqual([{ nodeId: jog, title: "Jog", reason: "Next: Buy shoes" }]);
    expect((await mostActiveAreas(db, tree, later)).map((item) => item.id)).toEqual([area]);
    expect(isDormant(tree, running, new Map())).toBe(false);
    expect(isDormant(tree, running, new Map(), Date.now() + 40 * 86_400_000)).toBe(true);
  });

  it("ages paused work from the pause time rather than the original session start", async () => {
    const { db, running, jog } = await world();
    const now = Date.now();
    const oldStart = new Date(now - 3 * 86_400_000).toISOString();
    const pausedAt = new Date(now - 10 * 60_000).toISOString();
    const session = await startLocalSession(db, { nodeId: jog, title: "Jog", mode: "focus" });
    await db.runAsync("UPDATE tracking_sessions SET started_at = ?, current_state_since = ? WHERE id = ?", oldStart, oldStart, session);
    await db.runAsync("UPDATE tracking_session_segments SET started_at = ? WHERE session_id = ?", oldStart, session);
    await transitionLocalSession(db, session, { action: "pause", at: pausedAt });

    const tree = await loadTree(db);
    expect((await lastWorkedByNode(db)).get(jog)).toBe(pausedAt);
    expect(await pickUp(db, tree, now)).toEqual([]);
    expect(await pickUp(db, tree, now + 2 * 86_400_000)).toEqual([{ nodeId: jog, title: "Jog", reason: "Paused" }]);
    expect(isDormant(tree, running, await lastWorkedByNode(db), now + 20 * 86_400_000)).toBe(false);
  });

  it("stores usual times on activities only", async () => {
    const { db, running, jog } = await world();
    await setAvailability(db, running, { weekdays: [0], from: "06:00", to: "07:00" });
    await expect(setAvailability(db, jog, { weekdays: [0], from: "06:00", to: "07:00" })).rejects.toThrow();
    await expect(setAvailability(db, running, { weekdays: [], from: "06:00", to: "07:00" })).rejects.toThrow();
  });
});

describe("home", () => {
  it("offers paused work before other unfinished work, never running or finished actions", async () => {
    const { db, area, jog, soup } = await world();
    const jogSession = await startLocalSession(db, { nodeId: jog, title: "Jog", mode: "focus" });
    await transitionLocalSession(db, jogSession, { action: "complete", at: new Date().toISOString() });
    const soupSession = await startLocalSession(db, { nodeId: soup, title: "Soup", mode: "focus" });
    let tree = await loadTree(db);
    expect((await returnCandidates(db, tree)).map((item) => item.nodeId)).toEqual([jog]);
    await transitionLocalSession(db, soupSession, { action: "pause", at: new Date().toISOString() });
    const found = await returnCandidates(db, tree);
    expect(found.map((item) => [item.nodeId, item.pausedSessionId])).toEqual([[soup, soupSession], [jog, null]]);
    expect(found[0]!.nextStep).toBeNull();
    await db.runAsync("UPDATE memory_nodes SET properties_json = '{\"taskStatus\":\"completed\"}' WHERE id = ?", jog);
    tree = await loadTree(db);
    const later = await returnCandidates(db, tree, Date.now() + 40 * 86_400_000);
    expect(later.map((item) => item.type)).toContain("activity");
    expect(later.map((item) => item.nodeId)).not.toContain(jog);
    expect((await areaSummaries(db, tree)).map((item) => item.id)).toContain(area);
  });
});

describe("formatted notes", () => {
  it("keeps plain text for search beside the formatting, and survives a checklist tick", async () => {
    const { db, jog } = await world();
    const rich = `<html>\n<h1>Route</h1>\n<ul data-type="checkbox">\n<li>stretch</li>\n</ul>\n</html>`;
    await createDatedNote(db, jog, "", "2026-12-30", rich);
    const [note] = (await listNoteEntries(db, jog)).filter((item) => item.kind === "note");
    expect([note!.details, note!.rich]).toEqual(["Route\n☐ stretch", rich]);
    await saveNote(db, note!, { text: "", date: note!.date, rich: toggleCheck(rich, 0) });
    const [after] = (await listNoteEntries(db, jog)).filter((item) => item.kind === "note");
    expect(after!.details).toBe("Route\n☑ stretch");
    // An edit made without the editor shows as plain text rather than stale formatting.
    await updateNode(db, note!.id, { title: note!.title, description: "plain now" });
    expect((await listNoteEntries(db, jog)).find((item) => item.id === note!.id)!.rich).toBeNull();
  });
});

describe("arranging domains", () => {
  it("keeps the chosen order, with newer domains after", async () => {
    const { db, area } = await world();
    const work = await createNode(db, { title: "Work", nodeType: "life_area" });
    const titles = async () => childrenOf(await loadTree(db), null, "life_area").map((node) => node.title);
    await setDomainOrder(db, [work, area]);
    await createNode(db, { title: "Music", nodeType: "life_area" });
    expect((await titles()).filter((title) => ["Work", "Health", "Music"].includes(title))).toEqual(["Work", "Health", "Music"]);
  });
});
