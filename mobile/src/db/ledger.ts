/**
 * Finite resources as an append-only ledger. A balance is the sum of its rows;
 * mistakes are corrected with reversal rows, never by editing.
 */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange, withLocalTransaction } from "./repository";
import { ensureAction } from "./threeLevels";

export type TransactionKind = "opening" | "addition" | "consumption" | "adjustment" | "reversal";
export interface Transaction {
  id: string; resource_type_id: string; kind: TransactionKind; delta: number;
  node_id: string | null; note: string | null; occurred_at: string; reverses_id: string | null;
  /** 1 once a later reversal row cancels this one. */
  reversed: number;
}

export const listTransactions = (db: SQLiteDatabase, typeId?: string | null): Promise<Transaction[]> =>
  db.getAllAsync<Transaction>(
    `SELECT t.id, t.resource_type_id, t.kind, t.delta, t.node_id, t.note, t.occurred_at, t.reverses_id,
       EXISTS (SELECT 1 FROM resource_transactions r WHERE r.reverses_id = t.id) AS reversed
       FROM resource_transactions t WHERE (? IS NULL OR t.resource_type_id = ?) ORDER BY t.occurred_at DESC, t.created_at DESC`,
    typeId ?? null, typeId ?? null,
  );

export interface Balance { opening: number; added: number; consumed: number; adjusted: number; balance: number; }

/** Balance over all time; the flows count from `since`. Reversed pairs cancel out of both. */
export function summarise(transactions: readonly Transaction[], since: string | null = null): Balance {
  const result = { opening: 0, added: 0, consumed: 0, adjusted: 0, balance: 0 };
  for (const row of transactions) {
    result.balance += row.delta;
    if (row.kind === "reversal" || row.reversed) continue;
    if (row.kind === "opening") result.opening += row.delta;
    else if (since && row.occurred_at < since) continue;
    else if (row.kind === "addition") result.added += row.delta;
    else if (row.kind === "consumption") result.consumed -= row.delta;
    else result.adjusted += row.delta;
  }
  for (const key of Object.keys(result) as Array<keyof Balance>) result[key] = Math.round(result[key] * 1e6) / 1e6;
  return result;
}

export interface TransactionInput {
  typeId: string;
  kind: "opening" | "addition" | "consumption" | "adjustment";
  /** Positive, except an opening balance or adjustment may be negative. */
  amount: number;
  /** An action, or an area/activity filed under its untitled action. */
  contextId?: string | null;
  /** True for income or spending that belongs to no action. */
  general?: boolean;
  note?: string | null;
  occurredAt?: string;
  /** A stable ID for an entry that may only ever be posted once. */
  id?: string;
}

interface NewRow { id: string; typeId: string; kind: TransactionInput["kind"]; delta: number; nodeId: string | null; note: string | null; occurredAt: string; at: string; }

/** Writes one row and its history. Call inside a transaction. */
async function insertRow(db: SQLiteDatabase, row: NewRow): Promise<void> {
  const { id, typeId, kind, delta, nodeId, at } = row;
  await db.runAsync(
    "INSERT INTO resource_transactions (id, resource_type_id, kind, delta, node_id, note, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id, typeId, kind, delta, nodeId, row.note, row.occurredAt, at,
  );
  await appendChange(db, { id: randomUUID(), entityType: "resource_transaction", entityId: id, operation: "create", payload: { id, typeId, kind, delta, nodeId }, eventType: "resource_logged", occurredAt: at, nodeId });
}

async function assertNewOpening(db: SQLiteDatabase, typeId: string): Promise<void> {
  if (await db.getFirstAsync("SELECT id FROM resource_transactions WHERE id = ?", `opening-${typeId}`)) {
    throw new Error("The opening balance is already set. Record an adjustment instead.");
  }
}

export async function recordTransaction(db: SQLiteDatabase, input: TransactionInput): Promise<string> {
  const signed = input.kind === "opening" || input.kind === "adjustment";
  if (!Number.isFinite(input.amount) || input.amount === 0 || (!signed && input.amount < 0)) throw new Error("Enter an amount above zero.");
  const delta = input.kind === "consumption" ? -input.amount : input.amount;
  const id = input.kind === "opening" ? `opening-${input.typeId}` : input.id ?? randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (!await db.getFirstAsync("SELECT id FROM resource_types WHERE id = ?", input.typeId)) throw new Error("Choose a resource.");
    if (input.kind === "opening") await assertNewOpening(db, input.typeId);
    const nodeId = input.kind === "opening" || (input.general && !input.contextId) ? null
      : input.kind !== "consumption" && !input.contextId ? null : await ensureAction(db, input.contextId);
    await insertRow(db, { id, typeId: input.typeId, kind: input.kind, delta, nodeId, note: input.note?.trim() || null, occurredAt: input.occurredAt ?? at, at });
  });
  return id;
}

