/** Planned against actual, and what Home suggests picking up. */
import type { SQLiteDatabase } from "expo-sqlite";
import { calculateTrackingMetrics, type TrackingSession } from "@perosna/domain";

import { orderBy, secondsSince, type JumpSort } from "./jump";
import { allSessions, childrenOf, isDormant, lastWorkedByNode, pathLabel, plannedEnd, plannedItems, sessionLastWorkedAt, subtree, type PlannedItem, type Tree } from "./views";

const DAY = 86_400_000;

/** Keep active multi-day periods visible alongside upcoming and overdue work. */
export function homePlanSections(planned: PlannedItem[], now = Date.now()): {
  overdue: PlannedItem[];
  upcoming: PlannedItem[];
} {
  const pending = planned.filter((item) => item.status !== "completed");
  return {
    // Every one waits to be marked Done or Skipped, newest first.
    overdue: pending.filter((item) => plannedEnd(item) < now).reverse(),
    upcoming: pending.filter((item) => plannedEnd(item) >= now).slice(0, 4),
  };
}

function seconds(sessions: TrackingSession[], from: number, to: number): number {
  if (to <= from) return 0;
  return calculateTrackingMetrics(sessions.flatMap((session) => session.segments), {
    from: new Date(from).toISOString(), to: new Date(to).toISOString(), trackingStartedAt: null,
  }).uniqueElapsedSeconds;
}

export interface PeriodReport {
  key: string; nodeId: string; title: string; start: string; end: number;
  targetSeconds: number | null; insideSeconds: number; outsideSeconds: number;
  firstWorked: string | null; pending: number; over: boolean;
}
export interface Adherence {
  /** Scheduled times that have passed, and how many had work on the planned day. */
  due: number; kept: number; plannedSeconds: number; trackedSeconds: number;
  periods: PeriodReport[];
  /** Over timed blocks that were started that day: minutes after the planned start (negative is early). */
  startedCount: number; averageStartMinutes: number | null;
}

export interface PlanActual {
  startedAt: string; startMinutes: number;
  /** Null while that session is still open. */
  endedAt: string | null; endMinutes: number | null;
}

/** Planned against actual for one timed block: the session that day which began closest to the planned start. */
export function planActual(item: PlannedItem, sessions: readonly TrackingSession[]): PlanActual | null {
  if (item.allDay || item.deadline || item.period || !item.end) return null;
  const planned = Date.parse(item.at);
  const day = new Date(planned).toDateString();
  const distance = (session: TrackingSession) => Math.abs(Date.parse(session.startedAt) - planned);
  const nearest = sessions.filter((session) => new Date(session.startedAt).toDateString() === day)
    .sort((a, b) => distance(a) - distance(b))[0];
  if (!nearest) return null;
  const minutes = (actual: string, expected: string) => Math.round((Date.parse(actual) - Date.parse(expected)) / 60_000);
  return {
    startedAt: nearest.startedAt, startMinutes: minutes(nearest.startedAt, item.at),
    endedAt: nearest.endedAt, endMinutes: nearest.endedAt ? minutes(nearest.endedAt, item.end) : null,
  };
}

export const offBy = (minutes: number): string =>
  minutes === 0 ? "on time" : `${Math.abs(minutes)}m ${minutes > 0 ? "late" : "early"}`;

