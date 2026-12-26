/** A life area's own photo, stored like an attachment so that backups carry it. */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange, withLocalTransaction } from "./repository";

const NAME = "__cover__";
export const MAX_COVER_BYTES = 5 * 1024 * 1024;

/** Data URIs of the chosen photos, by node. */
export async function listCovers(db: SQLiteDatabase): Promise<Map<string, string>> {
  const rows = await db.getAllAsync<{ node_id: string; mime_type: string; content_base64: string }>(
    "SELECT node_id, mime_type, content_base64 FROM node_attachments WHERE file_name = ?", NAME);
  return new Map(rows.map((row) => [row.node_id, `data:${row.mime_type};base64,${row.content_base64}`]));
}

/** Replaces the node's photo, or with null goes back to the painted one. */
export async function setCover(db: SQLiteDatabase, nodeId: string, photo: { base64: string; mimeType: string } | null): Promise<void> {
  const size = photo ? Math.floor(photo.base64.replace(/=+$/, "").length * 3 / 4) : 0;
  if (photo && size > MAX_COVER_BYTES) throw new Error("Choose a smaller photo.");
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const old = await db.getAllAsync<{ id: string }>("SELECT id FROM node_attachments WHERE node_id = ? AND file_name = ?", nodeId, NAME);
    for (const row of old) {
      await db.runAsync("DELETE FROM node_attachments WHERE id = ?", row.id);
      await appendChange(db, { id: randomUUID(), entityType: "node_attachment", entityId: row.id, operation: "delete", payload: { id: row.id, nodeId }, eventType: "cover_removed", occurredAt: at, nodeId });
    }
    if (!photo) return;
    const id = randomUUID();
    await db.runAsync("INSERT INTO node_attachments (id, node_id, file_name, mime_type, size_bytes, content_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, nodeId, NAME, photo.mimeType, size, photo.base64, at);
    await appendChange(db, { id: randomUUID(), entityType: "node_attachment", entityId: id, operation: "create", payload: { id, nodeId, fileName: NAME, mimeType: photo.mimeType, sizeBytes: size }, eventType: "cover_set", occurredAt: at, nodeId });
  });
}
