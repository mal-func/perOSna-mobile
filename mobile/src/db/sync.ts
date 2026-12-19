import type { SQLiteDatabase } from "expo-sqlite";
import { authenticatedRequest } from "../auth/api";

import { toSyncEvent, type PendingRow } from "./syncMapping";
export { toSyncEvent } from "./syncMapping";

type PushResult = { schemaVersion: number; acceptedEventIds: string[]; acceptedCount: number };
type PullResult = {
  schemaVersion: number;
  events: Array<{
    id: string; eventType: string; entityType: string; entityId: string;
    nodeId: string | null; sessionId: string | null; occurrenceId: string | null;
    occurredAt: string; recordedAt: string; metadata: Record<string, unknown>;
    idempotencyKey: string | null;
  }>;
  nextCursor: string | null;
  hasMore: boolean;
};

export function toSyncEvent(row: PendingRow): SyncEvent {
  const parsed: unknown = JSON.parse(row.metadata_json);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Change ${row.id} has invalid event metadata.`);
  }
  return {
    eventType: row.event_type, entityType: row.entity_type, entityId: row.entity_id,
    nodeId: null, sessionId: null, occurredAt: row.occurred_at,
    metadata: parsed as Record<string, unknown>, idempotencyKey: row.id,
  };
}

async function pushPending(db: SQLiteDatabase): Promise<number> {
  const rows = await db.getAllAsync<PendingRow>(
    `SELECT c.id, e.event_type, e.entity_type, e.entity_id, e.node_id, e.session_id,
            e.occurred_at, e.metadata_json
       FROM change_log c
       JOIN domain_events e
         ON e.id = c.id
         OR (e.entity_id = c.entity_id AND e.metadata_json = c.payload_json
             AND e.recorded_at = c.created_at)
      WHERE c.sync_status IN ('pending', 'failed')
      ORDER BY c.created_at ASC
      LIMIT 200`,
  );
  if (!rows.length) return 0;
  const events = rows.map(toSyncEvent);
  try {
    await authenticatedRequest<PushResult>("/sync/push", {
      method: "POST", body: JSON.stringify({ schemaVersion: 1, events }),
    });
    const ids = rows.map((row) => row.id);
    const placeholders = ids.map(() => "?").join(",");
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync(
        `UPDATE change_log SET sync_status = 'synced', last_error = NULL,
                server_version = '1' WHERE id IN (${placeholders})`, ...ids,
      );
      await tx.runAsync(
        `UPDATE domain_events
            SET idempotency_key = (
              SELECT c.id FROM change_log c
               WHERE c.id = domain_events.id
                  OR (c.entity_id = domain_events.entity_id
                      AND c.payload_json = domain_events.metadata_json
                      AND c.created_at = domain_events.recorded_at)
               LIMIT 1
            )
          WHERE idempotency_key IS NULL
            AND EXISTS (
              SELECT 1 FROM change_log c
               WHERE c.id = domain_events.id
                  OR (c.entity_id = domain_events.entity_id
                      AND c.payload_json = domain_events.metadata_json
                      AND c.created_at = domain_events.recorded_at)
            )`,
      );    });
    return rows.length;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Sync failed.";
    await db.runAsync(
      `UPDATE change_log SET attempt_count = attempt_count + 1, last_error = ?
        WHERE id IN (${rows.map(() => "?").join(",")})`,
      message, ...rows.map((row) => row.id),
    );
    throw error;
  }
}

async function pullRemote(db: SQLiteDatabase): Promise<number> {
  const cursorRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_metadata WHERE key = 'event_cursor'",
  );
  let cursor = cursorRow?.value ?? null;
  let received = 0;
  for (let page = 0; page < 20; page += 1) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=500` : "?limit=500";
    const result = await authenticatedRequest<PullResult>(`/sync/pull${query}`);
    if (result.schemaVersion !== 1) throw new Error("The server returned an unsupported sync schema.");
    await db.withExclusiveTransactionAsync(async (tx) => {
      for (const event of result.events) {
        await tx.runAsync(
          `INSERT OR IGNORE INTO domain_events
            (id, event_type, entity_type, entity_id, node_id, session_id, occurrence_id,
             occurred_at, recorded_at, metadata_json, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          event.id, event.eventType, event.entityType, event.entityId, event.nodeId,
          event.sessionId, event.occurrenceId, event.occurredAt, event.recordedAt,
          JSON.stringify(event.metadata ?? {}), event.idempotencyKey,
        );
      }
      if (result.nextCursor) {
        await tx.runAsync(
          `INSERT INTO sync_metadata(key, value, updated_at) VALUES ('event_cursor', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          result.nextCursor, new Date().toISOString(),
        );
      }
    });
    received += result.events.length;
    cursor = result.nextCursor;
    if (!result.hasMore || !cursor) break;
  }
  return received;
}

export async function syncNow(db: SQLiteDatabase): Promise<{ pushed: number; pulled: number }> {
  let pushed = 0;
  for (let batch = 0; batch < 100; batch += 1) {
    const count = await pushPending(db);
    pushed += count;
    if (count < 200) break;
  }
  const pulled = await pullRemote(db);
  return { pushed, pulled };
}
