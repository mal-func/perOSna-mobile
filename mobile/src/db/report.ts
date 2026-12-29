/** Everything that happened between two instants. */
import { calculateTrackingMetrics, type TrackingSession } from "@perosna/domain";
import type { SQLiteDatabase } from "expo-sqlite";

import { dayHistory, type DayUse } from "../timeline/days";
import { adherence, type Adherence } from "./insights";
import { listTransactions, summarise } from "./ledger";
import { listResourceTypes, type ResourceType } from "./resources";
import { allSessions, childrenOf, subtree, type Tree } from "./views";

export interface Report {
  seconds: number; focusSeconds: number; backgroundSeconds: number; sessions: number;
  days: DayUse[];
  areas: Array<{ id: string; title: string; seconds: number }>;
  actions: Array<{ id: string; title: string; seconds: number }>;
  completed: Array<{ id: string; title: string; at: string }>;
  used: Array<{ type: ResourceType; amount: number }>;
  adherence: Adherence;
}

/** Sessions cut to the range, so only time inside it counts. */
function within(sessions: readonly TrackingSession[], from: number, to: number): TrackingSession[] {
  return sessions.flatMap((session) => {
    const segments = session.segments.flatMap((segment) => {
      const start = Math.max(from, Date.parse(segment.startedAt));
      const end = Math.min(to, segment.endedAt ? Date.parse(segment.endedAt) : to);
      return end > start ? [{ ...segment, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString() }] : [];
    });
    return segments.length ? [{ ...session, segments }] : [];
  });
}

export async function buildReport(db: SQLiteDatabase, tree: Tree, from: number, to: number): Promise<Report> {
  const range = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), trackingStartedAt: null };
  const sessions = within(await allSessions(db), from, to);
  const totals = (list: readonly TrackingSession[]) => calculateTrackingMetrics(list.flatMap((session) => session.segments), range);
  const under = (id: string) => {
    const scope = subtree(tree, id);
    return totals(sessions.filter((session) => session.nodeId && scope.has(session.nodeId))).uniqueElapsedSeconds;
  };
  const ranked = <T extends { seconds: number }>(rows: T[]) => rows.filter((row) => row.seconds > 0).sort((a, b) => b.seconds - a.seconds);
  const all = totals(sessions);
  const completed = await db.getAllAsync<{ id: string; title: string; at: string }>(
    `SELECT id, title, json_extract(properties_json, '$.completedAt') AS at FROM memory_nodes
      WHERE status <> 'deleted' AND json_extract(properties_json, '$.completedAt') >= ? AND json_extract(properties_json, '$.completedAt') < ?
      ORDER BY at DESC`, range.from, range.to);
  const transactions = (await listTransactions(db)).filter((row) => row.occurred_at >= range.from && row.occurred_at < range.to);
  return {
    seconds: all.uniqueElapsedSeconds, focusSeconds: all.focusSeconds, backgroundSeconds: all.backgroundSeconds, sessions: sessions.length,
    days: dayHistory(sessions, to),
    areas: ranked(childrenOf(tree, null, "life_area").map((area) => ({ id: area.id, title: area.title, seconds: under(area.id) }))),
    actions: ranked([...tree.values()].filter((node) => node.type === "action" && node.status !== "deleted")
      .map((node) => ({ id: node.id, title: node.title, seconds: under(node.id) }))),
    completed,
    used: (await listResourceTypes(db)).map((type) => ({ type, amount: summarise(transactions.filter((row) => row.resource_type_id === type.id), null).consumed }))
      .filter((row) => row.amount > 0),
    adherence: await adherence(db, tree, null, to, from),
  };
}
