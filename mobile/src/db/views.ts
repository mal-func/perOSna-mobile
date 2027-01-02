/** Read models for Home, item pages, the calendar and history. */
import { presentColour } from "../colours";
import type { SQLiteDatabase } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { listLocalOccurrences, listLocalSchedules, listSessionsInRange } from "./repository";
import { typeName } from "../labels";

export interface TreeNode {
  id: string; type: string; title: string; status: string; parentId: string | null;
  createdAt: string; updatedAt: string; done: boolean;
  /** Domains and activities: the chosen colour. */
  accent?: string;
  /** Domains: the place the user dragged it to. */
  order?: number;
}
export type Tree = Map<string, TreeNode>;

export async function loadTree(db: SQLiteDatabase): Promise<Tree> {
  const rows = await db.getAllAsync<{ id: string; node_type: string; title: string; status: string; parent_id: string | null; created_at: string; updated_at: string; properties_json: string }>(
    `SELECT n.id, n.node_type, n.title, n.status, n.created_at, n.updated_at, n.properties_json,
            (SELECT e.parent_id FROM memory_hierarchy_edges e WHERE e.child_id = n.id LIMIT 1) AS parent_id
       FROM memory_nodes n ORDER BY n.created_at, n.id`,
  );
  return new Map(rows.map((row) => [row.id, {
    id: row.id, type: row.node_type, title: row.title, status: row.status, parentId: row.parent_id,
    createdAt: row.created_at, updatedAt: row.updated_at, done: /"taskStatus":"completed"/.test(row.properties_json),
    accent: presentColour(/"accent":"(#[0-9A-Fa-f]{6})"/.exec(row.properties_json)?.[1]),
    order: Number(/"order":(\d+)/.exec(row.properties_json)?.[1] ?? NaN),
  }]));
}

export function pathOf(tree: Tree, id: string): TreeNode[] {
  const path: TreeNode[] = [];
  const seen = new Set<string>([id]);
  for (let next = tree.get(id)?.parentId; next && !seen.has(next); next = tree.get(next)?.parentId) {
    seen.add(next);
    const node = tree.get(next);
    if (node) path.unshift(node);
  }
  return path;
}
export const pathLabel = (tree: Tree, id: string): string => pathOf(tree, id).map((node) => node.title).join(" › ");

/** How to name the node behind a record, saying so when it has since been deleted. */
export function describeNode(tree: Tree, nodeId: string | null, fallback = ""): { title: string; removed: boolean; path: string } {
  const node = nodeId ? tree.get(nodeId) : undefined;
  const chain = node ? [...pathOf(tree, node.id), node] : [];
  const removed = chain.find((item) => item.status === "deleted");
  if (removed) return { title: "Uncategorised", removed: true, path: `Removed ${typeName(removed.type)}${removed.title === "Deleted item" ? "" : `: ${removed.title}`}` };
  return { title: node?.title ?? fallback, removed: !node, path: chain.slice(0, -1).map((item) => item.title).join(" › ") };
}

interface Index { children: Map<string, TreeNode[]>; byType: Map<string, TreeNode[]>; }
/** Worked out once for each loaded tree, which is not changed afterwards. */
const indexes = new WeakMap<Tree, Index>();
function indexOf(tree: Tree): Index {
  let index = indexes.get(tree);
  if (index) return index;
  index = { children: new Map(), byType: new Map() };
  const add = (map: Map<string, TreeNode[]>, key: string, node: TreeNode) => {
    const list = map.get(key);
    if (list) list.push(node);
    else map.set(key, [node]);
  };
  for (const node of tree.values()) {
    if (node.status !== "active") continue;
    add(index.byType, node.type, node);
    if (node.parentId) add(index.children, node.parentId, node);
  }
  // Arranged ones first, in their places; the rest keep the order they were made in.
  const place = (node: TreeNode) => Number.isFinite(node.order) ? node.order! : Number.MAX_SAFE_INTEGER;
  for (const map of [index.children, index.byType]) for (const list of map.values()) list.sort((a, b) => place(a) - place(b));
  indexes.set(tree, index);
  return index;
}

/** The item and everything active under it. */
export function subtree(tree: Tree, rootId: string): Set<string> {
  const { children } = indexOf(tree);
  const found = new Set([rootId]);
  const queue = [rootId];
  while (queue.length) {
    for (const { id: child } of children.get(queue.pop()!) ?? []) {
      if (!found.has(child)) { found.add(child); queue.push(child); }
    }
  }
  return found;
}

