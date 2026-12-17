import type { SQLiteDatabase } from "expo-sqlite";
import {
  startSession,
  transitionSession,
  acknowledgeInactivityReview,
  applyHistoricalCorrection,
  effectiveTrackingSegments,
  isInactivityReviewRecommended,
  type HistoricalSegmentInput,
  type TrackingCorrection,
  type TrackingFocusGroup,
  calculateTrackingMetrics,
  type TrackingMetrics,
  type TrackingSession,
  type TrackingTransition,
  type TrackingSegment,
} from "@perosna/domain";

type NodeRow = {
  id: string;
  node_type: string;
  title: string;
  description: string | null;
  status: string;
};

type SessionRow = {
  id: string;
  node_id: string | null;
  title: string;
  status: TrackingSession["status"];
  started_at: string;
  ended_at: string | null;
  current_state_since: string | null;
  focus_group_id: string | null;
  persistent_background: number;
  inactivity_reviewed_at: string | null;
};

type SegmentRow = {
  id: string;
  session_id: string;
  mode: "focus" | "background";
  started_at: string;
  ended_at: string | null;
};

export interface ExploreArea extends NodeRow {
  activities: NodeRow[];
}

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function now(): string {
  return new Date().toISOString();
}

let localDatabaseQueue: Promise<void> = Promise.resolve();

async function withLocalDatabaseLock<T>(work: () => Promise<T>): Promise<T> {
  let release: () => void = () => undefined;
  const previous = localDatabaseQueue;
  localDatabaseQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

async function withLocalTransaction<T>(
  db: SQLiteDatabase,
  work: (transaction: SQLiteDatabase) => Promise<T>,
): Promise<T> {
  return withLocalDatabaseLock(async () => {
    let result!: T;
    await db.withTransactionAsync(async () => {
      result = await work(db);
    });
    return result;
  });
}

function mapSession(row: SessionRow, segments: SegmentRow[]): TrackingSession {
  return {
    id: row.id,
    nodeId: row.node_id,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    currentStateSince: row.current_state_since,
    focusGroupId: row.focus_group_id,
    persistentBackground: row.persistent_background === 1,
    inactivityReviewedAt: row.inactivity_reviewed_at,
    segments: segments
      .filter((segment) => segment.session_id === row.id)
      .map((segment): TrackingSegment => ({
        id: segment.id,
        sessionId: segment.session_id,
        mode: segment.mode,
        startedAt: segment.started_at,
        endedAt: segment.ended_at,
      })),
  };
}

async function appendChange(
  transaction: SQLiteDatabase,
  input: {
    id: string;
    entityType: string;
    eventEntityType?: string;
    entityId: string;
    operation: string;
    payload: unknown;
    eventType: string;
    occurredAt: string;
    nodeId?: string | null;
    sessionId?: string | null;
  },
): Promise<void> {
  const recordedAt = now();
  const metadata = JSON.stringify(input.payload);
  await transaction.runAsync(
    `INSERT INTO domain_events
      (id, event_type, entity_type, entity_id, node_id, session_id, occurred_at, recorded_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(),
    input.eventType,
    input.eventEntityType ?? input.entityType,
    input.entityId,
    input.nodeId ?? null,
    input.sessionId ?? null,
    input.occurredAt,
    recordedAt,
    metadata,
  );
  await transaction.runAsync(
    `INSERT INTO change_log
      (id, entity_type, entity_id, operation, payload_json, created_at, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
    input.id,
    input.entityType,
    input.entityId,
    input.operation,
    metadata,
    recordedAt,
  );
}

export async function listCurrentSessions(db: SQLiteDatabase): Promise<TrackingSession[]> {
  return withLocalDatabaseLock(async () => {
  const rows = await db.getAllAsync<SessionRow>(
    `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
            focus_group_id, persistent_background, inactivity_reviewed_at
       FROM tracking_sessions
      WHERE status IN ('focus', 'background', 'paused')
      ORDER BY started_at DESC`,
  );
  const segments = await db.getAllAsync<SegmentRow>(
    `SELECT id, session_id, mode, started_at, ended_at
       FROM tracking_session_segments
      WHERE session_id IN (
        SELECT id FROM tracking_sessions WHERE status IN ('focus', 'background', 'paused')
      )
      ORDER BY started_at ASC`,
  );
  return attachCorrections(db, rows.map((row) => mapSession(row, segments)));
  });

}

export async function listRecentSessions(db: SQLiteDatabase): Promise<TrackingSession[]> {
  return withLocalDatabaseLock(async () => {
  const rows = await db.getAllAsync<SessionRow>(
    `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
            focus_group_id, persistent_background, inactivity_reviewed_at
       FROM tracking_sessions
      ORDER BY started_at DESC LIMIT 100`,
  );
  const segments = await db.getAllAsync<SegmentRow>(
    `SELECT id, session_id, mode, started_at, ended_at
       FROM tracking_session_segments ORDER BY started_at ASC`,
  );
  return attachCorrections(db, rows.map((row) => mapSession(row, segments)));
  });

}

type CorrectionRow = {
  id: string;
  session_id: string;
  reason: string;
  segments_json: string;
  corrected_at: string;
};

async function attachCorrections(
  db: SQLiteDatabase,
  sessions: TrackingSession[],
): Promise<TrackingSession[]> {
  if (!sessions.length) return sessions;
  const rows = await db.getAllAsync<CorrectionRow>(
    `SELECT id, session_id, reason, segments_json, corrected_at
       FROM tracking_session_corrections
      ORDER BY corrected_at DESC, id DESC`,
  );
  const corrections: TrackingCorrection[] = rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    reason: row.reason,
    segments: JSON.parse(row.segments_json) as HistoricalSegmentInput[],
    correctedAt: row.corrected_at,
  }));
  const timestamp = now();
  return sessions.map((session) => ({
    ...session,
    segments: effectiveTrackingSegments(session, corrections),
    inactivityReviewRecommended: isInactivityReviewRecommended(session, timestamp, 3600),
  }));
}

