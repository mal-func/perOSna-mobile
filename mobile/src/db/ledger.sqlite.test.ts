import { describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({
  randomUUID: () => globalThis.crypto.randomUUID(),
  getRandomBytes: (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
}));

import { exportLocalBackup, importLocalBackup } from "./backup";
import { createItem, itemDetail, linkItem, listActionItems, listItems, logItemUse, unlinkItem } from "./items";
import { earlierEntries, listTransactions, moveEntriesToLedger, recordOpening, recordTransaction, reverseTransaction, summarise } from "./ledger";
import { aggregate, dailySeries, defineMetric, listObservations, recordObservation, removeObservation } from "./metrics";
import { addResourceType, resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { insertNode } from "./threeLevels";
import { loadTree, sharedRelations } from "./views";

async function world() {
  const db = (await testDatabase(11)).asExpoDatabase();
  const area = await insertNode(db, { nodeType: "life_area", title: "Music" });
  const activity = await insertNode(db, { nodeType: "activity", title: "Guitar", parentId: area });
  const practice = await insertNode(db, { nodeType: "action", title: "Practice", parentId: activity });
  const other = await insertNode(db, { nodeType: "activity", title: "Band", parentId: area });
  const rehearse = await insertNode(db, { nodeType: "action", title: "Rehearse", parentId: other });
  return { db, area, activity, practice, rehearse };
}
const MONEY = "resource-money";

describe("resource ledger", () => {
  it("sets an opening balance before or after entries without rewriting them", async () => {
    for (const [basis, expected, rowCount] of [["start", 800, 3], ["now", 1000, 4]] as const) {
      const { db, practice } = await world();
      await recordTransaction(db, { typeId: MONEY, kind: "addition", amount: 100, general: true });
      await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 300, contextId: practice });
      const before = await listTransactions(db, MONEY);
      expect(earlierEntries(before)).toMatchObject({ count: 2, net: -200 });
      await recordOpening(db, { typeId: MONEY, amount: 1000, basis });
      const after = await listTransactions(db, MONEY);
      expect(summarise(after)).toMatchObject({ opening: 1000, balance: expected });
      expect(after).toHaveLength(rowCount);
      expect(after.filter((row) => before.some((old) => old.id === row.id))).toEqual(before);
      await expect(recordOpening(db, { typeId: MONEY, amount: 1, basis })).rejects.toThrow(/already set/);
    }
  });

  it("opens an untouched resource with a single row and refuses zero", async () => {
    const { db } = await world();
    await expect(recordOpening(db, { typeId: MONEY, amount: 0, basis: "now" })).rejects.toThrow(/other than zero/);
    await recordOpening(db, { typeId: MONEY, amount: 50, basis: "now" });
    expect(await listTransactions(db, MONEY)).toHaveLength(1);
  });

  it("derives the balance from opening, additions, consumption, adjustments and reversals", async () => {
    const { db, practice, area } = await world();
    await recordTransaction(db, { typeId: MONEY, kind: "opening", amount: 1000 });
    await recordTransaction(db, { typeId: MONEY, kind: "addition", amount: 500, general: true });
    const spend = await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 200, contextId: practice });
    await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 50, general: true });
    await recordTransaction(db, { typeId: MONEY, kind: "adjustment", amount: -25 });
    let rows = await listTransactions(db, MONEY);
    expect(summarise(rows)).toEqual({ opening: 1000, added: 500, consumed: 250, adjusted: -25, balance: 1225 });
    await reverseTransaction(db, spend);
    rows = await listTransactions(db, MONEY);
    expect(summarise(rows)).toMatchObject({ consumed: 50, balance: 1425 });
    expect(rows).toHaveLength(6);
    await expect(reverseTransaction(db, spend)).rejects.toThrow(/already/);
    await expect(recordTransaction(db, { typeId: MONEY, kind: "opening", amount: 1 })).rejects.toThrow(/already set/);
    await expect(recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: -5 })).rejects.toThrow(/above zero/);
    await expect(recordTransaction(db, { typeId: "nope", kind: "addition", amount: 1 })).rejects.toThrow(/Choose/);
    await expect(db.runAsync("UPDATE resource_transactions SET delta = 1")).rejects.toThrow(/append-only/);
    const report = await resourceReport(db, await loadTree(db), null);
    expect(report.total[MONEY]).toBe(50);
    expect(report.rows.find((row) => row.title.startsWith("General"))?.usage[MONEY]).toBe(50);
    expect((await resourceReport(db, await loadTree(db), area)).total[MONEY]).toBeUndefined();
  });

  it("moves older entries into the ledger once", async () => {
    const { db, practice } = await world();
    await db.runAsync("INSERT INTO resource_entries (id, node_id, resource_type_id, amount, occurred_at, created_at) VALUES ('old', ?, ?, 40, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')", practice, MONEY);
    await moveEntriesToLedger(db);
    await moveEntriesToLedger(db);
    expect(await listTransactions(db)).toMatchObject([{ id: "old", delta: -40, node_id: practice }]);
  });
});