export const childrenOf = (tree: Tree, id: string | null, type: string): TreeNode[] => id === null
  ? [...indexOf(tree).byType.get(type) ?? []]
  : (indexOf(tree).children.get(id) ?? []).filter((node) => node.type === type);

const sessionCache = new WeakMap<SQLiteDatabase, { version: string; at: number; sessions: Promise<TrackingSession[]> }>();

/** Every session. One screen asks several times over, so the answer is kept until
 * something in the database changes. */
export async function allSessions(db: SQLiteDatabase): Promise<TrackingSession[]> {
  const mark = await db.getFirstAsync<{ changes: number }>("SELECT total_changes() AS changes");
  const other = await db.getFirstAsync<{ data_version: number }>("PRAGMA data_version");
  const version = `${mark?.changes}:${other?.data_version}`;
  let held = sessionCache.get(db);
  if (!held || held.version !== version || Date.now() - held.at > 30_000) {
    held = { version, at: Date.now(), sessions: listSessionsInRange(db, "1970-01-01T00:00:00.000Z", "9999-01-01T00:00:00.000Z") };
    sessionCache.set(db, held);
    held.sessions.catch(() => sessionCache.delete(db));
  }
  return [...await held.sessions];
}

export interface RecentItem {
  sessionId: string; nodeId: string; title: string; path: string; status: string;
  startedAt: string; endedAt: string | null; checkpoint: string | null;
}

/** The latest session of each item worked on, newest first. */
export async function recentWork(db: SQLiteDatabase, tree: Tree, scope: ReadonlySet<string> | null, limit = 8): Promise<RecentItem[]> {
  const latest = new Map<string, TrackingSession>();
  for (const session of await allSessions(db)) {
    if (!session.nodeId || !tree.has(session.nodeId) || tree.get(session.nodeId)!.status !== "active" || (scope && !scope.has(session.nodeId))) continue;
    const current = latest.get(session.nodeId);
    if (!current || session.startedAt > current.startedAt) latest.set(session.nodeId, session);
  }
  const checkpoints = await db.getAllAsync<{ node_id: string; title: string; completed_at: string | null }>(
    "SELECT node_id, title, completed_at FROM node_checkpoints WHERE removed_at IS NULL ORDER BY completed_at IS NULL, completed_at DESC, created_at DESC",
  );
  return [...latest.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit).map((session) => {
    const checkpoint = checkpoints.find((item) => item.node_id === session.nodeId);
    return {
      sessionId: session.id, nodeId: session.nodeId!, title: tree.get(session.nodeId!)!.title, path: pathLabel(tree, session.nodeId!),
      status: session.status, startedAt: session.startedAt, endedAt: session.endedAt,
      checkpoint: checkpoint ? `${checkpoint.completed_at ? "✓ " : ""}${checkpoint.title}` : null,
    };
  });
}

export interface PlannedItem {
  key: string; source: "schedule" | "occurrence"; id: string; nodeId: string; title: string;
  /** Sort and display instant. Date-only items use local midnight. */
  at: string; end: string | null; allDay: boolean; deadline: boolean; repeats: boolean; status: string;
  /** A span of several days, or one with a target amount of time. */
  period: boolean; targetSeconds: number | null;
}

const localMidnight = (date: string) => {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day).toISOString();
};

const dayAfter = (date: string) => {
  const next = new Date(localMidnight(date));
  next.setDate(next.getDate() + 1);
  return next.toISOString();
};