export async function listExploreAreas(db: SQLiteDatabase): Promise<ExploreArea[]> {
  return withLocalDatabaseLock(async () => {
  const areas = await db.getAllAsync<NodeRow>(
    `SELECT id, node_type, title, description, status
       FROM memory_nodes WHERE node_type = 'life_area' AND status = 'active'
      ORDER BY title COLLATE NOCASE`,
  );
  const children = await db.getAllAsync<NodeRow & { parent_id: string }>(
    `SELECT n.id, n.node_type, n.title, n.description, n.status, r.source_id AS parent_id
       FROM memory_nodes n
       JOIN memory_relationships r ON r.target_id = n.id
      WHERE r.relationship_type = 'contains'
        AND r.source_id IN (SELECT id FROM memory_nodes WHERE node_type = 'life_area')
        AND n.status = 'active'
      ORDER BY n.title COLLATE NOCASE`,
  );
  return areas.map((area) => ({
    ...area,
    activities: children.filter((child) => child.parent_id === area.id),
  }));
  });

}

export async function createNode(
  db: SQLiteDatabase,
  input: { title: string; nodeType: "life_area" | "activity"; parentId?: string },
): Promise<string> {
  const title = input.title.trim();
  if (!title) throw new Error("Give this item a title.");
  if (input.nodeType === "activity" && !input.parentId) {
    throw new Error("An activity must belong to a life area.");
  }

  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `INSERT INTO memory_nodes
        (id, node_type, title, properties_json, status, created_at, updated_at)
        VALUES (?, ?, ?, '{}', 'active', ?, ?)`,
      id,
      input.nodeType,
      title,
      timestamp,
      timestamp,
    );
    if (input.parentId) {
      await transaction.runAsync(
        `INSERT INTO memory_relationships
          (id, source_id, target_id, relationship_type, properties_json, created_at)
          VALUES (?, ?, ?, 'contains', '{}', ?)`,
        uuid(),
        input.parentId,
        id,
        timestamp,
      );
    }
    await appendChange(transaction, {
      id: uuid(),
      entityType: "node",
      entityId: id,
      operation: "create",
      payload: { id, nodeType: input.nodeType, title, parentId: input.parentId ?? null },
      eventType: "node_created",
      occurredAt: timestamp,
      nodeId: id,
    });
  });
  return id;
}

