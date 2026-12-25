/** Resources consumed by activities: tracked time plus amounts the user logs. */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { calculateTrackingMetrics } from "@perosna/domain";

import { appendChange, withLocalTransaction } from "./repository";
import { ensureAction } from "./threeLevels";
import { allSessions, childrenOf, type Tree } from "./views";

export const TIME = "time";
/** Time since tracking began with nothing running. Only meaningful for everything together. */
export const IDLE = "idle";
export interface ResourceType { id: string; name: string; unit: string; }
export interface ResourceEntry { id: string; node_id: string; resource_type_id: string; amount: number; note: string | null; occurred_at: string; }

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
export async function logResource(
  db: SQLiteDatabase, input: { contextId?: string | null; typeId: string; amount: number; note?: string },
): Promise<string> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Enter an amount above zero.");
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const nodeId = await ensureAction(db, input.contextId);
    await db.runAsync(
      "INSERT INTO resource_entries (id, node_id, resource_type_id, amount, note, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, nodeId, input.typeId, input.amount, input.note?.trim() || null, at, at,
    );
    await appendChange(db, { id: randomUUID(), entityType: "resource_entry", entityId: id, operation: "create", payload: { id, nodeId, ...input }, eventType: "resource_logged", occurredAt: at, nodeId });
  });
  return id;
}

export async function removeResourceEntry(db: SQLiteDatabase, id: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const entry = await db.getFirstAsync<{ node_id: string }>("SELECT node_id FROM resource_entries WHERE id = ? AND removed_at IS NULL", id);
    if (!entry) throw new Error("Entry not found.");
    await db.runAsync("UPDATE resource_entries SET removed_at = ? WHERE id = ?", at, id);
    await appendChange(db, { id: randomUUID(), entityType: "resource_entry", entityId: id, operation: "delete", payload: { id }, eventType: "resource_removed", occurredAt: at, nodeId: entry.node_id });
  });
}

/** Amounts per resource type id; TIME is in seconds, overlaps counted once. */
export type Usage = Record<string, number>;
export interface ResourceReport {
  total: Usage;
  rows: Array<{ id: string; title: string; type: string; usage: Usage }>;
  entries: ResourceEntry[];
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
  const entries = await db.getAllAsync<ResourceEntry>(
    "SELECT id, node_id, resource_type_id, amount, note, occurred_at FROM resource_entries WHERE removed_at IS NULL AND occurred_at >= ? ORDER BY occurred_at DESC",
    since ?? "",
  );
  const range = { from: since ?? "1970-01-01T00:00:00.000Z", to: now, trackingStartedAt: null };
  const usage = (ids: ReadonlySet<string> | null): Usage => {
    const segments = sessions.filter((session) => !ids || (session.nodeId && ids.has(session.nodeId))).flatMap((session) => session.segments);
    const result: Usage = {
      [TIME]: calculateTrackingMetrics(segments, range).uniqueElapsedSeconds,
    };
    for (const entry of entries) {
      if (!ids || ids.has(entry.node_id)) result[entry.resource_type_id] = (result[entry.resource_type_id] ?? 0) + entry.amount;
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
  return {
    total, idle,
    rows,
    entries: entries.filter((entry) => !scope || scope.has(entry.node_id)),
  };
}

export function formatAmount(type: ResourceType | undefined, typeId: string, amount: number): string {
  if (typeId === TIME || typeId === IDLE) {
    const minutes = Math.floor(amount / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  }
  const number = amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const unit = type?.unit ?? "";
  return /^[₹$€£¥]$/.test(unit) ? `${unit}${number}` : `${number}${unit ? ` ${unit}` : ""}`;
}