export async function plannedItems(db: SQLiteDatabase, tree: Tree, scope: ReadonlySet<string> | null): Promise<PlannedItem[]> {
  const items: PlannedItem[] = [];
  const wanted = (nodeId: string | null): nodeId is string =>
    Boolean(nodeId && tree.get(nodeId) && tree.get(nodeId)!.status === "active" && (!scope || scope.has(nodeId)));
  for (const item of await listLocalSchedules(db)) {
    if (item.status !== "active" || !wanted(item.nodeId)) continue;
    const at = item.plannedStartAt ?? item.deadlineAt ?? (item.plannedStartDate ? localMidnight(item.plannedStartDate) : null);
    if (!at) continue;
    items.push({
      key: `s:${item.id}`, source: "schedule", id: item.id, nodeId: item.nodeId, title: tree.get(item.nodeId)!.title, at,
      end: item.plannedEndAt ?? (item.plannedEndDate && item.plannedEndDate !== item.plannedStartDate ? dayAfter(item.plannedEndDate) : null),
      allDay: !item.plannedStartAt && !item.deadlineAt, deadline: item.scheduleKind === "deadline", repeats: false,
      period: item.targetDurationSeconds !== null || Boolean(item.plannedEndDate && item.plannedEndDate !== item.plannedStartDate),
      targetSeconds: item.targetDurationSeconds,
      status: tree.get(item.nodeId)!.done ? "completed" : "pending",
    });
  }
  for (const item of await listLocalOccurrences(db)) {
    if (["skipped", "dismissed", "rescheduled"].includes(item.status) || !wanted(item.nodeId)) continue;
    const at = item.scheduledStartAt ?? item.deadlineAt ?? (item.scheduledDate ? localMidnight(item.scheduledDate) : null);
    if (!at) continue;
    items.push({
      key: `o:${item.id}`, source: "occurrence", id: item.id, nodeId: item.nodeId, title: tree.get(item.nodeId)!.title, at,
      end: item.scheduledEndAt, allDay: !item.scheduledStartAt && !item.deadlineAt, deadline: false, repeats: true, status: item.status,
      period: false, targetSeconds: null,
    });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

/** When a planned item stops being "upcoming". */
export const plannedEnd = (item: PlannedItem): number =>
  item.end ? Date.parse(item.end) : Date.parse(item.at) + (item.allDay ? 86_400_000 : 0);

export const DORMANT_DAYS = 30;

/** Untouched for a month: nothing created, changed or worked on. Derived, never stored. */
export function isDormant(tree: Tree, id: string, lastWorked: ReadonlyMap<string, string>, now = Date.now()): boolean {
  let latest = "";
  for (const item of subtree(tree, id)) {
    for (const value of [tree.get(item)!.createdAt, tree.get(item)!.updatedAt, lastWorked.get(item) ?? ""]) if (value > latest) latest = value;
  }
  return Boolean(latest) && now - Date.parse(latest) > DORMANT_DAYS * 86_400_000;
}

/** Last moment of actual work, including the end of a paused session's final segment. */
export function sessionLastWorkedAt(session: TrackingSession): string {
  const lastSegment = session.segments.reduce((latest, segment) => {
    const value = segment.endedAt ?? segment.startedAt;
    return value > latest ? value : latest;
  }, session.startedAt);
  return session.endedAt ?? lastSegment;
}

export async function lastWorkedByNode(db: SQLiteDatabase): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const session of await allSessions(db)) {
    const value = sessionLastWorkedAt(session);
    if (session.nodeId && value > (found.get(session.nodeId) ?? "")) found.set(session.nodeId, value);
  }
  return found;
}

export interface TimelineCard { key: string; nodeId: string; title: string; kind: "done" | "planned" | "unplanned"; when: string | null; detail: string; }

