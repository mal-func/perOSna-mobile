/**
 * Recurring money and period budgets on top of the ledger. A rule says what is
 * expected and an allocation earmarks an amount; neither moves a balance until a
 * ledger row is posted. Posted rows have IDs derived from what they settle, so
 * confirming twice, restarting or restoring can never post twice.
 */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { occurrenceDates, type RecurrenceRule } from "@perosna/domain";

import { dayFromKey, dayKey } from "../timeline/month";
import { listTransactions, recordTransaction, type Transaction } from "./ledger";
import { appendChange, withLocalTransaction } from "./repository";

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";
export interface MoneyRule {
  id: string; resource_type_id: string; direction: "in" | "out"; amount: number; label: string;
  frequency: Frequency; interval: number; start_date: string; end_date: string | null;
  status: "active" | "paused" | "ended"; paused_on: string | null; created_at: string;
}
export interface RuleInput {
  typeId: string; direction: "in" | "out"; amount: number; label: string;
  frequency: Frequency; interval: number; startDate: string; endDate?: string | null;
}
export interface Expected { rule: MoneyRule; date: string; id: string; }
export interface Budget { id: string; resource_type_id: string; start_date: string; end_date: string; amount: number; status: "active" | "removed"; }
export interface Allocation { id: string; budget_id: string; node_id: string; amount: number; status: "active" | "removed"; }