describe("items", () => {
  it("keeps one identity and its origin while other actions reuse it", async () => {
    const { db, activity, practice, rehearse } = await world();
    const guitar = await createItem(db, practice, { name: "Acoustic guitar", category: "Instrument" });
    await expect(createItem(db, rehearse, { name: "acoustic GUITAR" })).rejects.toThrow(/already exists/);
    await expect(createItem(db, activity, { name: "Tuner" })).rejects.toThrow(/actions/);
    await expect(logItemUse(db, { itemId: guitar, nodeId: rehearse })).rejects.toThrow(/first/);
    await linkItem(db, guitar, rehearse);
    await linkItem(db, guitar, rehearse);
    await logItemUse(db, { itemId: guitar, nodeId: rehearse, note: "New strings", durationSeconds: 600 });
    expect((await listItems(db, "instru")).map((item) => [item.id, item.actions])).toEqual([[guitar, 2]]);
    expect((await listItems(db, "%"))).toEqual([]);
    expect(await sharedRelations(db, await loadTree(db), practice)).toMatchObject([{ id: rehearse }]);
    await unlinkItem(db, guitar, practice);
    const detail = await itemDetail(db, guitar);
    expect(detail?.item.origin_node_id).toBe(practice);
    expect(detail?.actionIds).toEqual([rehearse]);
    expect(detail?.uses).toHaveLength(1);
    expect(await listActionItems(db, practice)).toEqual([]);
  });
});

describe("metrics", () => {
  it("aggregates each metric its own way, with or without an action", async () => {
    const { db, practice, activity } = await world();
    const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
    const steps = await defineMetric(db, { name: "Steps", unit: "steps", aggregation: "sum" });
    await recordObservation(db, { metricId: steps, value: 100, occurredAt: at(1, 9) });
    await recordObservation(db, { metricId: steps, value: 300, contextId: activity, occurredAt: at(1, 18) });
    const last = await recordObservation(db, { metricId: steps, value: 200, contextId: practice, occurredAt: at(3, 9) });
    const all = await listObservations(db, steps);
    expect(aggregate("sum", all)).toBe(600);
    expect(aggregate("latest", all)).toBe(200);
    expect(aggregate("average", all)).toBe(200);
    expect(aggregate("daily_average", all)).toBe(300);
    expect(dailySeries("sum", all, 3, new Date(2026, 0, 3, 20)).map((point) => point.value)).toEqual([400, null, 200]);
    expect(all.filter((item) => item.node_id === null)).toHaveLength(1);
    await removeObservation(db, last);
    expect(await listObservations(db, steps)).toHaveLength(2);
    await expect(defineMetric(db, { name: "steps", unit: "", aggregation: "sum" })).rejects.toThrow(/exists/);
    await expect(recordObservation(db, { metricId: steps, value: -1 })).rejects.toThrow(/zero or more/);
  });
});

describe("backup of the new records", () => {
  it("restores ledger, items and metrics onto a fresh install, and twice without duplicates", async () => {
    const { db, practice } = await world();
    const fuel = await addResourceType(db, "Fuel", "l");
    await recordTransaction(db, { typeId: fuel, kind: "opening", amount: 30 });
    await reverseTransaction(db, await recordTransaction(db, { typeId: fuel, kind: "consumption", amount: 5, contextId: practice }));
    const item = await createItem(db, practice, { name: "Capo" });
    await logItemUse(db, { itemId: item, nodeId: practice });
    const weight = await defineMetric(db, { name: "Weight", unit: "kg", aggregation: "latest" });
    await recordObservation(db, { metricId: weight, value: 70 });
    const backup = await exportLocalBackup(db);

    const target = (await testDatabase(11)).asExpoDatabase();
    await addResourceType(target, "Fuel", "l");
    await defineMetric(target, { name: "Weight", unit: "kg", aggregation: "latest" });
    await importLocalBackup(target, backup);
    await importLocalBackup(target, backup);
    const types = await target.getAllAsync<{ id: string }>("SELECT id FROM resource_types WHERE name = 'Fuel'");
    expect(types).toHaveLength(1);
    expect(summarise(await listTransactions(target, types[0]!.id))).toMatchObject({ opening: 30, consumed: 0, balance: 30 });
    expect((await itemDetail(target, item))?.uses).toHaveLength(1);
    expect(await listObservations(target)).toHaveLength(1);
  });
});
