/** Planned against actual, and what Home suggests picking up. */
import type { SQLiteDatabase } from "expo-sqlite";
import { calculateTrackingMetrics, type TrackingSession } from "@perosna/domain";

import { allSessions, childrenOf, plannedEnd, plannedItems, sessionLastWorkedAt, subtree, type PlannedItem, type Tree } from "./views";

const DAY = 86_400_000;

/** Keep active multi-day periods visible alongside upcoming and overdue work. */
export function homePlanSections(planned: PlannedItem[], now = Date.now()): {
  overdue: PlannedItem[];
  upcoming: PlannedItem[];
} {
  const pending = planned.filter((item) => item.status !== "completed");
  return {
    overdue: pending.filter((item) => plannedEnd(item) < now && plannedEnd(item) > now - 7 * DAY).slice(-3),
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
}

export async function adherence(db: SQLiteDatabase, tree: Tree, rootId: string, now = Date.now()): Promise<Adherence> {
  const scope = subtree(tree, rootId);
  const sessions = (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId));
  const planned = await plannedItems(db, tree, scope);
  const result: Adherence = { due: 0, kept: 0, plannedSeconds: 0, trackedSeconds: 0, periods: [] };
  const workOn = (item: PlannedItem) => {
    const within = subtree(tree, item.nodeId);
    return sessions.filter((session) => within.has(session.nodeId!));
  };
  for (const item of planned) {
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
      if (tracked > 0 || item.status === "completed") result.kept += 1;
      result.trackedSeconds += tracked;
      if (!item.allDay && item.end) result.plannedSeconds += (Date.parse(item.end) - Date.parse(item.at)) / 1000;
    }
  }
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
      return node && node.status !== "archived" && !node.done && now - Date.parse(sessionLastWorkedAt(session)) > DAY
        && !["focus", "background"].includes(session.status) && (nextStep.get(node.id) || session.status === "paused");
    })
    .sort((a, b) => sessionLastWorkedAt(b).localeCompare(sessionLastWorkedAt(a))).slice(0, 3)
    .map((session) => ({
      nodeId: session.nodeId!, title: tree.get(session.nodeId!)!.title,
      reason: nextStep.get(session.nodeId!) ? `Next: ${nextStep.get(session.nodeId!)}` : "Paused",
    }));
}

/** Life areas by tracked time in the last seven days. */
export async function mostActiveAreas(db: SQLiteDatabase, tree: Tree, now = Date.now()): Promise<Array<{ id: string; title: string; seconds: number }>> {
  const sessions = await allSessions(db);
  return childrenOf(tree, null, "life_area").map((area) => {
    const scope = subtree(tree, area.id);
    return { id: area.id, title: area.title, seconds: seconds(sessions.filter((session) => session.nodeId && scope.has(session.nodeId)), now - 7 * DAY, now) };
  }).filter((area) => area.seconds >= 60).sort((a, b) => b.seconds - a.seconds).slice(0, 3);
}
