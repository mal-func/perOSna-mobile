import { currentBudget, usedByDay } from "./money";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({
  randomUUID: () => globalThis.crypto.randomUUID(),
  getRandomBytes: (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
}));

import { exportLocalBackup, importLocalBackup } from "./backup";
import { listTransactions, recordTransaction, reverseTransaction, summarise } from "./ledger";
import {
  addRule, allocate, confirmOccurrence, editRule, endRule, expectations, listAllocations, listBudgets, listRules,
  parseAmount, removeAllocation, ruleDates, setBudget, setRulePaused, skipOccurrence, spendAllocation, summariseBudget,
} from "./money";
import { testDatabase } from "./testDatabase";
import { insertNode } from "./threeLevels";

const MONEY = "resource-money";
const rent = { typeId: MONEY, direction: "out" as const, amount: 500, label: "Rent", frequency: "monthly" as const, interval: 1, startDate: "2026-01-31" };

async function world() {
  const db = (await testDatabase(11)).asExpoDatabase();
  const area = await insertNode(db, { nodeType: "life_area", title: "Home" });
  const activity = await insertNode(db, { nodeType: "activity", title: "Trip", parentId: area });
  const flights = await insertNode(db, { nodeType: "action", title: "Flights", parentId: activity });
  const hotel = await insertNode(db, { nodeType: "action", title: "Hotel", parentId: activity });
  return { db, flights, hotel };
}
const balance = async (db: Awaited<ReturnType<typeof world>>["db"]) => summarise(await listTransactions(db, MONEY)).balance;

