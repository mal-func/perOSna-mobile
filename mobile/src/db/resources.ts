/** Resources consumed by activities: tracked time plus amounts the user logs. */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { calculateTrackingMetrics } from "@perosna/domain";

import { appendChange, withLocalTransaction } from "./repository";
import { listTransactions, recordTransaction, reverseTransaction } from "./ledger";
import { allSessions, childrenOf, type Tree } from "./views";

export const TIME = "time";
/** Time since tracking began with nothing running. Only meaningful for everything together. */
export const IDLE = "idle";
export interface ResourceType { id: string; name: string; unit: string; }
export interface ResourceEntry { id: string; node_id: string | null; resource_type_id: string; amount: number; note: string | null; occurred_at: string; }

export const listResourceTypes = (db: SQLiteDatabase): Promise<ResourceType[]> =>
  db.getAllAsync<ResourceType>("SELECT id, name, unit FROM resource_types ORDER BY created_at, name");

export async function addResourceType(db: SQLiteDatabase, name: string, unit: string): Promise<string> {
  const clean = name.trim();
  if (!clean || [TIME, IDLE].includes(clean.toLocaleLowerCase())) throw new Error("Give the resource a name. Time and idle time are already tracked.");
  if (await db.getFirstAsync("SELECT id FROM resource_types WHERE lower(name) = lower(?)", clean)) throw new Error("That resource already exists.");
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("INSERT INTO resource_types (id, name, unit, created_at) VALUES (?, ?, ?, ?)", id, clean, unit.trim(), at);
    await appendChange(db, { id: randomUUID(), entityType: "resource_type", entityId: id, operation: "create", payload: { id, name: clean, unit }, eventType: "resource_type_added", occurredAt: at });
  });
  return id;
}

/** Logs use of a resource. An area or activity context is filed under its untitled action. */
export const logResource = (
  db: SQLiteDatabase, input: { contextId?: string | null; typeId: string; amount: number; note?: string },
): Promise<string> => recordTransaction(db, { ...input, kind: "consumption" });

/** Cancels an entry with a reversal; the history keeps both. */
export const removeResourceEntry = reverseTransaction;

/** Amounts per resource type id; TIME is in seconds, overlaps counted once. */
export type Usage = Record<string, number>;
export interface ResourceReport {
  total: Usage;
  rows: Array<{ id: string; title: string; type: string; usage: Usage }>;
  entries: ResourceEntry[];
  /** Tracked time in scope for the period. Gross counts overlaps twice; unique once. */
  time: { focus: number; background: number; gross: number; unique: number };
  /** Unrecorded stretches, newest first. Empty when scoped. */
  idle: Array<{ start: string; end: string }>;
}

/** Includes archived/deleted descendants when reporting historical consumption. */
function historicalSubtree(tree: Tree, rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of tree.values()) {
    if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  }
  const found = new Set([rootId]);
  const queue = [rootId];
  while (queue.length) {
    for (const child of children.get(queue.pop()!) ?? []) {
      if (!found.has(child)) { found.add(child); queue.push(child); }
    }
  }
  return found;
}

/** Totals for a scope (null = everything) since a moment (null = ever), split by the next level down. */
export async function resourceReport(
  db: SQLiteDatabase, tree: Tree, scopeId: string | null, since: string | null = null, now = new Date().toISOString(),
): Promise<ResourceReport> {
  const sessions = await allSessions(db);
  const entries: ResourceEntry[] = (await listTransactions(db))
    .filter((row) => row.kind === "consumption" && !row.reversed && row.occurred_at >= (since ?? ""))
    .map((row) => ({ id: row.id, node_id: row.node_id, resource_type_id: row.resource_type_id, amount: -row.delta, note: row.note, occurred_at: row.occurred_at }));
  const range = { from: since ?? "1970-01-01T00:00:00.000Z", to: now, trackingStartedAt: null };
  const usage = (ids: ReadonlySet<string> | null): Usage => {
    const segments = sessions.filter((session) => !ids || (session.nodeId && ids.has(session.nodeId))).flatMap((session) => session.segments);
    const result: Usage = {
      [TIME]: calculateTrackingMetrics(segments, range).uniqueElapsedSeconds,
    };
    for (const entry of entries) {
      if (!ids || (entry.node_id && ids.has(entry.node_id))) result[entry.resource_type_id] = (result[entry.resource_type_id] ?? 0) + entry.amount;
    }
    return result;
  };
  // Historical consumption remains reportable after a category is archived or deleted.
  const within = (id: string) => historicalSubtree(tree, id);
  const scope = scopeId ? within(scopeId) : null;
  const childType = !scopeId ? "life_area" : tree.get(scopeId)?.type === "life_area" ? "activity" : "action";
  const children = tree.get(scopeId ?? "")?.type === "action" ? [] : childrenOf(tree, scopeId, childType);
  const removedIds = new Set([...tree.values()]
    .filter((node) => node.status === "deleted" && (!scope || scope.has(node.id)))
    .map((node) => node.id));
  const removedUsage = usage(removedIds);
  const hasRemovedUsage = Object.values(removedUsage).some((amount) => amount > 0);
  const rows = children.map((node) => ({ id: node.id, title: node.title, type: node.type, usage: usage(within(node.id)) }));
  if (hasRemovedUsage) rows.push({ id: "uncategorised-removed", title: "Uncategorised (removed categories)", type: "uncategorised", usage: removedUsage });
  const total = usage(scope);
  let idle: ResourceReport["idle"] = [];
  if (!scope) {
    const state = await db.getFirstAsync<{ tracking_started_at: string | null }>(
      "SELECT tracking_started_at FROM user_tracking_state WHERE user_id = 'local-user'",
    );
    if (state?.tracking_started_at) {
      const metrics = calculateTrackingMetrics(sessions.flatMap((session) => session.segments), { ...range, trackingStartedAt: state.tracking_started_at });
      total[IDLE] = metrics.unassignedSeconds;
      idle = [...metrics.unassignedIntervals].reverse();
    }
  }
  if (!scope) {
    const general: Usage = {};
    for (const entry of entries) if (!entry.node_id) general[entry.resource_type_id] = (general[entry.resource_type_id] ?? 0) + entry.amount;
    if (Object.keys(general).length) rows.push({ id: "uncategorised-general", title: "General (no action)", type: "uncategorised", usage: general });
  }
  const metrics = calculateTrackingMetrics(
    sessions.filter((session) => !scope || (session.nodeId && scope.has(session.nodeId))).flatMap((session) => session.segments), range);
  return {
    total, idle,
    time: { focus: metrics.focusSeconds, background: metrics.backgroundSeconds, gross: metrics.grossTrackedSeconds, unique: metrics.uniqueElapsedSeconds },
    rows,
    entries: entries.filter((entry) => !scope || (entry.node_id && scope.has(entry.node_id))),
  };
}

export function formatAmount(type: ResourceType | undefined, typeId: string, amount: number): string {
  if (typeId === TIME || typeId === IDLE) {
    const minutes = Math.floor(amount / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  }
  const number = Math.abs(amount).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const unit = type?.unit ?? "";
  const sign = amount < 0 ? "−" : "";
  return /^[₹$€£¥]$/.test(unit) ? `${sign}${unit}${number}` : `${sign}${number}${unit ? ` ${unit}` : ""}`;
}