export async function startLocalSession(
  db: SQLiteDatabase,
  input: { nodeId: string; title: string; mode: "focus" | "background" },
): Promise<string> {
  const id = uuid();
  const segmentId = uuid();
  const timestamp = now();

  await withLocalTransaction(db, async (transaction) => {
    const trackingState = await transaction.getFirstAsync<{ tracking_started_at: string | null; current_focus_group_id: string | null }>(
      "SELECT tracking_started_at, current_focus_group_id FROM user_tracking_state WHERE user_id = 'local-user'",
    );
    let focusGroupId: string | null = null;
    if (input.mode === "focus" && trackingState?.current_focus_group_id) {
      const group = await transaction.getFirstAsync<{ id: string; started_at: string; ended_at: string | null }>(
        "SELECT id, started_at, ended_at FROM tracking_focus_groups WHERE id = ?",
        trackingState.current_focus_group_id,
      );
      if (group && group.ended_at === null) focusGroupId = group.id;
    }

    const session = startSession({
      id,
      nodeId: input.nodeId,
      title: input.title,
      mode: input.mode,
      at: timestamp,
      segmentId,
      focusGroupId,
    });

    await transaction.runAsync(
      `INSERT INTO tracking_sessions
        (id, node_id, title, status, started_at, current_state_since, focus_group_id, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      session.id,
      session.nodeId,
      session.title,
      session.status,
      session.startedAt,
      session.currentStateSince,
      session.focusGroupId,
      timestamp,
      timestamp,
    );
    await transaction.runAsync(
      `INSERT INTO tracking_session_segments
        (id, session_id, mode, started_at, ended_at, created_at)
        VALUES (?, ?, ?, ?, NULL, ?)`,
      segmentId,
      session.id,
      input.mode,
      timestamp,
      timestamp,
    );
    if (session.focusGroupId) {
      await transaction.runAsync(
        `INSERT INTO tracking_focus_group_memberships
          (id, focus_group_id, session_id, joined_at)
          VALUES (?, ?, ?, ?)`,
        uuid(), session.focusGroupId, session.id, timestamp,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "focus_group", eventEntityType: "focus_group",
        entityId: session.focusGroupId, operation: "transition",
        payload: { sessionIds: [session.id] }, eventType: "focus_group_members_added",
        occurredAt: timestamp, sessionId: session.id, nodeId: session.nodeId,
      });
    }
    if (!trackingState?.tracking_started_at) {
      await transaction.runAsync(
        `UPDATE user_tracking_state
            SET tracking_started_at = ?, revision = revision + 1, updated_at = ?
          WHERE user_id = 'local-user'`,
        timestamp,
        timestamp,
      );
    }
    await appendChange(transaction, {
      id: uuid(),
      entityType: "tracking_session",
      eventEntityType: "session",
      entityId: session.id,
      operation: "transition",
      payload: session,
      eventType: "session_started",
      occurredAt: timestamp,
      nodeId: session.nodeId,
      sessionId: session.id,
    });
  });
  return id;
}

export async function transitionLocalSession(
  db: SQLiteDatabase,
  sessionId: string,
  transition: TrackingTransition,
): Promise<void> {
  const timestamp = new Date(transition.at).toISOString();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<SessionRow>(
      `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
              focus_group_id, persistent_background, inactivity_reviewed_at
         FROM tracking_sessions WHERE id = ?`,
      sessionId,
    );
    if (!row) throw new Error("Tracking session not found.");
    const segmentRows = await transaction.getAllAsync<SegmentRow>(
      `SELECT id, session_id, mode, started_at, ended_at
         FROM tracking_session_segments WHERE session_id = ? ORDER BY started_at ASC`,
      sessionId,
    );
    const current = mapSession(row, segmentRows);
    const nextSegmentId = transition.action === "resume" || transition.action === "set-mode"
      ? uuid()
      : undefined;
    const next = transitionSession(current, transition, nextSegmentId);

    for (const segment of next.segments) {
      await transaction.runAsync(
        `INSERT INTO tracking_session_segments
          (id, session_id, mode, started_at, ended_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET ended_at = excluded.ended_at`,
        segment.id,
        segment.sessionId,
        segment.mode,
        segment.startedAt,
        segment.endedAt,
        timestamp,
      );
    }

    if (current.focusGroupId && !next.focusGroupId) {
      await transaction.runAsync(
        `UPDATE tracking_focus_group_memberships
            SET left_at = ?
          WHERE session_id = ? AND left_at IS NULL`,
        timestamp,
        sessionId,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "focus_group", eventEntityType: "focus_group",
        entityId: current.focusGroupId, operation: "transition",
        payload: { sessionIds: [sessionId] }, eventType: "focus_group_members_removed",
        occurredAt: timestamp, sessionId, nodeId: current.nodeId,
      });
    }

    await transaction.runAsync(
      `UPDATE tracking_sessions
          SET status = ?, ended_at = ?, current_state_since = ?, focus_group_id = ?,
              inactivity_reviewed_at = NULL, revision = revision + 1, updated_at = ?
        WHERE id = ?`,
      next.status,
      next.endedAt,
      next.currentStateSince,
      next.focusGroupId,
      timestamp,
      sessionId,
    );

    const eventType = {
      pause: "session_paused",
      resume: "session_resumed",
      "set-mode": "session_mode_changed",
      complete: "session_completed",
      stop: "session_stopped",
    }[transition.action];
    await appendChange(transaction, {
      id: uuid(),
      entityType: "tracking_session",
      eventEntityType: "session",
      entityId: sessionId,
      operation: "transition",
      payload: { transition, session: next },
      eventType,
      occurredAt: timestamp,
      nodeId: next.nodeId,
      sessionId,
    });
  });
}

export async function createInboxItem(db: SQLiteDatabase, title: string): Promise<void> {
  const clean = title.trim();
  if (!clean) return;
  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `INSERT INTO inbox_items (id, title, status, created_at, updated_at)
        VALUES (?, ?, 'open', ?, ?)`,
      id,
      clean,
      timestamp,
      timestamp,
    );
    await appendChange(transaction, {
      id: uuid(),
      entityType: "inbox_item",
      entityId: id,
      operation: "create",
      payload: { id, title: clean },
      eventType: "inbox_item_captured",
      occurredAt: timestamp,
    });
  });
}

export async function listInboxItems(
  db: SQLiteDatabase,
): Promise<Array<{ id: string; title: string; created_at: string }>> {
  return withLocalDatabaseLock(async () => {
    return db.getAllAsync<{ id: string; title: string; created_at: string }>(
      `SELECT id, title, created_at FROM inbox_items
        WHERE status = 'open' ORDER BY created_at DESC LIMIT 100`,
    );
  });
}

export async function reviewLocalSession(
  db: SQLiteDatabase,
  sessionId: string,
  at: string,
  thresholdSeconds = 3600,
): Promise<void> {
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<SessionRow>(
      `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
              focus_group_id, persistent_background, inactivity_reviewed_at
         FROM tracking_sessions WHERE id = ?`,
      sessionId,
    );
    if (!row) throw new Error('Tracking session not found.');
    const segmentRows = await transaction.getAllAsync<SegmentRow>(
      `SELECT id, session_id, mode, started_at, ended_at
         FROM tracking_session_segments WHERE session_id = ? ORDER BY started_at ASC`,
      sessionId,
    );
    const reviewed = acknowledgeInactivityReview(mapSession(row, segmentRows), at, thresholdSeconds);
    await transaction.runAsync(
      `UPDATE tracking_sessions
          SET inactivity_reviewed_at = ?, revision = revision + 1, updated_at = ?
        WHERE id = ?`,
      reviewed.inactivityReviewedAt ?? null, at, sessionId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: 'tracking_session', eventEntityType: 'session', entityId: sessionId, operation: 'transition',
      payload: { sessionId, inactivityReviewedAt: reviewed.inactivityReviewedAt },
      eventType: 'session_inactivity_reviewed', occurredAt: at, nodeId: reviewed.nodeId, sessionId,
    });
  });
}

export async function correctLocalSession(
  db: SQLiteDatabase,
  sessionId: string,
  reason: string,
  correctedSegments: readonly HistoricalSegmentInput[],
  correctedAt = now(),
): Promise<void> {
  const correctionId = uuid();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<SessionRow>(
      `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
              focus_group_id, persistent_background, inactivity_reviewed_at
         FROM tracking_sessions WHERE id = ?`,
      sessionId,
    );
    if (!row) throw new Error('Tracking session not found.');
    const segmentRows = await transaction.getAllAsync<SegmentRow>(
      `SELECT id, session_id, mode, started_at, ended_at
         FROM tracking_session_segments WHERE session_id = ? ORDER BY started_at ASC`,
      sessionId,
    );
    const result = applyHistoricalCorrection(
      mapSession(row, segmentRows), correctedSegments, reason, correctedAt, correctionId,
    );
    for (const segment of result.session.segments) {
      await transaction.runAsync(
        `INSERT INTO tracking_session_segments
          (id, session_id, mode, started_at, ended_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET ended_at = excluded.ended_at`,
        segment.id, segment.sessionId, segment.mode, segment.startedAt, segment.endedAt, correctedAt,
      );
    }
    await transaction.runAsync(
      "UPDATE tracking_focus_group_memberships SET left_at = ? WHERE session_id = ? AND left_at IS NULL",
      correctedAt,
      sessionId,
    );
    await transaction.runAsync(
      `UPDATE tracking_sessions
          SET started_at = ?, status = ?, ended_at = ?, current_state_since = ?,
              focus_group_id = NULL, inactivity_reviewed_at = NULL,
              revision = revision + 1, updated_at = ?
        WHERE id = ?`,
      result.session.startedAt, result.session.status, result.session.endedAt,
      result.session.currentStateSince, correctedAt, sessionId,
    );
    await transaction.runAsync(
      `INSERT INTO tracking_session_corrections
        (id, session_id, reason, segments_json, corrected_at)
        VALUES (?, ?, ?, ?, ?)`,
      result.correction.id, result.correction.sessionId, result.correction.reason,
      JSON.stringify(result.correction.segments), result.correction.correctedAt,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: 'tracking_session', eventEntityType: 'session', entityId: sessionId, operation: 'correction',
      payload: { ...result.correction, previousFocusGroupId: row.focus_group_id }, eventType: 'session_corrected',
      occurredAt: result.correction.correctedAt, nodeId: result.session.nodeId, sessionId,
    });
  });
}

export async function getCurrentFocusGroup(db: SQLiteDatabase): Promise<TrackingFocusGroup | null> {
  return withLocalDatabaseLock(async () => {
  const state = await db.getFirstAsync<{ current_focus_group_id: string | null }>(
    "SELECT current_focus_group_id FROM user_tracking_state WHERE user_id = 'local-user'",
  );
  if (!state?.current_focus_group_id) return null;
  const group = await db.getFirstAsync<{ id: string; title: string | null; started_at: string; ended_at: string | null }>(
    "SELECT id, title, started_at, ended_at FROM tracking_focus_groups WHERE id = ?",
    state.current_focus_group_id,
  );
  if (!group || group.ended_at !== null) return null;
  const memberships = await db.getAllAsync<{ session_id: string }>(
    "SELECT session_id FROM tracking_focus_group_memberships WHERE focus_group_id = ? AND left_at IS NULL ORDER BY joined_at ASC",
    group.id,
  );
  return { id: group.id, title: group.title, status: 'open', startedAt: group.started_at, endedAt: null, sessionIds: memberships.map((item) => item.session_id) };
  });

}

export async function createLocalFocusGroup(db: SQLiteDatabase, title?: string | null): Promise<string> {
  const clean = title?.trim() || null;
  if (clean && clean.length > 160) throw new Error('Focus group titles are limited to 160 characters.');
  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      "INSERT INTO tracking_focus_groups (id, title, started_at, created_at) VALUES (?, ?, ?, ?)",
      id, clean, timestamp, timestamp,
    );
    await transaction.runAsync(
      "UPDATE user_tracking_state SET current_focus_group_id = ?, revision = revision + 1, updated_at = ? WHERE user_id = 'local-user'",
      id, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: 'focus_group', eventEntityType: 'focus_group', entityId: id,
      operation: 'create', payload: { id, title: clean }, eventType: 'focus_group_created', occurredAt: timestamp,
    });
  });
  return id;
}

export async function closeLocalFocusGroup(db: SQLiteDatabase, groupId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const group = await transaction.getFirstAsync<{ id: string; started_at: string; ended_at: string | null }>(
      "SELECT id, started_at, ended_at FROM tracking_focus_groups WHERE id = ?", groupId,
    );
    if (!group || group.ended_at !== null) throw new Error('Open focus group not found.');
    const memberships = await transaction.getAllAsync<{ session_id: string; joined_at: string }>(
      "SELECT session_id, joined_at FROM tracking_focus_group_memberships WHERE focus_group_id = ? AND left_at IS NULL",
      groupId,
    );
    for (const membership of memberships) {
      await transaction.runAsync(
        "UPDATE tracking_focus_group_memberships SET left_at = ? WHERE focus_group_id = ? AND session_id = ? AND left_at IS NULL",
        timestamp, groupId, membership.session_id,
      );
      await transaction.runAsync(
        "UPDATE tracking_sessions SET focus_group_id = NULL, revision = revision + 1, updated_at = ? WHERE id = ? AND focus_group_id = ?",
        timestamp, membership.session_id, groupId,
      );
    }
    await transaction.runAsync("UPDATE tracking_focus_groups SET ended_at = ? WHERE id = ?", timestamp, groupId);
    await transaction.runAsync(
      "UPDATE user_tracking_state SET current_focus_group_id = NULL, revision = revision + 1, updated_at = ? WHERE user_id = 'local-user' AND current_focus_group_id = ?",
      timestamp, groupId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: 'focus_group', eventEntityType: 'focus_group', entityId: groupId,
      operation: 'transition', payload: { groupId, endedAt: timestamp, sessionIds: memberships.map((item) => item.session_id) },
      eventType: 'focus_group_closed', occurredAt: timestamp,
    });
  });
}

export async function getTodayTrackingMetrics(db: SQLiteDatabase): Promise<TrackingMetrics> {
  return withLocalDatabaseLock(async () => {
    const current = new Date();
    const from = new Date(current.getFullYear(), current.getMonth(), current.getDate()).toISOString();
    const to = current.toISOString();
    const state = await db.getFirstAsync<{ tracking_started_at: string | null }>(
      "SELECT tracking_started_at FROM user_tracking_state WHERE user_id = 'local-user'",
    );
    const sessionRows = await db.getAllAsync<SessionRow>(
      "SELECT id, node_id, title, status, started_at, ended_at, current_state_since, focus_group_id, persistent_background, inactivity_reviewed_at FROM tracking_sessions",
    );
    const segmentRows = await db.getAllAsync<SegmentRow>(
      "SELECT id, session_id, mode, started_at, ended_at FROM tracking_session_segments ORDER BY started_at ASC",
    );
    const sessions = await attachCorrections(db, sessionRows.map((row) => mapSession(row, segmentRows)));
    const segments = sessions.flatMap((session) => session.segments);
    return calculateTrackingMetrics(segments, {
      from, to, trackingStartedAt: state?.tracking_started_at ?? null,
    });
  });
}