export async function adherence(db: SQLiteDatabase, tree: Tree, rootId: string | null, now = Date.now(), since = 0): Promise<Adherence> {
  const scope = rootId ? subtree(tree, rootId) : new Set(tree.keys());
  const sessions = (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId));
  const planned = await plannedItems(db, tree, scope);
  const result: Adherence = { due: 0, kept: 0, plannedSeconds: 0, trackedSeconds: 0, periods: [], startedCount: 0, averageStartMinutes: null };
  let startMinutes = 0;
  const workOn = (item: PlannedItem) => {
    const within = subtree(tree, item.nodeId);
    return sessions.filter((session) => within.has(session.nodeId!));
  };
  for (const item of planned) {
    if (plannedEnd(item) < since || Date.parse(item.at) > now) continue;
    const work = workOn(item);
    if (item.period) {
      const from = Date.parse(item.at);
      const end = plannedEnd(item);
      const inside = seconds(work, from, Math.min(end, now));
      const all = seconds(work, 0, now);
      const first = work.map((session) => session.startedAt).sort()[0] ?? null;
      result.periods.push({
        key: item.key, nodeId: item.nodeId, title: item.title, start: item.at, end,
        targetSeconds: item.targetSeconds, insideSeconds: inside, outsideSeconds: Math.max(0, all - inside), firstWorked: first,
        pending: [...subtree(tree, item.nodeId)].filter((id) => tree.get(id)!.type === "action" && !tree.get(id)!.done).length,
        over: end < now,
      });
    } else if (!item.deadline && plannedEnd(item) < now) {
      const dayStart = new Date(item.at).setHours(0, 0, 0, 0);
      const tracked = seconds(work, dayStart, dayStart + DAY);
      result.due += 1;
      const actual = planActual(item, work);
      if (actual) { result.startedCount += 1; startMinutes += actual.startMinutes; }
      if (tracked > 0 || item.status === "completed") result.kept += 1;
      result.trackedSeconds += tracked;
      if (!item.allDay && item.end) result.plannedSeconds += (Date.parse(item.end) - Date.parse(item.at)) / 1000;
    }
  }
  if (result.startedCount) result.averageStartMinutes = Math.round(startMinutes / result.startedCount);
  return result;
}

export interface Suggestion { nodeId: string; title: string; reason: string; }

/** Unfinished actions with something to return to, left alone for at least a day. */
export async function pickUp(db: SQLiteDatabase, tree: Tree, now = Date.now()): Promise<Suggestion[]> {
  const last = new Map<string, TrackingSession>();
  for (const session of await allSessions(db)) {
    if (session.nodeId && sessionLastWorkedAt(session) > (last.get(session.nodeId) ? sessionLastWorkedAt(last.get(session.nodeId)!) : "")) last.set(session.nodeId, session);
  }
  const notes = await db.getAllAsync<{ id: string; properties_json: string }>("SELECT id, properties_json FROM memory_nodes WHERE status = 'active'");
  const nextStep = new Map(notes.map((row) => {
    try {
      const value = (JSON.parse(row.properties_json || "{}") as { nextStep?: unknown }).nextStep;
      return [row.id, typeof value === "string" ? value : ""] as const;
    } catch { return [row.id, ""] as const; }
  }));
  return [...last.values()]
    .filter((session) => {
      const node = tree.get(session.nodeId!);
      return node && node.status === "active" && !node.done && now - Date.parse(sessionLastWorkedAt(session)) > DAY
        && !["focus", "background"].includes(session.status) && (nextStep.get(node.id) || session.status === "paused");
    })
    .sort((a, b) => sessionLastWorkedAt(b).localeCompare(sessionLastWorkedAt(a))).slice(0, 3)
    .map((session) => ({
      nodeId: session.nodeId!, title: tree.get(session.nodeId!)!.title,
      reason: nextStep.get(session.nodeId!) ? `Next: ${nextStep.get(session.nodeId!)}` : "Paused",
    }));
}

/** Domains by tracked time in the last seven days. */
export async function mostActiveAreas(db: SQLiteDatabase, tree: Tree, now = Date.now()): Promise<Array<{ id: string; title: string; seconds: number }>> {
  const sessions = await allSessions(db);
  return childrenOf(tree, null, "life_area").map((area) => {
    const scope = subtree(tree, area.id);
    return { id: area.id, title: area.title, seconds: seconds(sessions.filter((session) => session.nodeId && scope.has(session.nodeId)), now - 7 * DAY, now) };
  }).filter((area) => area.seconds >= 60).sort((a, b) => b.seconds - a.seconds).slice(0, 3);
}

export interface Candidate {
  nodeId: string; title: string; path: string; type: string; reason: string;
  /** Set when there is a paused session to resume. */
  pausedSessionId: string | null;
  lastWorked: string | null; lastSeconds: number | null;
  checkpoint: string | null; nextStep: string | null; items: string[];
}

/**
 * What is worth returning to, most useful first: paused work, recent work with a
 * saved place, what is scheduled, older unfinished work, then dormant pursuits.
 * Nothing is suggested twice and no next step is made up.
 */