describe("recurring money", () => {
  it("works out daily, weekly, monthly, yearly and every-N dates", () => {
    const dates = (frequency: "daily" | "weekly" | "monthly" | "yearly", interval: number, start: string, to: string) =>
      ruleDates({ frequency, interval, start_date: start, end_date: null }, start, to);
    expect(dates("daily", 3, "2026-01-01", "2026-01-08")).toEqual(["2026-01-01", "2026-01-04", "2026-01-07"]);
    expect(dates("weekly", 2, "2026-01-01", "2026-01-31")).toEqual(["2026-01-01", "2026-01-15", "2026-01-29"]);
    expect(dates("monthly", 1, "2026-01-31", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(dates("yearly", 1, "2024-02-29", "2026-12-31")).toEqual(["2024-02-29", "2025-02-28", "2026-02-28"]);
  });

  it("moves no money until confirmed, and posts each date once", async () => {
    const { db } = await world();
    const id = await addRule(db, rent);
    const { due, upcoming } = await expectations(db, MONEY, "2026-03-05");
    expect(due.map((item) => item.date)).toEqual(["2026-01-31", "2026-02-28"]);
    expect(upcoming.map((item) => item.date)).toEqual(["2026-03-31"]);
    expect(await balance(db)).toBe(0);

    await confirmOccurrence(db, id, "2026-01-31");
    await confirmOccurrence(db, id, "2026-01-31");
    await skipOccurrence(db, id, "2026-02-28");
    await expect(confirmOccurrence(db, id, "2026-02-28")).rejects.toThrow(/skipped/);
    await expect(confirmOccurrence(db, id, "2026-03-01")).rejects.toThrow(/not part/);
    expect(await listTransactions(db, MONEY)).toHaveLength(1);
    expect(await balance(db)).toBe(-500);
    expect((await expectations(db, MONEY, "2026-03-05")).due).toEqual([]);

    // A reversed confirmation stays answered, so it can never post a second time.
    await reverseTransaction(db, `recur-${id}-2026-01-31`);
    expect((await expectations(db, MONEY, "2026-03-05")).due).toEqual([]);
  });

  it("pauses without owing the paused dates, and ends without losing earlier dues", async () => {
    const { db } = await world();
    const id = await addRule(db, { ...rent, startDate: "2026-01-10" });
    await setRulePaused(db, id, true, "2026-02-01");
    expect((await expectations(db, MONEY, "2026-05-01")).due.map((item) => item.date)).toEqual(["2026-01-10"]);
    await setRulePaused(db, id, false, "2026-04-15");
    expect((await expectations(db, MONEY, "2026-05-12")).due.map((item) => item.date)).toEqual(["2026-01-10", "2026-05-10"]);
    await endRule(db, id, "2026-05-12");
    const later = await expectations(db, MONEY, "2026-09-01");
    expect(later.due.map((item) => item.date)).toEqual(["2026-01-10", "2026-05-10"]);
    expect(later.upcoming).toEqual([]);
  });

  it("edits from a date on, leaving posted entries as they were", async () => {
    const { db } = await world();
    const id = await addRule(db, { ...rent, startDate: "2026-01-10" });
    await confirmOccurrence(db, id, "2026-01-10");
    const before = await listTransactions(db, MONEY);
    await expect(editRule(db, id, { ...rent, amount: 600, startDate: "2026-01-10" })).rejects.toThrow(/already answered/);
    const next = await editRule(db, id, { ...rent, amount: 600, startDate: "2026-03-10" });
    expect(await listTransactions(db, MONEY)).toEqual(before);
    const { due } = await expectations(db, MONEY, "2026-03-20");
    expect(due.map((item) => [item.rule.id, item.date, item.rule.amount])).toEqual([[id, "2026-02-10", 500], [next, "2026-03-10", 600]]);
  });
});

describe("period budgets", () => {
  const at = (day: string) => new Date(`${day}T12:00:00`).toISOString();

  it("shows the full overspend and never counts an allocation as spent", async () => {
    const { db, flights, hotel } = await world();
    const budgetId = await setBudget(db, { typeId: MONEY, startDate: "2026-12-01", endDate: "2026-12-31", amount: 30000 });
    await allocate(db, budgetId, flights, 20000);
    await allocate(db, budgetId, hotel, 8000);
    const budget = (await listBudgets(db, MONEY))[0]!;
    const summary = async () => summariseBudget(budget, await listTransactions(db, MONEY), await listAllocations(db, budgetId));
    expect(await summary()).toMatchObject({ consumed: 0, remaining: 30000, allocated: 28000, committed: 28000, remainingAfterAllocations: 2000 });
    expect(await balance(db)).toBe(0);

    await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 45000, contextId: flights, occurredAt: at("2026-12-10") });
    expect(await summary()).toMatchObject({ consumed: 45000, remaining: -15000, overspend: 15000, committed: 8000, remainingAfterAllocations: -23000 });
  });

  it("attributes each entry to the period of its own day, and drops reversed ones", async () => {
    const { db, flights } = await world();
    const budgetId = await setBudget(db, { typeId: MONEY, startDate: "2026-12-01", endDate: "2026-12-31", amount: 0 });
    const budget = (await listBudgets(db, MONEY))[0]!;
    await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 10, contextId: flights, occurredAt: at("2026-11-30") });
    await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 20, contextId: flights, occurredAt: at("2026-12-31") });
    const wrong = await recordTransaction(db, { typeId: MONEY, kind: "consumption", amount: 40, contextId: flights, occurredAt: at("2026-12-02") });
    await reverseTransaction(db, wrong);
    await recordTransaction(db, { typeId: MONEY, kind: "adjustment", amount: -5, occurredAt: at("2026-12-03") });
    expect(summariseBudget(budget, await listTransactions(db, MONEY), await listAllocations(db, budgetId))).toMatchObject({ consumed: 20, overspend: 20 });
  });

  it("records an allocation as spent exactly once, inside its own period", async () => {
    const { db, flights } = await world();
    const budgetId = await setBudget(db, { typeId: MONEY, startDate: "2026-11-01", endDate: "2026-11-30", amount: 100 });
    await allocate(db, budgetId, flights, 60);
    await allocate(db, budgetId, flights, 70);
    const allocation = (await listAllocations(db, budgetId))[0]!;
    expect(allocation.amount).toBe(70);
    await spendAllocation(db, allocation.id, 75, new Date("2026-12-15T12:00:00"));
    await expect(spendAllocation(db, allocation.id, 75)).rejects.toThrow(/already recorded/);
    const budget = (await listBudgets(db, MONEY))[0]!;
    const summary = summariseBudget(budget, await listTransactions(db, MONEY), [allocation]);
    expect(summary).toMatchObject({ consumed: 75, committed: 0 });
    expect(summary.lines[0]!.recorded).toBe(true);
  });

  it("restores without duplicating anything, and carries removals across", async () => {
    const { db, flights } = await world();
    const rule = await addRule(db, rent);
    await confirmOccurrence(db, rule, "2026-01-31");
    const budgetId = await setBudget(db, { typeId: MONEY, startDate: "2026-12-01", endDate: "2026-12-31", amount: 100 });
    await allocate(db, budgetId, flights, 60);
    const fresh = (await testDatabase(11)).asExpoDatabase();
    const backup = await exportLocalBackup(db);
    await importLocalBackup(fresh, backup);
    await importLocalBackup(fresh, backup);
    expect(await listTransactions(fresh, MONEY)).toHaveLength(1);
    expect(await listRules(fresh, MONEY)).toHaveLength(1);
    expect(await listAllocations(fresh, budgetId)).toHaveLength(1);
    await confirmOccurrence(fresh, rule, "2026-01-31");
    expect(await listTransactions(fresh, MONEY)).toHaveLength(1);

    await removeAllocation(db, (await listAllocations(db, budgetId))[0]!.id);
    await endRule(db, rule);
    await importLocalBackup(fresh, await exportLocalBackup(db));
    expect(await listAllocations(fresh, budgetId)).toEqual([]);
    expect((await listRules(fresh, MONEY))[0]!.status).toBe("ended");
  });
});

