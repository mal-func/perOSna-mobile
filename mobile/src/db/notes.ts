import type { SQLiteDatabase } from "expo-sqlite";

import { currentRich, plainText } from "../richText";
import { dateTitle, dayKey } from "../timeline/month";
import { createNode, updateNode } from "./repository";

export interface NoteEntry {
  kind: "note" | "idea" | "checkpoint";
  id: string;
  /** The date for notes written here; older notes keep the title their owner typed. */
  title: string;
  details: string | null;
  completedAt: string | null;
  createdAt: string;
  /** The local day the note belongs to. */
  date: string;
  dateTitled: boolean;
  /** The formatted form, when the note has one that matches its text. */
  rich: string | null;
}

/**
 * An action's notes, ideas and checkpoints as one list, oldest first, so a new
 * entry is always added below what is already there. Checkpoints stay in their
 * own table; this only reads them together.
 */
export async function listNoteEntries(db: SQLiteDatabase, nodeId: string): Promise<NoteEntry[]> {
  const rows = await db.getAllAsync<Omit<NoteEntry, "date" | "dateTitled" | "rich"> & { properties: string | null }>(
    `SELECT n.node_type AS kind, n.id, n.title, n.description AS details, NULL AS completedAt, n.created_at AS createdAt,
            n.properties_json AS properties
       FROM memory_nodes n JOIN memory_hierarchy_edges h ON h.child_id = n.id
      WHERE h.parent_id = ? AND n.node_type IN ('note', 'idea') AND n.status = 'active'
      UNION ALL
     SELECT 'checkpoint', c.id, c.title, NULL, c.completed_at, c.created_at, NULL
       FROM node_checkpoints c WHERE c.node_id = ? AND c.removed_at IS NULL
      ORDER BY createdAt, id`,
    nodeId, nodeId,
  );
  return rows.map(({ properties, ...row }) => {
    const stored = JSON.parse(properties || "{}") as { noteDate?: string; dateTitled?: string; richBody?: string };
    return { ...row, date: stored.noteDate ?? dayKey(Date.parse(row.createdAt)), dateTitled: stored.dateTitled === "1", rich: currentRich(stored.richBody, row.details) };
  });
}

/** A new note needs only its text: the day it belongs to becomes its title. `rich` is its formatted form. */
export function createDatedNote(db: SQLiteDatabase, parentId: string, text: string, date = dayKey(Date.now()), rich?: string): Promise<string> {
  const plain = rich ? plainText(rich) : text.trim();
  if (!plain) return Promise.reject(new Error("Write something first."));
  return createNode(db, { title: dateTitle(date), nodeType: "note", parentId, description: plain, properties: { noteDate: date, dateTitled: "1", ...(rich ? { richBody: rich } : {}) } });
}

/** Saves a note's text and day. A generated title follows the day; a typed one is left alone. */
export function saveNote(db: SQLiteDatabase, note: Pick<NoteEntry, "id" | "title" | "dateTitled">, changes: { title?: string; text: string; date: string; rich?: string }): Promise<void> {
  return updateNode(db, note.id, {
    title: note.dateTitled ? dateTitle(changes.date) : changes.title ?? note.title,
    description: changes.rich === undefined ? changes.text : plainText(changes.rich),
    noteDate: changes.date,
    richBody: changes.rich,
  });
}
