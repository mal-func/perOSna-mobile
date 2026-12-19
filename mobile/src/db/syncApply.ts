import type { SQLiteDatabase } from "expo-sqlite";

export type RemoteGraphEvent = {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  occurredAt: string;
  recordedAt: string;
  metadata: Record<string, unknown>;
};

const NODE_EVENTS = new Set([
  "node_created", "node_updated", "node_archived", "node_restored", "inbox_item_processed",
]);

async function hasPendingLocalChange(db: SQLiteDatabase, entityId: string): Promise<boolean> {
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM change_log WHERE entity_id = ? AND sync_status IN ('pending', 'failed') LIMIT 1",
    entityId,
  );
  return Boolean(row);
}

export async function applyRemoteGraphEvent(db: SQLiteDatabase, event: RemoteGraphEvent): Promise<void> {
  const data = event.metadata ?? {};
  if (event.entityType === "node" && NODE_EVENTS.has(event.eventType)) {
    if (await hasPendingLocalChange(db, event.entityId)) return;
    const current = await db.getFirstAsync<{
      node_type: string; title: string; description: string | null; status: string; created_at: string;
    }>("SELECT node_type, title, description, status, created_at FROM memory_nodes WHERE id = ?", event.entityId);
    if (event.eventType === "node_archived" || event.eventType === "node_restored") {
      if (!current) return;
    }
    const title = typeof data.title === "string" ? data.title : current?.title;
    if (!title) return;
    const nodeType = typeof data.nodeType === "string" ? data.nodeType : current?.node_type ?? "thing";
    const description = typeof data.description === "string" ? data.description : current?.description ?? null;
    const status = event.eventType === "node_archived" ? "archived"
      : event.eventType === "node_restored" ? "active"
      : typeof data.status === "string" ? data.status : current?.status ?? "active";
    await db.runAsync(
      `INSERT INTO memory_nodes
        (id, owner_id, node_type, title, description, properties_json, status, created_at, updated_at)
       VALUES (?, 'local-user', ?, ?, ?, '{}', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         node_type = excluded.node_type, title = excluded.title,
         description = excluded.description, status = excluded.status,
         updated_at = excluded.updated_at`,
      event.entityId, nodeType, title, description, status,
      current?.created_at ?? event.occurredAt, event.occurredAt,
    );
    const parentId = typeof data.parentId === "string" ? data.parentId : null;
    if (parentId) {
      const parent = await db.getFirstAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE id = ?", parentId);
      if (parent) {
        await db.runAsync(
          `INSERT OR IGNORE INTO memory_relationships
            (id, owner_id, source_node_id, target_node_id, relationship_type, properties_json, created_at)
           VALUES (?, 'local-user', ?, ?, 'contains', '{}', ?)`,
          `remote-parent-${event.id}`, parentId, event.entityId, event.recordedAt,
        );
      }
    }
    const sourceInboxId = typeof data.sourceInboxId === "string" ? data.sourceInboxId : null;
    if (sourceInboxId) {
      await db.runAsync(
        "UPDATE inbox_items SET status = 'processed', updated_at = ? WHERE id = ?",
        event.occurredAt, sourceInboxId,
      );
    }
    return;
  }

  if (event.entityType === "relationship" &&
      (event.eventType === "relationship_created" || event.eventType === "relationship_deleted")) {
    if (await hasPendingLocalChange(db, event.entityId)) return;
    const relationshipId = typeof data.id === "string" ? data.id : event.entityId;
    if (event.eventType === "relationship_deleted") {
      await db.runAsync("DELETE FROM memory_relationships WHERE id = ?", relationshipId);
      return;
    }
    const sourceId = typeof data.sourceId === "string" ? data.sourceId : null;
    const targetId = typeof data.targetId === "string" ? data.targetId : null;
    const relationshipType = typeof data.relationshipType === "string" ? data.relationshipType : "related to";
    if (!sourceId || !targetId) return;
    const [source, target] = await Promise.all([
      db.getFirstAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE id = ?", sourceId),
      db.getFirstAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE id = ?", targetId),
    ]);
    if (!source || !target) return;
    await db.runAsync(
      `INSERT OR IGNORE INTO memory_relationships
        (id, owner_id, source_node_id, target_node_id, relationship_type, properties_json, created_at)
       VALUES (?, 'local-user', ?, ?, ?, ?, ?)`,
      relationshipId, sourceId, targetId, relationshipType,
      JSON.stringify(data.properties ?? {}), event.recordedAt,
    );
  }
}
