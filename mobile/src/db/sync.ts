import type { SQLiteDatabase } from "expo-sqlite";
import { authenticatedRequest } from "../auth/api";
import { readSession } from "../auth/session";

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

async function bindLocalAccount(db: SQLiteDatabase): Promise<void> {
  const session = await readSession();
  if (!session) throw new Error("Sign in is required before syncing.");
  const existing = await db.getFirstAsync<{ value: string }>("SELECT value FROM sync_metadata WHERE key = 'account_id'");
  if (existing && existing.value !== session.userId) {
    throw new Error("This device's local database belongs to another account. Export its backup before using a different account.");
  }
  if (existing) return;
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const table of ["memory_nodes", "memory_relationships", "tracking_focus_groups", "tracking_sessions", "tracking_session_segments", "tracking_focus_group_memberships", "planning_schedules", "recurrence_rules", "task_occurrences", "reminders", "domain_events", "inbox_items"]) {
      await tx.runAsync("UPDATE " + table + " SET owner_id = ? WHERE owner_id = 'local-user'", session.userId);
    }
    await tx.runAsync("UPDATE user_tracking_state SET user_id = ? WHERE user_id = 'local-user'", session.userId);
    await tx.runAsync("INSERT INTO sync_metadata(key, value, updated_at) VALUES ('account_id', ?, ?)", session.userId, new Date().toISOString());
  });
}
async function pushPending(db: SQLiteDatabase): Promise<number> {
  const rows = await db.getAllAsync<PendingRow>(
    `SELECT c.id, e.id AS event_id, e.event_type, e.entity_type, e.entity_id, e.node_id, e.session_id,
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
      for (const row of rows) {
        await tx.runAsync(
          `UPDATE domain_events SET idempotency_key = ? WHERE id = ? AND idempotency_key IS NULL`,
          row.id, row.event_id,
        );
      }   });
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
  const session = await readSession();
  if (!session) throw new Error("Sign in is required before pulling changes.");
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
            (id, owner_id, event_type, entity_type, entity_id, node_id, session_id, occurrence_id,
             occurred_at, recorded_at, metadata_json, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          event.id, session.userId, event.eventType, event.entityType, event.entityId, event.nodeId,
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
  await bindLocalAccount(db);
  let pushed = 0;
  for (let batch = 0; batch < 100; batch += 1) {
    const count = await pushPending(db);
    pushed += count;
    if (count < 200) break;
  }
  const pulled = await pullRemote(db);
  return { pushed, pulled };
}