/** Entries already in the ledger that an opening balance has to be reconciled with. */
export interface Earlier { count: number; net: number; first: string | null; }
export function earlierEntries(transactions: readonly Transaction[]): Earlier {
  const live = transactions.filter((row) => row.kind !== "reversal" && !row.reversed && row.kind !== "opening");
  return {
    count: live.length,
    net: Math.round(live.reduce((sum, row) => sum + row.delta, 0) * 1e6) / 1e6,
    first: live.reduce<string | null>((first, row) => first && first < row.occurred_at ? first : row.occurred_at, null),
  };
}

/**
 * Sets the opening balance when entries may already exist. "start": the amount
 * is what there was before them, so they still count on top. "now": the amount
 * is what there is today, so a correction cancels their total. Nothing already
 * recorded is changed.
 */
export async function recordOpening(db: SQLiteDatabase, input: { typeId: string; amount: number; basis: "start" | "now"; note?: string | null }): Promise<void> {
  // The ledger holds only rows that move something.
  if (!Number.isFinite(input.amount) || input.amount === 0) throw new Error("Enter an amount other than zero.");
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (!await db.getFirstAsync("SELECT id FROM resource_types WHERE id = ?", input.typeId)) throw new Error("Choose a resource.");
    await assertNewOpening(db, input.typeId);
    const earlier = earlierEntries(await listTransactions(db, input.typeId));
    const occurredAt = input.basis === "start" && earlier.first ? new Date(Date.parse(earlier.first) - 1).toISOString() : at;
    await insertRow(db, { id: `opening-${input.typeId}`, typeId: input.typeId, kind: "opening", delta: input.amount, nodeId: null, note: input.note?.trim() || null, occurredAt, at });
    if (input.basis === "now" && earlier.net !== 0) {
      await insertRow(db, { id: randomUUID(), typeId: input.typeId, kind: "adjustment", delta: -earlier.net, nodeId: null,
        note: "Earlier entries are already counted in the opening balance", occurredAt: at, at });
    }
  });
}

export async function reverseTransaction(db: SQLiteDatabase, id: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const row = await db.getFirstAsync<{ resource_type_id: string; kind: string; delta: number; node_id: string | null; occurred_at: string }>(
      "SELECT resource_type_id, kind, delta, node_id, occurred_at FROM resource_transactions WHERE id = ?", id,
    );
    if (!row || row.kind === "reversal") throw new Error("Entry not found.");
    if (await db.getFirstAsync("SELECT id FROM resource_transactions WHERE reverses_id = ?", id)) throw new Error("This entry was already removed.");
    const reversal = `reversal-${id}`;
    await db.runAsync(
      "INSERT INTO resource_transactions (id, resource_type_id, kind, delta, node_id, note, occurred_at, created_at, reverses_id) VALUES (?, ?, 'reversal', ?, ?, NULL, ?, ?, ?)",
      reversal, row.resource_type_id, -row.delta, row.node_id, row.occurred_at, at, id,
    );
    await appendChange(db, { id: randomUUID(), entityType: "resource_transaction", entityId: reversal, operation: "create", payload: { id: reversal, reverses: id }, eventType: "resource_removed", occurredAt: at, nodeId: row.node_id });
  });
}

/**
 * Copies resource entries from before the ledger (or from an old backup) into
 * it under the same IDs. The old rows are kept, marked as moved.
 */
export async function moveEntriesToLedger(db: SQLiteDatabase): Promise<void> {
  await db.runAsync(
    `INSERT INTO resource_transactions (id, resource_type_id, kind, delta, node_id, note, occurred_at, created_at)
      SELECT id, resource_type_id, 'consumption', -amount, node_id, note, occurred_at, created_at FROM resource_entries
       WHERE removed_at IS NULL ON CONFLICT DO NOTHING`,
  );
  await db.runAsync("UPDATE resource_entries SET removed_at = ? WHERE removed_at IS NULL", new Date().toISOString());
}