/** Past work, then what is scheduled, then unscheduled actions in order of creation. */
export async function itemTimeline(db: SQLiteDatabase, tree: Tree, rootId: string | null): Promise<TimelineCard[]> {
  const scope = rootId ? subtree(tree, rootId) : new Set(tree.keys());
  const past: TimelineCard[] = (await allSessions(db))
    .filter((session) => session.nodeId && scope.has(session.nodeId) && tree.has(session.nodeId))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt)).slice(-30)
    .map((session) => ({
      key: `t:${session.id}`, nodeId: session.nodeId!, title: tree.get(session.nodeId!)!.title, kind: "done" as const,
      when: session.startedAt, detail: session.status === "completed" ? "Worked on" : session.status,
    }));
  const planned = (await plannedItems(db, tree, scope)).filter((item) => item.status !== "completed");
  const future: TimelineCard[] = planned.slice(0, 30).map((item) => ({
    key: item.key, nodeId: item.nodeId, title: item.title, kind: "planned", when: item.at,
    detail: plannedEnd(item) < Date.now() ? "Overdue" : item.deadline ? "Deadline" : "Scheduled",
  }));
  const scheduled = new Set(planned.map((item) => item.nodeId));
  const unplanned: TimelineCard[] = [...scope].map((id) => tree.get(id)!)
    .filter((node) => node.type === "action" && node.status === "active" && !node.done && !scheduled.has(node.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((node) => ({ key: `u:${node.id}`, nodeId: node.id, title: node.title, kind: "unplanned", when: null, detail: "Not scheduled" }));
  return [...past, ...future, ...unplanned];
}

export interface HistoryEntry { id: string; nodeId: string | null; title: string; eventType: string; occurredAt: string; }

export async function history(db: SQLiteDatabase, tree: Tree, scope: ReadonlySet<string> | null, limit = 100): Promise<HistoryEntry[]> {
  const rows = await db.getAllAsync<{ id: string; node_id: string | null; event_type: string; occurred_at: string }>(
    "SELECT id, node_id, event_type, occurred_at FROM domain_events ORDER BY occurred_at DESC, rowid DESC LIMIT ?",
    scope ? 5000 : limit,
  );
  return rows.filter((row) => !scope || (row.node_id !== null && scope.has(row.node_id))).slice(0, limit).map((row) => ({
    id: row.id, nodeId: row.node_id, title: row.node_id ? tree.get(row.node_id)?.title ?? "" : "",
    eventType: row.event_type.replace(/_/g, " "), occurredAt: row.occurred_at,
  }));
}

export interface Related { id: string; title: string; reason: string; relationshipId?: string; }

/** The other items that share a parent: related because they are contained in it. */
export const containedWith = (tree: Tree, id: string): TreeNode[] => {
  const node = tree.get(id);
  return node?.parentId ? childrenOf(tree, node.parentId, node.type).filter((other) => other.id !== id) : [];
};

/** Links the user logged between this item and others. */
export async function loggedRelations(db: SQLiteDatabase, tree: Tree, id: string): Promise<Related[]> {
  const rows = await db.getAllAsync<{ id: string; source_id: string; target_id: string; relationship_type: string }>(
    "SELECT id, source_id, target_id, relationship_type FROM memory_relationships WHERE relationship_type NOT IN ('contains', 'part of') AND (source_id = ? OR target_id = ?) ORDER BY rowid",
    id, id,
  );
  return rows.flatMap((row) => {
    const other = tree.get(row.source_id === id ? row.target_id : row.source_id);
    return other && other.status === "active"
      ? [{ id: other.id, title: other.title, reason: row.relationship_type, relationshipId: row.id }] : [];
  });
}

/**
 * Actions or activities related because their actions share a person or a
 * resource. Time and money are excluded because they would relate nearly everything.
 */
export async function sharedRelations(db: SQLiteDatabase, tree: Tree, id: string): Promise<Related[]> {
  const node = tree.get(id);
  if (!node || (node.type !== "action" && node.type !== "activity")) return [];
  const rows = await db.getAllAsync<{ node_id: string; thing: string; name: string }>(
    `SELECT a.node_id, p.id AS thing, p.name FROM action_people a JOIN people p ON p.id = a.person_id WHERE a.removed_at IS NULL
     UNION
     SELECT l.node_id, i.id, i.name FROM item_action_links l JOIN items i ON i.id = l.item_id WHERE l.removed_at IS NULL
     UNION
     SELECT e.node_id, t.id, t.name FROM resource_transactions e JOIN resource_types t ON t.id = e.resource_type_id
      WHERE e.kind = 'consumption' AND e.node_id IS NOT NULL AND t.id <> 'resource-money'
        AND NOT EXISTS (SELECT 1 FROM resource_transactions r WHERE r.reverses_id = e.id)`,
  );
  const groupOf = (nodeId: string) => (node.type === "action" ? nodeId : tree.get(nodeId)?.parentId ?? "");
  const mine = new Set(rows.filter((row) => groupOf(row.node_id) === id).map((row) => row.thing));
  const shared = new Map<string, Set<string>>();
  for (const row of rows) {
    const other = groupOf(row.node_id);
    if (other === id || !mine.has(row.thing) || !tree.get(other) || tree.get(other)!.status !== "active") continue;
    shared.set(other, (shared.get(other) ?? new Set()).add(row.name));
  }
  return [...shared].map(([other, names]) => ({ id: other, title: tree.get(other)!.title, reason: `shares ${[...names].slice(0, 3).join(", ")}` }));
}