/** Reads "30,000", "1,00,000" and "30000.50"; a lone comma before one or two digits is a decimal point. */
export function parseAmount(text: string): number {
  const value = text.replace(/\s/g, "");
  if (/^\d{1,3}(,\d{2})*,\d{3}(\.\d*)?$|^\d{1,3}(,\d{3})+(\.\d*)?$/.test(value)) return Number(value.replace(/,/g, ""));
  return /^(\d+([.,]\d{0,2})?|\d*\.\d+)$/.test(value) ? Number(value.replace(",", ".")) : Number.NaN;
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && dayKey(dayFromKey(value)) === value;
export const addDays = (key: string, days: number) => { const date = dayFromKey(key); date.setDate(date.getDate() + days); return dayKey(date); };
export const occurrenceId = (ruleId: string, date: string) => `recur-${ruleId}-${date}`;
export const allocationSpendId = (allocationId: string) => `alloc-${allocationId}`;

/** The rule's dates from one day to another, both included. Uses the same engine as repeating actions. */
export function ruleDates(rule: Pick<MoneyRule, "frequency" | "interval" | "start_date" | "end_date">, from: string, to: string): string[] {
  const yearly = rule.frequency === "yearly";
  const shape: RecurrenceRule = {
    id: "money", ownerId: "local-user", nodeId: "money", frequency: yearly ? "monthly" : rule.frequency as "daily" | "weekly" | "monthly",
    interval: yearly ? rule.interval * 12 : rule.interval, byWeekday: null, localTime: null, timezone: "UTC",
    startDate: rule.start_date, endDate: rule.end_date, maxOccurrences: null, durationSeconds: null, reminderOffsetSeconds: null, status: "active",
  };
  return occurrenceDates(shape, from, to);
}

/** Longest gap between two dates of a rule, to know how far ahead to look. */
const stride = (rule: MoneyRule) => rule.interval * { daily: 1, weekly: 7, monthly: 31, yearly: 366 }[rule.frequency];

function validate(input: RuleInput): void {
  if (!(Number.isFinite(input.amount) && input.amount > 0)) throw new Error("Enter an amount above zero.");
  if (!input.label.trim()) throw new Error("Say what it is for, such as Salary or Rent.");
  const most = input.frequency === "yearly" ? 30 : 365;
  if (!Number.isInteger(input.interval) || input.interval < 1 || input.interval > most) throw new Error(`Repeat every 1 to ${most}.`);
  if (!isDate(input.startDate)) throw new Error("Choose a start date.");
  if (input.endDate && (!isDate(input.endDate) || input.endDate < input.startDate)) throw new Error("The end date cannot be before the start date.");
}

export const listRules = (db: SQLiteDatabase, typeId: string): Promise<MoneyRule[]> =>
  db.getAllAsync<MoneyRule>("SELECT * FROM money_rules WHERE resource_type_id = ? ORDER BY created_at, id", typeId);

async function ruleById(db: SQLiteDatabase, id: string): Promise<MoneyRule> {
  const rule = await db.getFirstAsync<MoneyRule>("SELECT * FROM money_rules WHERE id = ?", id);
  if (!rule) throw new Error("That repeating entry no longer exists.");
  return rule;
}

type Table = "money_rules" | "money_skips" | "resource_budgets" | "budget_allocations";
const ENTITY: Record<Table, string> = { money_rules: "money_rule", money_skips: "money_skip", resource_budgets: "resource_budget", budget_allocations: "budget_allocation" };

/** History for one row, as it now stands. Call inside the transaction that wrote it. */
async function log(db: SQLiteDatabase, table: Table, id: string, operation: "create" | "update", eventType: string, at: string): Promise<void> {
  const row = await db.getFirstAsync<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ?`, id);
  await appendChange(db, { id: randomUUID(), entityType: ENTITY[table], entityId: id, operation, payload: row, eventType, occurredAt: at, nodeId: typeof row?.node_id === "string" ? row.node_id : null });
}

async function insertRule(db: SQLiteDatabase, input: RuleInput, at: string): Promise<string> {
  validate(input);
  if (!await db.getFirstAsync("SELECT id FROM resource_types WHERE id = ?", input.typeId)) throw new Error("Choose a resource.");
  const id = randomUUID();
  await db.runAsync(
    `INSERT INTO money_rules (id, resource_type_id, direction, amount, label, frequency, interval, start_date, end_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    id, input.typeId, input.direction, input.amount, input.label.trim(), input.frequency, input.interval, input.startDate, input.endDate ?? null, at, at,
  );
  await log(db, "money_rules", id, "create", "money_rule_added", at);
  return id;
}

export async function addRule(db: SQLiteDatabase, input: RuleInput): Promise<string> {
  const at = new Date().toISOString();
  let id = "";
  await withLocalTransaction(db, async () => { id = await insertRule(db, input, at); });
  return id;
}

/** Occurrences already confirmed or skipped. A reversed confirmation stays settled. */
async function settledDates(db: SQLiteDatabase, ruleId: string): Promise<Set<string>> {
  const prefix = occurrenceId(ruleId, "");
  const posted = await db.getAllAsync<{ id: string }>("SELECT id FROM resource_transactions WHERE substr(id, 1, ?) = ?", prefix.length, prefix);
  const skipped = await db.getAllAsync<{ occurrence_date: string }>("SELECT occurrence_date FROM money_skips WHERE rule_id = ?", ruleId);
  return new Set([...posted.map((row) => row.id.slice(prefix.length)), ...skipped.map((row) => row.occurrence_date)]);
}

/** Dates that have arrived and wait for an answer, and the next one of each running rule. */
export async function expectations(db: SQLiteDatabase, typeId: string, today = dayKey(Date.now())): Promise<{ due: Expected[]; upcoming: Expected[] }> {
  const due: Expected[] = [];
  const upcoming: Expected[] = [];
  for (const rule of await listRules(db, typeId)) {
    const settled = await settledDates(db, rule.id);
    const entry = (date: string): Expected => ({ rule, date, id: occurrenceId(rule.id, date) });
    const lastDue = rule.paused_on && rule.paused_on <= today ? addDays(rule.paused_on, -1) : today;
    due.push(...ruleDates(rule, rule.start_date, lastDue).filter((date) => !settled.has(date)).map(entry));
    if (rule.status !== "active") continue;
    const from = addDays(today, 1) > rule.start_date ? addDays(today, 1) : rule.start_date;
    const next = ruleDates(rule, from, addDays(from, stride(rule) * 3)).find((date) => !settled.has(date));
    if (next) upcoming.push(entry(next));
  }
  const byDate = (a: Expected, b: Expected) => a.date.localeCompare(b.date);
  return { due: due.sort(byDate), upcoming: upcoming.sort(byDate) };
}

async function assertOccurrence(db: SQLiteDatabase, ruleId: string, date: string): Promise<MoneyRule> {
  const rule = await ruleById(db, ruleId);
  if (!ruleDates(rule, date, date).length) throw new Error("That date is not part of this repeating entry.");
  return rule;
}

/** The money did move: posts exactly one ledger row for this date, however often it is asked. */
export async function confirmOccurrence(db: SQLiteDatabase, ruleId: string, date: string, amount?: number, now = new Date()): Promise<void> {
  const rule = await assertOccurrence(db, ruleId, date);
  const value = amount ?? rule.amount;
  if (!(Number.isFinite(value) && value > 0)) throw new Error("Enter an amount above zero.");
  const at = now.toISOString();
  await withLocalTransaction(db, async () => {
    const id = occurrenceId(ruleId, date);
    if (await db.getFirstAsync("SELECT id FROM resource_transactions WHERE id = ?", id)) return;
    if (await db.getFirstAsync("SELECT id FROM money_skips WHERE rule_id = ? AND occurrence_date = ?", ruleId, date)) throw new Error("This one was skipped.");
    // Confirmed late, it counts on the day it was due; confirmed early, today.
    const planned = dayFromKey(date);
    const occurredAt = planned < now ? planned.toISOString() : at;
    const kind = rule.direction === "in" ? "addition" : "consumption";
    const delta = rule.direction === "in" ? value : -value;
    await db.runAsync(
      "INSERT INTO resource_transactions (id, resource_type_id, kind, delta, node_id, note, occurred_at, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)",
      id, rule.resource_type_id, kind, delta, rule.label, occurredAt, at,
    );
    await appendChange(db, { id: randomUUID(), entityType: "resource_transaction", entityId: id, operation: "create", payload: { id, typeId: rule.resource_type_id, kind, delta, ruleId, date }, eventType: "resource_logged", occurredAt: at });
  });
}

async function insertSkip(db: SQLiteDatabase, ruleId: string, date: string, at: string): Promise<void> {
  const id = `skip-${ruleId}-${date}`;
  if (await db.getFirstAsync("SELECT id FROM money_skips WHERE id = ?", id)) return;
  await db.runAsync("INSERT INTO money_skips (id, rule_id, occurrence_date, created_at) VALUES (?, ?, ?, ?)", id, ruleId, date, at);
  await log(db, "money_skips", id, "create", "money_occurrence_skipped", at);
}

export async function skipOccurrence(db: SQLiteDatabase, ruleId: string, date: string): Promise<void> {
  await assertOccurrence(db, ruleId, date);
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (await db.getFirstAsync("SELECT id FROM resource_transactions WHERE id = ?", occurrenceId(ruleId, date))) throw new Error("This one is already confirmed.");
    await insertSkip(db, ruleId, date, at);
  });
}

