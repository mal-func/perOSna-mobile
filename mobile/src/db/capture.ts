import type { SQLiteDatabase } from "expo-sqlite";

import { dateTitle, dayKey } from "../timeline/month";
import { withLocalTransaction } from "./repository";
import { ensureAction, ensureActivity, insertNode } from "./threeLevels";

export type CaptureKind = "action" | "note" | "idea";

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
    let parentId: string;
    if (input.kind === "action") {
      const context = input.contextId
        ? await db.getFirstAsync<{ node_type: string }>("SELECT node_type FROM memory_nodes WHERE id = ?", input.contextId) : null;
      const sibling = context?.node_type === "action"
        ? await db.getFirstAsync<{ parent_id: string }>("SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = ?", input.contextId!) : null;
      parentId = sibling?.parent_id ?? await ensureActivity(db, input.contextId);
    } else {
      parentId = await ensureAction(db, input.contextId);
    }
    const day = dayKey(Date.now());
    id = await insertNode(db, input.kind === "note"
      ? { nodeType: "note", title: dateTitle(day), parentId, description: [title, input.body?.trim()].filter(Boolean).join("\n"), properties: { noteDate: day, dateTitled: "1" } }
      : { nodeType: input.kind, title, parentId, description: input.body?.trim() || null });
  });
  return id;
}
