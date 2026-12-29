import type { SQLiteDatabase } from "expo-sqlite";

export interface NoteEntry {
  kind: "note" | "idea" | "checkpoint";
  id: string;
  title: string;
  details: string | null;
  completedAt: string | null;
  createdAt: string;
}

/**
 * An action's notes, ideas and checkpoints as one list, oldest first, so a new
 * entry is always added below what is already there. Checkpoints stay in their
 * own table; this only reads them together.
 */
export function listNoteEntries(db: SQLiteDatabase, nodeId: string): Promise<NoteEntry[]> {
  return db.getAllAsync<NoteEntry>(
    `SELECT n.node_type AS kind, n.id, n.title, n.description AS details, NULL AS completedAt, n.created_at AS createdAt
       FROM memory_nodes n JOIN memory_hierarchy_edges h ON h.child_id = n.id
      WHERE h.parent_id = ? AND n.node_type IN ('note', 'idea') AND n.status = 'active'
      UNION ALL
     SELECT 'checkpoint', c.id, c.title, NULL, c.completed_at, c.created_at
       FROM node_checkpoints c WHERE c.node_id = ? AND c.removed_at IS NULL
      ORDER BY createdAt, id`,
    nodeId, nodeId,
  );
}