export async function returnCandidates(
  db: SQLiteDatabase, tree: Tree, now = Date.now(), limit = 8,
  options: { scope?: ReadonlySet<string>; sort?: JumpSort; opened?: Record<string, string> } = {},
): Promise<Candidate[]> {
  const { scope, sort = "recent", opened = {} } = options;
  const sessions = await allSessions(db);
  const running = new Set(sessions.filter((session) => session.status === "focus" || session.status === "background").map((session) => session.nodeId));
  const last = new Map<string, TrackingSession>();
  for (const session of sessions) {
    if (!session.nodeId) continue;
    const current = last.get(session.nodeId);
    if (!current || sessionLastWorkedAt(session) > sessionLastWorkedAt(current)) last.set(session.nodeId, session);
  }
  const open = (id: string) => {
    const node = tree.get(id);
    return Boolean(node && node.type === "action" && node.status === "active" && !node.done && !running.has(id));
  };
  const rows = await db.getAllAsync<{ id: string; properties_json: string }>("SELECT id, properties_json FROM memory_nodes WHERE status = 'active'");
  const nextStep = new Map<string, string>();
  for (const row of rows) {
    try {
      const value = (JSON.parse(row.properties_json || "{}") as { nextStep?: unknown }).nextStep;
      if (typeof value === "string" && value.trim()) nextStep.set(row.id, value.trim());
    } catch { /* no saved context */ }
  }
  const checkpoints = new Map<string, string>();
  for (const row of await db.getAllAsync<{ node_id: string; title: string; completed_at: string | null }>(
    "SELECT node_id, title, completed_at FROM node_checkpoints WHERE removed_at IS NULL ORDER BY completed_at IS NULL, completed_at DESC, created_at DESC",
  )) if (!checkpoints.has(row.node_id)) checkpoints.set(row.node_id, `${row.completed_at ? "✓ " : "☐ "}${row.title}`);

  const worked = [...last.entries()].filter(([id]) => open(id))
    .sort(([, a], [, b]) => sessionLastWorkedAt(b).localeCompare(sessionLastWorkedAt(a)));
  const picked = new Map<string, string>();
  const pick = (id: string, reason: string) => { if (!picked.has(id)) picked.set(id, reason); };
  for (const [id, session] of worked) if (session.status === "paused") pick(id, "You paused this");
  for (const [id] of worked) if (checkpoints.has(id) || nextStep.has(id)) pick(id, "You left a note of where you were");
  for (const item of await plannedItems(db, tree, null)) {
    const end = plannedEnd(item);
    if (item.status !== "completed" && open(item.nodeId) && end > now - DAY && Date.parse(item.at) < now + 7 * DAY) {
      pick(item.nodeId, end < now ? "It was scheduled and is overdue" : "It is scheduled soon");
    }
  }
  for (const [id] of worked) pick(id, "Not finished yet");
  const lastWorked = await lastWorkedByNode(db);
  for (const node of tree.values()) {
    if (node.type === "activity" && node.status === "active" && isDormant(tree, node.id, lastWorked, now)) pick(node.id, "Quiet for over a month");
  }

  let ordered = [...picked];
  if (sort !== "recent") {
    // Anything that can be gone back to: open actions, and activities with none.
    const usable = [...tree.values()].filter((node) => node.status === "active" && !node.done && !running.has(node.id)
      && (node.type === "action" || (node.type === "activity" && !childrenOf(tree, node.id, "action").length)));
    const byNode = new Map<string, TrackingSession[]>();
    for (const session of sessions) {
      if (!session.nodeId) continue;
      const list = byNode.get(session.nodeId);
      if (list) list.push(session);
      else byNode.set(session.nodeId, [session]);
    }
    const usage = usable.map((node) => {
      const mine = byNode.get(node.id) ?? [];
      return { id: node.id, seconds: mine.length ? secondsSince(mine, now - 30 * DAY, now) : 0, lastWorked: last.get(node.id) ? sessionLastWorkedAt(last.get(node.id)!) : "", openedAt: opened[node.id] ?? "" };
    });
    ordered = orderBy(sort, usage).map((item) => [item.id,
      sort === "opened" ? "You opened this lately" : sort === "most" ? "Most time in 30 days" : item.lastWorked ? "Little time lately" : "Not started yet"]);
  }
  if (scope) ordered = ordered.filter(([id]) => scope.has(id));

  const used = new Map<string, string[]>();
  for (const row of await db.getAllAsync<{ node_id: string; name: string }>(
    "SELECT a.node_id, i.name FROM item_action_links a JOIN items i ON i.id = a.item_id WHERE a.removed_at IS NULL ORDER BY a.created_at")) {
    const list = used.get(row.node_id);
    if (list) list.push(row.name);
    else used.set(row.node_id, [row.name]);
  }

  const result: Candidate[] = [];
  for (const [id, reason] of ordered.slice(0, limit)) {
    const session = last.get(id);
    result.push({
      nodeId: id, title: tree.get(id)!.title, path: pathLabel(tree, id), type: tree.get(id)!.type, reason,
      pausedSessionId: session?.status === "paused" ? session.id : null,
      lastWorked: session ? sessionLastWorkedAt(session) : null,
      lastSeconds: session ? session.segments.reduce((sum, item) => sum + (Date.parse(item.endedAt ?? new Date(now).toISOString()) - Date.parse(item.startedAt)) / 1000, 0) : null,
      checkpoint: checkpoints.get(id) ?? null, nextStep: nextStep.get(id) ?? null, items: used.get(id) ?? [],
    });
  }
  return result;
}