describe("review fixes", () => {
  it("reads grouped amounts as written", () => {
    expect(["30,000", "1,00,000", "1,234,567.5", "30000", "12,5", "12.50"].map(parseAmount)).toEqual([30000, 100000, 1234567.5, 30000, 12.5, 12.5]);
    expect(["", "1,2,3", "12abc"].map(parseAmount)).toEqual([NaN, NaN, NaN]);
  });

  it("keeps earlier dues while paused, and stays paused when changed", async () => {
    const { db } = await world();
    const id = await addRule(db, { ...rent, startDate: "2026-01-10" });
    await setRulePaused(db, id, true, "2026-02-01");
    expect((await expectations(db, MONEY, "2026-05-01")).due.map((item) => item.date)).toEqual(["2026-01-10"]);
    const next = await editRule(db, id, { ...rent, startDate: "2026-06-10" });
    expect((await listRules(db, MONEY)).find((rule) => rule.id === next)!.status).toBe("paused");
  });

  it("lets a reversed earmark spend be entered again, but never ahead of its period", async () => {
    const { db, flights } = await world();
    const budgetId = await setBudget(db, { typeId: MONEY, startDate: "2026-12-01", endDate: "2026-12-31", amount: 100 });
    await allocate(db, budgetId, flights, 60);
    const allocation = (await listAllocations(db, budgetId))[0]!;
    await expect(spendAllocation(db, allocation.id, 60, new Date("2026-11-15T12:00:00"))).rejects.toThrow(/not started/);
    const now = new Date("2026-12-05T12:00:00");
    await spendAllocation(db, allocation.id, 600, now);
    await reverseTransaction(db, `alloc-${allocation.id}`);
    await spendAllocation(db, allocation.id, 60, now);
    await expect(spendAllocation(db, allocation.id, 60, now)).rejects.toThrow(/already recorded/);
    expect(await balance(db)).toBe(-60);
  });

  it("merges the same budget and earmark made on two phones", async () => {
    const one = await world();
    const backup = await exportLocalBackup(one.db);
    const other = (await testDatabase(11)).asExpoDatabase();
    await importLocalBackup(other, backup);
    const period = { typeId: MONEY, startDate: "2026-12-01", endDate: "2026-12-31", amount: 100 };
    await allocate(one.db, await setBudget(one.db, period), one.flights, 60);
    const kept = await setBudget(other, period);
    await allocate(other, kept, one.flights, 70);
    await importLocalBackup(other, await exportLocalBackup(one.db));
    expect(await listBudgets(other, MONEY)).toHaveLength(1);
    expect((await listAllocations(other, kept)).map((item) => item.amount)).toEqual([70]);
  });
});

describe("resource card figures", () => {
  it("picks the budget today falls in and adds up the last seven days", () => {
    const budget = (id: string, start_date: string, end_date: string) => ({ id, resource_type_id: "resource-money", start_date, end_date, amount: 100, status: "active" as const });
    const month = budget("month", "2026-03-01", "2026-03-31");
    const week = budget("week", "2026-03-09", "2026-03-15");
    expect(currentBudget([month, week], "2026-03-10")?.id).toBe("week");
    expect(currentBudget([month, week], "2026-03-20")?.id).toBe("month");
    expect(currentBudget([month, week], "2026-04-01")).toBeNull();
    const row = (delta: number, day: string, reversed = 0) => ({ id: day + delta, resource_type_id: "resource-money", kind: "consumption" as const, delta, node_id: null, note: null, occurred_at: `${day}T12:00:00`, reverses_id: null, reversed });
    const days = usedByDay([row(-40, "2026-03-10"), row(-5, "2026-03-10"), row(-9, "2026-03-09", 1), row(-7, "2026-03-01")], 7, "2026-03-10");
    expect(days.map((item) => item.used)).toEqual([0, 0, 0, 0, 0, 0, 45]);
    expect(days[0]!.day).toBe("2026-03-04");
  });
});
