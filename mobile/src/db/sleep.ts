/**
 * Sleep is an ordinary action tracked as ordinary Background time. There is no
 * sleep timer or mode of its own: this only finds or makes the action.
 */
import type { TrackingSession } from "@perosna/domain";
import type { SQLiteDatabase } from "expo-sqlite";

import { createNode, listCurrentSessions, startLocalSession, transitionLocalSession } from "./repository";
import { allSessions } from "./views";

const TITLE = "Sleep";

const named = (db: SQLiteDatabase, type: string, title: string, parentId?: string) => db.getFirstAsync<{ id: string }>(
  `SELECT n.id FROM memory_nodes n WHERE n.status = 'active' AND n.node_type = ? AND lower(trim(n.title)) = lower(?)
     AND (? IS NULL OR EXISTS (SELECT 1 FROM memory_hierarchy_edges h WHERE h.child_id = n.id AND h.parent_id = ?))
   ORDER BY n.created_at, n.id LIMIT 1`, type, title, parentId ?? null, parentId ?? null);

/** The Sleep action, under Health, then Personal, then whichever area there is. */
async function sleepAction(db: SQLiteDatabase): Promise<string> {
  const found = await named(db, "action", TITLE);
  if (found) return found.id;
  let activity = (await named(db, "activity", TITLE))?.id;
  if (!activity) {
    const area = (await named(db, "life_area", "Health")) ?? (await named(db, "life_area", "Personal"))
      ?? await db.getFirstAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE status = 'active' AND node_type = 'life_area' ORDER BY created_at, id LIMIT 1");
    const areaId = area?.id ?? await createNode(db, { title: "Health", nodeType: "life_area" });
    activity = await createNode(db, { title: TITLE, nodeType: "activity", parentId: areaId });
  }
  return createNode(db, { title: TITLE, nodeType: "action", parentId: activity });
}

export interface SleepState {
  /** The sleep being tracked now, if any. */
  active: TrackingSession | null;
  /** The latest finished one, for putting its times right. */
  last: TrackingSession | null;
}

export async function sleepState(db: SQLiteDatabase): Promise<SleepState> {
  const action = await named(db, "action", TITLE);
  if (!action) return { active: null, last: null };
  const mine = (await allSessions(db)).filter((session) => session.nodeId === action.id);
  const current = (await listCurrentSessions(db)).find((session) => session.nodeId === action.id) ?? null;
  const last = mine.filter((session) => session.status === "completed")
    .sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""))[0] ?? null;
  return { active: current, last };
}

let starting: Promise<string> | null = null;

/** Starts sleep, or returns the one already running, however often it is asked. */
export function startSleep(db: SQLiteDatabase): Promise<string> {
  starting ??= (async () => {
    const running = (await sleepState(db)).active;
    if (running) return running.id;
    return startLocalSession(db, { nodeId: await sleepAction(db), title: TITLE, mode: "background" });
  })().finally(() => { starting = null; });
  return starting;
}

export const endSleep = (db: SQLiteDatabase, sessionId: string) =>
  transitionLocalSession(db, sessionId, { action: "complete", at: new Date().toISOString() });
