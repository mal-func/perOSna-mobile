import type { SQLiteDatabase } from "expo-sqlite";

import { dateTitle, dayKey } from "../timeline/month";
import { withLocalTransaction } from "./repository";
import { ensureAction, ensureActivity, insertNode } from "./threeLevels";

export type CaptureKind = "action" | "note" | "idea";

const DEFAULT_KEY = "quick_note_activity";

/** Where captures made outside any item are filed; null means Uncategorised. */
export async function captureActivity(db: SQLiteDatabase): Promise<{ id: string; title: string } | null> {
  return db.getFirstAsync<{ id: string; title: string }>(
    `SELECT n.id, n.title FROM sync_metadata s JOIN memory_nodes n ON n.id = s.value
      WHERE s.key = ? AND n.node_type = 'activity' AND n.status = 'active'`, DEFAULT_KEY);
}

export async function setCaptureActivity(db: SQLiteDatabase, activityId: string | null): Promise<void> {
  if (!activityId) await db.runAsync("DELETE FROM sync_metadata WHERE key = ?", DEFAULT_KEY);
  else await db.runAsync("INSERT OR REPLACE INTO sync_metadata (key, value, updated_at) VALUES (?, ?, ?)", DEFAULT_KEY, activityId, new Date().toISOString());
}

/**
 * Saves something from wherever the user is. Missing levels become
 * Uncategorised / Untitled activity / Untitled action inside that place.
 * A note takes the day as its title, so what was typed becomes its text.
 */
export async function quickCapture(
  db: SQLiteDatabase, input: { kind: CaptureKind; title: string; body?: string; contextId?: string | null },
): Promise<string> {
  const title = input.title.trim();
  if (!title) throw new Error("Write something first.");
  let id = "";
  await withLocalTransaction(db, async () => {
    const contextId = input.contextId || (await captureActivity(db))?.id || null;
    let parentId: string;
    if (input.kind === "action") {
      const context = contextId
        ? await db.getFirstAsync<{ node_type: string }>("SELECT node_type FROM memory_nodes WHERE id = ?", contextId) : null;
      const sibling = context?.node_type === "action"
        ? await db.getFirstAsync<{ parent_id: string }>("SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?", contextId!) : null;
      parentId = sibling?.parent_id ?? await ensureActivity(db, contextId);
    } else {
      parentId = await ensureAction(db, contextId);
    }
    const day = dayKey(Date.now());
    id = await insertNode(db, input.kind === "note"
      ? { nodeType: "note", title: dateTitle(day), parentId, description: [title, input.body?.trim()].filter(Boolean).join("\n"), properties: { noteDate: day, dateTitled: "1" } }
      : { nodeType: input.kind, title, parentId, description: input.body?.trim() || null });
  });
  return id;
}