export interface AreaSummary { id: string; title: string; recent: string | null; weekSeconds: number; ongoing: number; nextAt: string | null; }

/** One line of state per domain that has something in it. */
export async function areaSummaries(db: SQLiteDatabase, tree: Tree, now = Date.now()): Promise<AreaSummary[]> {
  const sessions = await allSessions(db);
  const planned = await plannedItems(db, tree, null);
  return childrenOf(tree, null, "life_area").map((area) => {
    const scope = subtree(tree, area.id);
    const mine = sessions.filter((session) => session.nodeId && scope.has(session.nodeId));
    const latest = [...mine].sort((a, b) => sessionLastWorkedAt(b).localeCompare(sessionLastWorkedAt(a)))[0];
    let node = latest?.nodeId ? tree.get(latest.nodeId) : undefined;
    while (node && node.type !== "activity") node = node.parentId ? tree.get(node.parentId) : undefined;
    return {
      id: area.id, title: area.title, recent: node?.title ?? null, weekSeconds: seconds(mine, now - 7 * DAY, now),
      ongoing: childrenOf(tree, area.id, "activity").filter((item) => !item.done).length,
      nextAt: planned.find((item) => scope.has(item.nodeId) && item.status !== "completed" && plannedEnd(item) >= now)?.at ?? null,
    };
  }).filter((area) => area.ongoing > 0 || area.weekSeconds > 0).sort((a, b) => b.weekSeconds - a.weekSeconds);
}

export interface NextStep { nodeId: string; title: string; path: string; text: string; }

/** Where to pick up: open actions with a next step or a checkpoint still to do, latest touched first. */
export async function nextSteps(db: SQLiteDatabase, tree: Tree, skip: ReadonlySet<string> = new Set(), limit = 4): Promise<NextStep[]> {
  const rows = await db.getAllAsync<{ id: string; step: string | null; checkpoint: string | null }>(
    `SELECT n.id,
       CASE WHEN json_valid(n.properties_json) THEN json_extract(n.properties_json, '$.nextStep') END AS step,
       (SELECT c.title FROM node_checkpoints c WHERE c.node_id = n.id AND c.completed_at IS NULL AND c.removed_at IS NULL ORDER BY c.created_at, c.id LIMIT 1) AS checkpoint
       FROM memory_nodes n LEFT JOIN tracking_sessions s ON s.node_id = n.id
      WHERE n.status = 'active' AND n.node_type IN ('action', 'task')
      GROUP BY n.id
      ORDER BY MAX(n.updated_at, COALESCE(MAX(s.updated_at), '')) DESC`);
  const found: NextStep[] = [];
  for (const row of rows) {
    const node = tree.get(row.id);
    const text = row.step?.trim() || (row.checkpoint ? `☐ ${row.checkpoint}` : "");
    if (!node || node.done || skip.has(row.id) || !text) continue;
    found.push({ nodeId: row.id, title: node.title, path: pathLabel(tree, row.id), text });
    if (found.length === limit) break;
  }
  return found;
}