async function patchRule(db: SQLiteDatabase, id: string, patch: Partial<Pick<MoneyRule, "status" | "paused_on" | "end_date">>, eventType: string, at: string): Promise<void> {
  const next = { ...await ruleById(db, id), ...patch };
  await db.runAsync("UPDATE money_rules SET status = ?, paused_on = ?, end_date = ?, updated_at = ? WHERE id = ?", next.status, next.paused_on, next.end_date, at, id);
  await log(db, "money_rules", id, "update", eventType, at);
}

/** Pausing expects nothing. Resuming skips the dates that fell inside the pause. */
export async function setRulePaused(db: SQLiteDatabase, id: string, paused: boolean, today = dayKey(Date.now())): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const rule = await ruleById(db, id);
    if (rule.status === "ended") throw new Error("This repeating entry has ended.");
    if (paused) {
      if (rule.status === "active") await patchRule(db, id, { status: "paused", paused_on: today }, "money_rule_paused", at);
      return;
    }
    if (rule.status !== "paused") return;
    const settled = await settledDates(db, id);
    for (const date of ruleDates(rule, rule.paused_on ?? today, addDays(today, -1))) if (!settled.has(date)) await insertSkip(db, id, date, at);
    await patchRule(db, id, { status: "active", paused_on: null }, "money_rule_resumed", at);
  });
}

/** Ends a rule today. Dates already due still wait for an answer. */
async function closeRule(db: SQLiteDatabase, id: string, lastDay: string, at: string): Promise<void> {
  const rule = await ruleById(db, id);
  // A paused rule owes nothing from the day it was paused.
  const limit = rule.paused_on && addDays(rule.paused_on, -1) < lastDay ? addDays(rule.paused_on, -1) : lastDay;
  const end = rule.end_date && rule.end_date < limit ? rule.end_date : limit;
  await patchRule(db, id, { status: "ended", paused_on: null, end_date: end }, "money_rule_ended", at);
}

export async function endRule(db: SQLiteDatabase, id: string, today = dayKey(Date.now())): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, () => closeRule(db, id, today, at));
}

/**
 * Changes what is expected from `startDate` on, by ending the old rule the day
 * before and starting a new one. Posted entries and earlier dues keep the old terms.
 */
export async function editRule(db: SQLiteDatabase, id: string, input: RuleInput): Promise<string> {
  validate(input);
  const at = new Date().toISOString();
  let next = "";
  await withLocalTransaction(db, async () => {
    const settled = [...await settledDates(db, id)].sort();
    const latest = settled[settled.length - 1];
    if (latest && input.startDate <= latest) throw new Error(`Choose a next date after ${latest}, which is already answered.`);
    const old = await ruleById(db, id);
    await closeRule(db, id, addDays(input.startDate, -1), at);
    next = await insertRule(db, input, at);
    // Changing a paused entry does not start it again.
    if (old.status === "paused") await patchRule(db, next, { status: "paused", paused_on: old.paused_on }, "money_rule_paused", at);
  });
  return next;
}

