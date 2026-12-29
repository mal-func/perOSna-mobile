export type PendingRow = {
  id: string; event_id: string; event_type: string; entity_type: string; entity_id: string;
  node_id: string | null; session_id: string | null; occurred_at: string;
  metadata_json: string;
};

export type SyncEvent = {
  eventType: string; entityType: string; entityId: string; nodeId: string | null;
  sessionId: string | null; occurredAt: string; metadata: Record<string, unknown>;
  idempotencyKey: string;
};

export function toSyncEvent(row: PendingRow): SyncEvent {
  const parsed: unknown = JSON.parse(row.metadata_json);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Change ${row.id} has invalid event metadata.`);
  }
  return {
    eventType: row.event_type, entityType: row.entity_type, entityId: row.entity_id,
    nodeId: row.node_id, sessionId: row.session_id, occurredAt: row.occurred_at,
    metadata: parsed as Record<string, unknown>, idempotencyKey: row.id,
  };
}
