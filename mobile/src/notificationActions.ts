import type { SQLiteDatabase } from "expo-sqlite";

import { listCurrentSessions, startLocalSession, transitionLocalSession } from "./db/repository";

export type StartPlannedResult = "missing" | "not_action" | "started" | "resumed" | "already_active";

/** Starts a planned action, or resumes its paused session instead of silently doing nothing. */
export async function startPlannedAction(
  db: SQLiteDatabase,
  nodeId: string | null,
  at = new Date().toISOString(),
): Promise<StartPlannedResult> {
  if (!nodeId) return "missing";
  const node = await db.getFirstAsync<{ node_type: string; title: string }>(
    "SELECT node_type, title FROM memory_nodes WHERE id = ? AND status = 'active'", nodeId,
  );
  if (node?.node_type !== "action" && node?.node_type !== "task") return "not_action";

  const existing = (await listCurrentSessions(db)).find((session) => session.nodeId === nodeId);
  if (existing) {
    if (existing.status === "paused") {
      await transitionLocalSession(db, existing.id, { action: "resume", mode: "focus", at });
      return "resumed";
    }
    return "already_active";
  }

  await startLocalSession(db, { nodeId, title: node.title, mode: "focus" });
  return "started";
}