export const listBudgets = (db: SQLiteDatabase, typeId: string): Promise<Budget[]> =>
  db.getAllAsync<Budget>("SELECT * FROM resource_budgets WHERE resource_type_id = ? AND status = 'active' ORDER BY start_date DESC, end_date DESC", typeId);

/** Sets the budget of one period; the same dates again change its amount. */
export async function setBudget(db: SQLiteDatabase, input: { typeId: string; startDate: string; endDate: string; amount: number }): Promise<string> {
  if (!isDate(input.startDate) || !isDate(input.endDate) || input.endDate < input.startDate) throw new Error("The last day cannot be before the first.");
  if (!(Number.isFinite(input.amount) && input.amount >= 0)) throw new Error("Enter a budget of zero or more.");
  const at = new Date().toISOString();
  let id = "";
  await withLocalTransaction(db, async () => {
    const found = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM resource_budgets WHERE resource_type_id = ? AND start_date = ? AND end_date = ? AND status = 'active'",
      input.typeId, input.startDate, input.endDate);
    id = found?.id ?? randomUUID();
    if (found) await db.runAsync("UPDATE resource_budgets SET amount = ?, updated_at = ? WHERE id = ?", input.amount, at, id);
    else await db.runAsync("INSERT INTO resource_budgets (id, resource_type_id, start_date, end_date, amount, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)",
      id, input.typeId, input.startDate, input.endDate, input.amount, at, at);
    await log(db, "resource_budgets", id, found ? "update" : "create", "budget_set", at);
  });
  return id;
}

export async function removeBudget(db: SQLiteDatabase, id: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE resource_budgets SET status = 'removed', updated_at = ? WHERE id = ?", at, id);
    await log(db, "resource_budgets", id, "update", "budget_removed", at);
  });
}

export const listAllocations = (db: SQLiteDatabase, budgetId: string): Promise<Allocation[]> =>
  db.getAllAsync<Allocation>("SELECT * FROM budget_allocations WHERE budget_id = ? AND status = 'active' ORDER BY created_at, id", budgetId);

export async function allocate(db: SQLiteDatabase, budgetId: string, nodeId: string, amount: number): Promise<void> {
  if (!(Number.isFinite(amount) && amount > 0)) throw new Error("Enter an amount above zero.");
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (!await db.getFirstAsync("SELECT id FROM resource_budgets WHERE id = ? AND status = 'active'", budgetId)) throw new Error("That budget no longer exists.");
    if (!await db.getFirstAsync("SELECT id FROM memory_nodes WHERE id = ? AND status = 'active' AND node_type IN ('action', 'task')", nodeId)) throw new Error("Choose an action.");
    const found = await db.getFirstAsync<{ id: string }>("SELECT id FROM budget_allocations WHERE budget_id = ? AND node_id = ? AND status = 'active'", budgetId, nodeId);
    const id = found?.id ?? randomUUID();
    if (found) await db.runAsync("UPDATE budget_allocations SET amount = ?, updated_at = ? WHERE id = ?", amount, at, id);
    else await db.runAsync("INSERT INTO budget_allocations (id, budget_id, node_id, amount, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)", id, budgetId, nodeId, amount, at, at);
    await log(db, "budget_allocations", id, found ? "update" : "create", "budget_allocated", at);
  });
}

export async function removeAllocation(db: SQLiteDatabase, id: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE budget_allocations SET status = 'removed', updated_at = ? WHERE id = ?", at, id);
    await log(db, "budget_allocations", id, "update", "budget_allocation_removed", at);
  });
}

/** The spending recorded from an earmark that still stands; a reversed one can be entered again. */
const recordedSpend = (rows: readonly Pick<Transaction, "id" | "kind" | "reversed">[], allocationId: string) => {
  const id = allocationSpendId(allocationId);
  return rows.some((row) => (row.id === id || row.id.startsWith(`${id}~`)) && row.kind === "consumption" && !row.reversed);
};

/** The day an earmark's spending is dated: today, or the last day of a period already over. */
export function spendDay(budget: Pick<Budget, "start_date" | "end_date">, today = dayKey(Date.now())): string {
  if (today < budget.start_date) throw new Error("This period has not started. Record the spending once it happens.");
  return today > budget.end_date ? budget.end_date : today;
}

/** Records that an earmarked amount was actually spent, once. */
export async function spendAllocation(db: SQLiteDatabase, allocationId: string, amount: number, now = new Date()): Promise<void> {
  const row = await db.getFirstAsync<{ node_id: string; resource_type_id: string; start_date: string; end_date: string }>(
    `SELECT a.node_id, b.resource_type_id, b.start_date, b.end_date FROM budget_allocations a JOIN resource_budgets b ON b.id = a.budget_id
      WHERE a.id = ? AND a.status = 'active' AND b.status = 'active'`, allocationId);
  if (!row) throw new Error("That allocation no longer exists.");
  const earlier = (await listTransactions(db, row.resource_type_id)).filter((item) => item.id === allocationSpendId(allocationId) || item.id.startsWith(`${allocationSpendId(allocationId)}~`));
  if (recordedSpend(earlier, allocationId)) throw new Error("This allocation was already recorded as spent.");
  const id = earlier.length ? `${allocationSpendId(allocationId)}~${earlier.length}` : allocationSpendId(allocationId);
  const today = dayKey(now);
  const day = spendDay(row, today);
  await recordTransaction(db, { id, typeId: row.resource_type_id, kind: "consumption", amount, contextId: row.node_id, occurredAt: day === today ? now.toISOString() : dayFromKey(day).toISOString() });
}

/** Actual spending: consumption that was not reversed, on a day inside the period. */
export const spentIn = (rows: readonly Transaction[], start: string, end: string): Transaction[] =>
  rows.filter((row) => row.kind === "consumption" && !row.reversed && dayKey(Date.parse(row.occurred_at)) >= start && dayKey(Date.parse(row.occurred_at)) <= end);

export interface AllocationLine extends Allocation { spent: number; unspent: number; recorded: boolean; }
export interface BudgetSummary {
  budget: number; consumed: number; received: number;
  /** Budget less actual spending; negative when overspent. */
  remaining: number;
  overspend: number;
  allocated: number;
  /** Earmarked and not yet spent, so nothing is counted twice. */
  committed: number;
  remainingAfterAllocations: number;
  lines: AllocationLine[];
}

export function summariseBudget(budget: Pick<Budget, "amount" | "start_date" | "end_date">, rows: readonly Transaction[], allocations: readonly Allocation[]): BudgetSummary {
  const spent = spentIn(rows, budget.start_date, budget.end_date);
  const total = (list: readonly Transaction[]) => round(list.reduce((sum, row) => sum + Math.abs(row.delta), 0));
  const consumed = total(spent);
  const received = total(rows.filter((row) => row.kind === "addition" && !row.reversed && dayKey(Date.parse(row.occurred_at)) >= budget.start_date && dayKey(Date.parse(row.occurred_at)) <= budget.end_date));
  const lines = allocations.map((allocation) => {
    const used = total(spent.filter((row) => row.node_id === allocation.node_id));
    return { ...allocation, spent: used, unspent: round(Math.max(0, allocation.amount - used)), recorded: recordedSpend(rows, allocation.id) };
  });
  const allocated = round(lines.reduce((sum, line) => sum + line.amount, 0));
  const committed = round(lines.reduce((sum, line) => sum + line.unspent, 0));
  const remaining = round(budget.amount - consumed);
  return { budget: budget.amount, consumed, received, remaining, overspend: Math.max(0, -remaining), allocated, committed, remainingAfterAllocations: round(remaining - committed), lines };
}

/** The active budget that today falls in; the shortest when several do. */
export function currentBudget(budgets: readonly Budget[], today = dayKey(Date.now())): Budget | null {
  const length = (item: Budget) => dayFromKey(item.end_date).getTime() - dayFromKey(item.start_date).getTime();
  return budgets.filter((item) => item.start_date <= today && today <= item.end_date).sort((a, b) => length(a) - length(b))[0] ?? null;
}

/** What was used on each of the last days, oldest first, today last. Reversed entries do not count. */
export function usedByDay(rows: readonly Transaction[], days = 7, today = dayKey(Date.now())): Array<{ day: string; used: number }> {
  const result = Array.from({ length: days }, (_, index) => ({ day: addDays(today, index - days + 1), used: 0 }));
  const at = new Map(result.map((item) => [item.day, item]));
  for (const row of rows) {
    if (row.kind !== "consumption" || row.reversed) continue;
    const item = at.get(dayKey(Date.parse(row.occurred_at)));
    if (item) item.used = round(item.used - row.delta);
  }
  return result;
}
