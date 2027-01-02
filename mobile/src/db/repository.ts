import type { SQLiteDatabase } from "expo-sqlite";
import { randomUUID } from "expo-crypto";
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
  validateSchedule,
  assertSchedulableNode,
  materializeOccurrences,
  occurrenceDates,
  markOverdue,
  transitionOccurrenceStatus,
  makeRescheduledOccurrence,
  type ScheduleInput,
  type NormalizedSchedule,
  type RecurrenceRule,
  type TaskOccurrence,
  type OccurrenceStatus,
  allowedParentTypes,
  canContain,
  isHierarchyEdgeType,
  requiresParent,
} from "@perosna/domain";
import { typeName } from "../labels";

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
  lastActivityAt: string | null;
  sessionCount: number;
}

function uuid(): string {
  return randomUUID();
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

export async function withLocalTransaction<T>(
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

/** Each session's segments, so a long history is not searched once for every session. */
function segmentsBySession(segments: SegmentRow[]): Map<string, SegmentRow[]> {
  const found = new Map<string, SegmentRow[]>();
  for (const segment of segments) {
    const list = found.get(segment.session_id);
    if (list) list.push(segment);
    else found.set(segment.session_id, [segment]);
  }
  return found;
}

function mapSession(row: SessionRow, segments: Map<string, SegmentRow[]>): TrackingSession {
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
    segments: (segments.get(row.id) ?? [])
      .map((segment): TrackingSegment => ({
        id: segment.id,
        sessionId: segment.session_id,
        mode: segment.mode,
        startedAt: segment.started_at,
        endedAt: segment.ended_at,
      })),
  };
}

export async function appendChange(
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
      (id, event_type, entity_type, entity_id, node_id, session_id, occurred_at, recorded_at, metadata_json, idempotency_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.id,
    input.eventType,
    input.eventEntityType ?? input.entityType,
    input.entityId,
    input.nodeId ?? null,
    input.sessionId ?? null,
    input.occurredAt,
    recordedAt,
    metadata,
    input.id,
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

export interface LocalDomainEvent {
  id: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  node_id: string | null;
  session_id: string | null;
  occurred_at: string;
  recorded_at: string;
  metadata_json: string;
}

export async function listDomainEvents(
  db: SQLiteDatabase,
  from: string,
  to: string,
  nodeId?: string,
): Promise<LocalDomainEvent[]> {
  return withLocalDatabaseLock(async () => db.getAllAsync(
    `SELECT id, event_type, entity_type, entity_id, node_id, session_id,
            occurred_at, recorded_at, metadata_json
       FROM domain_events
      WHERE occurred_at >= ? AND occurred_at < ?
        AND (? IS NULL OR node_id = ?)
      ORDER BY occurred_at ASC, id ASC
      LIMIT 500`,
    from, to, nodeId ?? null, nodeId ?? null,
  ));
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
  const bySession = segmentsBySession(segments);
  return attachCorrections(db, rows.map((row) => mapSession(row, bySession)));
  });

}

export async function listRecentSessions(db: SQLiteDatabase, nodeId?: string): Promise<TrackingSession[]> {
  return withLocalDatabaseLock(async () => {
  const rows = await db.getAllAsync<SessionRow>(
    `SELECT id, node_id, title, status, started_at, ended_at, current_state_since,
            focus_group_id, persistent_background, inactivity_reviewed_at
       FROM tracking_sessions
      WHERE (? IS NULL OR node_id = ?)
      ORDER BY started_at DESC LIMIT 100`,
    nodeId ?? null, nodeId ?? null,
  );
  const segments = await db.getAllAsync<SegmentRow>(
    `SELECT id, session_id, mode, started_at, ended_at
       FROM tracking_session_segments
      WHERE session_id IN (
        SELECT id FROM tracking_sessions WHERE (? IS NULL OR node_id = ?)
      )
      ORDER BY started_at ASC`,
    nodeId ?? null, nodeId ?? null,
  );
  const bySession = segmentsBySession(segments);
  return attachCorrections(db, rows.map((row) => mapSession(row, bySession)));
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
  const threshold = await readInactivityThreshold(db);
  const bySession = new Map<string, TrackingCorrection[]>();
  for (const item of corrections) {
    const list = bySession.get(item.sessionId);
    if (list) list.push(item);
    else bySession.set(item.sessionId, [item]);
  }
  return sessions.map((session) => ({
    ...session,
    segments: effectiveTrackingSegments(session, bySession.get(session.id) ?? []),
    inactivityReviewRecommended: isInactivityReviewRecommended(session, timestamp, threshold),
  }));
}

export async function listExploreAreas(db: SQLiteDatabase): Promise<ExploreArea[]> {
  return withLocalDatabaseLock(async () => {
  const areas = await db.getAllAsync<NodeRow & { last_activity_at: string | null; session_count: number }>(
    `WITH RECURSIVE area_descendants(area_id, node_id) AS (
       SELECT id, id FROM memory_nodes
        WHERE node_type = 'life_area' AND status = 'active'
       UNION
       SELECT d.area_id, r.child_id
         FROM area_descendants d
         JOIN memory_hierarchy_edges r ON r.parent_id = d.node_id
         JOIN memory_nodes child ON child.id = r.child_id AND child.status = 'active'
     ),
     area_usage AS (
       SELECT d.area_id,
              MAX(e.occurred_at) AS last_activity_at,
              COUNT(DISTINCT s.id) AS session_count
         FROM area_descendants d
         LEFT JOIN domain_events e
           ON (e.node_id = d.node_id OR e.entity_id = d.node_id)
          AND e.event_type NOT IN (
            'node_created', 'node_updated', 'node_archived', 'node_restored',
            'relationship_created', 'relationship_deleted', 'relationship_updated'
          )
         LEFT JOIN tracking_sessions s ON s.node_id = d.node_id
        GROUP BY d.area_id
     )
     SELECT a.id, a.node_type, a.title, a.description, a.status,
            u.last_activity_at, COALESCE(u.session_count, 0) AS session_count
       FROM memory_nodes a
       LEFT JOIN area_usage u ON u.area_id = a.id
      WHERE a.node_type = 'life_area' AND a.status = 'active'
      ORDER BY (u.last_activity_at IS NULL) ASC,
               u.last_activity_at DESC, u.session_count DESC,
               a.title COLLATE NOCASE`,
  );
  const children = await db.getAllAsync<NodeRow & { parent_id: string }>(
    `SELECT n.id, n.node_type, n.title, n.description, n.status, r.parent_id
       FROM memory_nodes n
       JOIN memory_hierarchy_edges r ON r.child_id = n.id
      WHERE r.parent_id IN (SELECT id FROM memory_nodes WHERE node_type = 'life_area')
        AND n.status = 'active'
      ORDER BY n.title COLLATE NOCASE`,
  );
  return areas.map((area) => ({
    id: area.id,
    node_type: area.node_type,
    title: area.title,
    description: area.description,
    status: area.status,
    lastActivityAt: area.last_activity_at,
    sessionCount: area.session_count,
    activities: children.filter((child) => child.parent_id === area.id),
  }));
  });

}

async function assertValidParent(
  transaction: SQLiteDatabase,
  child: { id: string; nodeType: string },
  parentId: string,
  ignoreEdgeId = "",
): Promise<void> {
  if (parentId === child.id) throw new Error("An item cannot be its own parent.");
  const parent = await transaction.getFirstAsync<{ node_type: string; status: string }>(
    "SELECT node_type, status FROM memory_nodes WHERE id = ?", parentId,
  );
  if (!parent) throw new Error("That parent item no longer exists.");
  if (parent.status !== "active") throw new Error("Only active items can contain new items.");
  if (!canContain(parent.node_type, child.nodeType)) {
    const allowed = allowedParentTypes(child.nodeType).map(typeName);
    throw new Error(allowed.length
      ? `This item can only be placed under: ${allowed.join(", ")}.`
      : "A domain cannot have a parent.");
  }
  const cycle = await transaction.getFirstAsync<{ id: string }>(
    `WITH RECURSIVE ancestors(id) AS (
       SELECT ?
       UNION
       SELECT e.parent_id FROM memory_hierarchy_edges e
         JOIN ancestors a ON e.child_id = a.id WHERE e.id <> ?
     )
     SELECT id FROM ancestors WHERE id = ?`,
    parentId, ignoreEdgeId, child.id,
  );
  if (cycle) throw new Error("An item cannot be placed inside one of its own descendants.");
}

async function assertNoParent(transaction: SQLiteDatabase, childId: string, ignoreEdgeId = ""): Promise<void> {
  const existing = await transaction.getFirstAsync<{ id: string }>(
    "SELECT id FROM memory_hierarchy_edges WHERE child_id = ? AND id <> ?", childId, ignoreEdgeId,
  );
  if (existing) throw new Error("This item already has a parent. Move it instead.");
}

/** Moves an item to a new primary parent, or removes its parent. Cross-links are untouched. */
export async function moveNode(db: SQLiteDatabase, nodeId: string, parentId: string | null): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const node = await transaction.getFirstAsync<{ node_type: string; status: string }>(
      "SELECT node_type, status FROM memory_nodes WHERE id = ?", nodeId,
    );
    if (!node || node.status !== "active") throw new Error("Active item not found.");
    const current = await transaction.getAllAsync<{ id: string; parent_id: string }>(
      "SELECT id, parent_id FROM memory_hierarchy_edges WHERE child_id = ?", nodeId,
    );
    if (current.length === 1 && current[0]!.parent_id === parentId) return;
    if (!parentId && !current.length) return;
    if (!parentId && requiresParent(node.node_type)) throw new Error("Choose where this belongs.");
    if (parentId) await assertValidParent(transaction, { id: nodeId, nodeType: node.node_type }, parentId);

    for (const edge of current) {
      await transaction.runAsync("DELETE FROM memory_relationships WHERE id = ?", edge.id);
      await appendChange(transaction, {
        id: uuid(), entityType: "relationship", entityId: edge.id, operation: "delete",
        payload: { id: edge.id, sourceId: edge.parent_id, targetId: nodeId, relationshipType: "contains" },
        eventType: "relationship_deleted", occurredAt: timestamp, nodeId,
      });
    }
    if (parentId) {
      const edgeId = uuid();
      await transaction.runAsync(
        `INSERT INTO memory_relationships
          (id, source_id, target_id, relationship_type, properties_json, created_at)
          VALUES (?, ?, ?, 'contains', '{}', ?)`,
        edgeId, parentId, nodeId, timestamp,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "relationship", entityId: edgeId, operation: "create",
        payload: { id: edgeId, sourceId: parentId, targetId: nodeId, relationshipType: "contains" },
        eventType: "relationship_created", occurredAt: timestamp, nodeId,
      });
    }
  });
}

/** Active items that may legally become the parent of the given (new or existing) item. */
export async function listParentCandidates(
  db: SQLiteDatabase,
  childType: string,
  childId?: string,
): Promise<Array<{ id: string; title: string; node_type: string }>> {
  const types = allowedParentTypes(childType);
  if (!types.length) return [];
  return withLocalDatabaseLock(async () => db.getAllAsync<{ id: string; title: string; node_type: string }>(
    `WITH RECURSIVE excluded(id) AS (
       SELECT ?
       UNION
       SELECT e.child_id FROM memory_hierarchy_edges e JOIN excluded x ON e.parent_id = x.id
     )
     SELECT id, title, node_type FROM memory_nodes
      WHERE status = 'active' AND node_type IN (${types.map(() => "?").join(",")})
        AND id NOT IN (SELECT id FROM excluded)
      ORDER BY title COLLATE NOCASE`,
    childId ?? "", ...types,
  ));
}

export interface HierarchyItem { id: string; title: string; node_type: string; status: string; child_count: number; }

const HIERARCHY_ITEM_COLUMNS = `n.id, n.title, n.node_type, n.status,
  (SELECT COUNT(*) FROM memory_hierarchy_edges c WHERE c.parent_id = n.id) AS child_count`;
const escapeLike = (value: string) => `%${value.trim().replace(/[\\%_]/g, "\\$&")}%`;

/** Ancestors from the root down. Stops rather than guessing if legacy data has several parents or a loop. */
export async function getBreadcrumbs(db: SQLiteDatabase, nodeId: string): Promise<Array<{ id: string; title: string }>> {
  return withLocalDatabaseLock(async () => {
    const trail: Array<{ id: string; title: string }> = [];
    const seen = new Set([nodeId]);
    let current = nodeId;
    for (;;) {
      const parents = await db.getAllAsync<{ id: string; title: string }>(
        `SELECT n.id, n.title FROM memory_hierarchy_edges e
           JOIN memory_nodes n ON n.id = e.parent_id WHERE e.child_id = ?`,
        current,
      );
      const parent = parents.length === 1 ? parents[0]! : null;
      if (!parent || seen.has(parent.id)) return trail;
      seen.add(parent.id);
      trail.unshift({ id: parent.id, title: parent.title });
      current = parent.id;
    }
  });
}

export async function listChildren(
  db: SQLiteDatabase,
  parentId: string,
  options: { includeArchived?: boolean; query?: string; limit?: number } = {},
): Promise<{ items: HierarchyItem[]; hasMore: boolean }> {
  const limit = options.limit ?? 50;
  const rows = await withLocalDatabaseLock(async () => db.getAllAsync<HierarchyItem>(
    `SELECT ${HIERARCHY_ITEM_COLUMNS} FROM memory_hierarchy_edges e
       JOIN memory_nodes n ON n.id = e.child_id
      WHERE e.parent_id = ? AND n.status IN ('active', 'archived') AND (? = 1 OR n.status = 'active') AND n.title LIKE ? ESCAPE '\\'
      ORDER BY n.status = 'archived', n.title COLLATE NOCASE, n.id LIMIT ?`,
    parentId, options.includeArchived ? 1 : 0, escapeLike(options.query ?? ""), limit + 1,
  ));
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** Subjects, activities, tasks and similar that have not been placed anywhere yet. */
export async function listUnfiled(db: SQLiteDatabase, limit = 50): Promise<{ items: HierarchyItem[]; hasMore: boolean }> {
  const rows = await withLocalDatabaseLock(async () => db.getAllAsync<HierarchyItem>(
    `SELECT ${HIERARCHY_ITEM_COLUMNS} FROM memory_nodes n
      WHERE n.status = 'active'
        AND n.node_type IN ('subject', 'pursuit', 'project', 'activity', 'task', 'action', 'topic', 'chapter')
        AND NOT EXISTS (SELECT 1 FROM memory_hierarchy_edges e WHERE e.child_id = n.id)
      ORDER BY n.title COLLATE NOCASE, n.id LIMIT ?`,
    limit + 1,
  ));
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** Local search optionally constrained to a hierarchy node and all of its descendants. */
export async function searchLocalNodes(
  db: SQLiteDatabase,
  query: string,
  options: { includeArchived?: boolean; scopeNodeId?: string | null; nodeTypes?: string[]; limit?: number; offset?: number } = {},
): Promise<Array<{
  id: string; node_type: string; title: string; description: string | null;
  status: string; created_at: string; updated_at: string;
}>> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const nodeTypes = [...new Set((options.nodeTypes ?? []).filter((type) => typeof type === "string" && type.trim()))];
  const typeClause = nodeTypes.length ? ` AND n.node_type IN (${nodeTypes.map(() => "?").join(", ")})` : "";
  return withLocalDatabaseLock(async () => db.getAllAsync(
    `WITH RECURSIVE scope(id) AS (
       SELECT id FROM memory_nodes WHERE id = ?
       UNION
       SELECT e.child_id FROM memory_hierarchy_edges e JOIN scope s ON e.parent_id = s.id
     )
     SELECT n.id, n.node_type, n.title, n.description, n.status, n.created_at, n.updated_at
       FROM memory_nodes n
      WHERE (instr(lower(n.title), ?) > 0
             OR instr(lower(COALESCE(n.description, '')), ?) > 0
             OR instr(lower(CASE WHEN json_valid(n.properties_json) THEN json_remove(n.properties_json, '$.richBody') ELSE n.properties_json END), ?) > 0)
        AND ((? = 0 AND n.status = 'active') OR (? = 1 AND n.status IN ('active', 'archived')))
        AND (? IS NULL OR n.id IN (SELECT id FROM scope))${typeClause}
      ORDER BY CASE WHEN instr(lower(n.title), ?) > 0 THEN 0 ELSE 1 END,
               n.updated_at DESC, n.title COLLATE NOCASE
      LIMIT ? OFFSET ?`,
    options.scopeNodeId ?? null, needle, needle, needle,
    options.includeArchived ? 1 : 0, options.includeArchived ? 1 : 0, options.scopeNodeId ?? null, ...nodeTypes, needle, limit, offset,
  ));
}

export interface LocalMilestone {
  id: string;
  title: string;
  eventDate: string;
  eventLocation: string | null;
  status: "planned" | "achieved" | "celebrated" | "cancelled";
}

export async function listLocalMilestones(db: SQLiteDatabase): Promise<LocalMilestone[]> {
  const rows = await withLocalDatabaseLock(() => db.getAllAsync<{
    id: string; title: string; properties_json: string;
  }>(
    "SELECT id, title, properties_json FROM memory_nodes WHERE status = 'active' AND node_type IN ('event', 'moment')",
  ));
  const milestones: LocalMilestone[] = [];
  for (const row of rows) {
    let properties: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(row.properties_json || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) properties = parsed as Record<string, unknown>;
    } catch { continue; }
    const eventDate = typeof properties.eventDate === "string" ? properties.eventDate : "";
    const parsedDate = new Date(`${eventDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== eventDate) continue;
    const storedStatus = properties.milestoneStatus;
    const status = storedStatus === "achieved" || storedStatus === "celebrated" || storedStatus === "cancelled"
      ? storedStatus : "planned";
    milestones.push({
      id: row.id, title: row.title, eventDate,
      eventLocation: typeof properties.eventLocation === "string" ? properties.eventLocation : null,
      status,
    });
  }
  return milestones.sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.title.localeCompare(b.title));
}

export interface LocalWorkspaceNode {
  id: string;
  node_type: string;
  title: string;
  description: string | null;
  status: string;
  updated_at: string;
  properties_json: string;
}

export async function listWorkspaceNodes(
  db: SQLiteDatabase,
  nodeTypes: string[],
  options: { query?: string; limit?: number; offset?: number } = {},
): Promise<{ items: LocalWorkspaceNode[]; hasMore: boolean }> {
  const types = [...new Set(nodeTypes.filter((type) => typeof type === "string" && type.trim()))];
  if (!types.length) return { items: [], hasMore: false };
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 100), 300));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const term = (options.query ?? "").trim().toLocaleLowerCase();
  const placeholders = types.map(() => "?").join(", ");
  const rows = await withLocalDatabaseLock(() => db.getAllAsync<LocalWorkspaceNode>(
    `SELECT id, node_type, title, description, status, updated_at, properties_json
       FROM memory_nodes
      WHERE node_type IN (${placeholders})
        AND status IN ('active', 'archived')
        AND (? = '' OR instr(lower(title), ?) > 0
             OR instr(lower(COALESCE(description, '')), ?) > 0
             OR instr(lower(properties_json), ?) > 0)
      ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, updated_at DESC, title COLLATE NOCASE
      LIMIT ? OFFSET ?`,
    ...types, term, term, term, term, limit + 1, offset,
  ));
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

/** Library listing with each item's parent, filtered and continued on demand. */
export async function listLibraryNodes(
  db: SQLiteDatabase,
  options: { nodeType?: string; status?: "active" | "archived"; query?: string; limit?: number } = {},
): Promise<{ items: Array<HierarchyItem & { description: string | null; parent_title: string | null }>; hasMore: boolean }> {
  const limit = options.limit ?? 50;
  const type = options.nodeType ?? null;
  const rows = await withLocalDatabaseLock(async () => db.getAllAsync<HierarchyItem & { description: string | null; parent_title: string | null }>(
    `SELECT ${HIERARCHY_ITEM_COLUMNS}, n.description,
        (SELECT p.title FROM memory_hierarchy_edges e JOIN memory_nodes p ON p.id = e.parent_id
          WHERE e.child_id = n.id LIMIT 1) AS parent_title
       FROM memory_nodes n
      WHERE n.status IN ('active', 'archived') AND (? IS NULL OR n.node_type = ?) AND (n.status = 'archived') = ? AND n.title LIKE ? ESCAPE '\\'
      ORDER BY n.updated_at DESC, n.title COLLATE NOCASE, n.id LIMIT ?`,
    type, type, options.status === "archived" ? 1 : 0, escapeLike(options.query ?? ""), limit + 1,
  ));
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

export async function createNode(
  db: SQLiteDatabase,
  input: { title: string; nodeType: string; parentId?: string; description?: string | null; properties?: Record<string, string> },
): Promise<string> {
  const title = input.title.trim();
  const nodeType = input.nodeType.trim().toLowerCase();
  if (!title) throw new Error("Give this item a title.");
  if (!nodeType) throw new Error("Choose an item type.");
  if (requiresParent(nodeType) && !input.parentId) {
    throw new Error("Choose where this belongs.");
  }

  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    if (input.parentId) await assertValidParent(transaction, { id, nodeType }, input.parentId);
    await transaction.runAsync(
      `INSERT INTO memory_nodes
        (id, node_type, title, description, properties_json, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      id,
      nodeType,
      title,
      input.description?.trim() || null,
      JSON.stringify(input.properties ?? {}),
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
      payload: { id, nodeType, title, description: input.description?.trim() || null, parentId: input.parentId ?? null, ...(input.properties ? { properties: input.properties } : {}) },
      eventType: "node_created",
      occurredAt: timestamp,
      nodeId: id,
    });
  });
  return id;
}

export async function updateNode(
  db: SQLiteDatabase,
  nodeId: string,
  changes: {
    title: string;
    description?: string | null;
    reentryNote?: string | null;
    nextStep?: string | null;
    checkpoint?: string | null;
    resourceUrl?: string | null;
    source?: string | null;
    creator?: string | null;
    personRole?: string | null;
    personContext?: string | null;
    preferredContact?: string | null;
    lastContactDate?: string | null;
    followUpDate?: string | null;
    eventDate?: string | null;
    dueDate?: string | null;
    taskPriority?: "low" | "normal" | "high" | "urgent" | null;
    estimatedMinutes?: number | null;
    assignedPersonId?: string | null;
    milestoneStatus?: "planned" | "achieved" | "celebrated" | "cancelled" | null;
    milestoneReflection?: string | null;
    eventLocation?: string | null;
    placeAddress?: string | null;
    noteDate?: string | null;
    richBody?: string | null;
  },
): Promise<void> {
  const title = changes.title.trim();
  if (!title) throw new Error("A node title cannot be blank.");
  if (changes.dueDate && changes.dueDate.trim()) {
    const date = changes.dueDate.trim();
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error("Due date must be a valid calendar date in YYYY-MM-DD format.");
    }
  }
  for (const [label, value] of [["Last contact date", changes.lastContactDate], ["Follow-up date", changes.followUpDate]] as const) {
    if (!value || !value.trim()) continue;
    const date = value.trim();
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error(`${label} must be a valid calendar date in YYYY-MM-DD format.`);
    }
  }
  if (changes.taskPriority !== undefined && changes.taskPriority !== null
    && !["low", "normal", "high", "urgent"].includes(changes.taskPriority)) {
    throw new Error("Task priority must be low, normal, high, or urgent.");
  }
  if (changes.estimatedMinutes !== undefined && changes.estimatedMinutes !== null
    && (!Number.isInteger(changes.estimatedMinutes) || changes.estimatedMinutes < 0 || changes.estimatedMinutes > 10080)) {
    throw new Error("Estimated duration must be a whole number between 0 and 10,080 minutes.");
  }
  if (changes.milestoneStatus !== undefined && changes.milestoneStatus !== null
    && !["planned", "achieved", "celebrated", "cancelled"].includes(changes.milestoneStatus)) {
    throw new Error("Milestone status must be planned, achieved, celebrated, or cancelled.");
  }
  if (changes.eventDate && changes.eventDate.trim()) {
    const date = changes.eventDate.trim();
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error("Event date must be a valid calendar date in YYYY-MM-DD format.");
    }
  }
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const current = await transaction.getFirstAsync<{
      id: string; node_type: string; title: string; description: string | null; properties_json: string;
    }>(
      "SELECT id, node_type, title, description, properties_json FROM memory_nodes WHERE id = ? AND status = 'active'",
      nodeId,
    );
    if (!current) throw new Error("Active node not found.");
    let properties: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(current.properties_json || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) properties = parsed as Record<string, unknown>;
    } catch {
      throw new Error("This item's stored properties are invalid; refusing to overwrite them.");
    }
    if (changes.assignedPersonId?.trim()) {
      const assignee = await transaction.getFirstAsync<{ id: string }>(
        "SELECT id FROM memory_nodes WHERE id = ? AND node_type = 'person' AND status = 'active'",
        changes.assignedPersonId.trim(),
      );
      if (!assignee) throw new Error("Choose an active person for task assignment.");
    }
    const description = changes.description === undefined ? current.description : changes.description?.trim() || null;
    const optionalProperties: Record<string, string | null | undefined> = {
      reentryNote: changes.reentryNote, nextStep: changes.nextStep, checkpoint: changes.checkpoint, noteDate: changes.noteDate, richBody: changes.richBody,
    };
    for (const [key, value] of Object.entries(optionalProperties)) {
      if (value === undefined) continue;
      const normalized = value?.trim() || null;
      if (normalized) properties[key] = normalized;
      else delete properties[key];
    }
    const metadata: Record<string, string | null | undefined> = {
      resourceUrl: changes.resourceUrl, source: changes.source, creator: changes.creator,
      personRole: changes.personRole, personContext: changes.personContext, preferredContact: changes.preferredContact,
      lastContactDate: changes.lastContactDate, followUpDate: changes.followUpDate,
      eventDate: changes.eventDate, dueDate: changes.dueDate, taskPriority: changes.taskPriority,
      estimatedMinutes: changes.estimatedMinutes === undefined ? undefined : changes.estimatedMinutes === null ? null : String(changes.estimatedMinutes),
      assignedPersonId: changes.assignedPersonId, milestoneStatus: changes.milestoneStatus, milestoneReflection: changes.milestoneReflection, eventLocation: changes.eventLocation, placeAddress: changes.placeAddress,
    };
    for (const [key, value] of Object.entries(metadata)) {
      if (value === undefined) continue;
      const normalized = value?.trim() || null;
      if (normalized) properties[key] = normalized;
      else delete properties[key];
    }
    const propertiesJson = JSON.stringify(properties);
    await transaction.runAsync(
      "UPDATE memory_nodes SET title = ?, description = ?, properties_json = ?, updated_at = ? WHERE id = ? AND status = 'active'",
      title, description, propertiesJson, timestamp, nodeId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "node", entityId: nodeId, operation: "update",
      payload: { id: nodeId, nodeType: current.node_type, title, description, properties },
      eventType: "node_updated", occurredAt: timestamp, nodeId,
    });
  });
}

export type TaskStatus = "todo" | "in_progress" | "completed";

/** Task completion is a distinct lifecycle from archiving the underlying node. */
export async function setTaskStatusBulk(
  db: SQLiteDatabase,
  nodeIds: string[],
  status: TaskStatus,
): Promise<number> {
  if (status !== "todo" && status !== "in_progress" && status !== "completed") {
    throw new Error("Unsupported task status.");
  }
  const ids = [...new Set(nodeIds.filter((id) => typeof id === "string" && id.trim()))];
  if (!ids.length) return 0;
  const timestamp = now();
  return withLocalTransaction(db, async (transaction) => {
    let changed = 0;
    for (const nodeId of ids) {
      const current = await transaction.getFirstAsync<{
        id: string; node_type: string; title: string; properties_json: string;
      }>(
        "SELECT id, node_type, title, properties_json FROM memory_nodes WHERE id = ? AND status = 'active'",
        nodeId,
      );
      if (!current) throw new Error(`Active task not found: ${nodeId}`);
      if (current.node_type !== "task" && current.node_type !== "action") {
        throw new Error("Only tasks and actions have a completion status.");
      }
      let properties: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(current.properties_json || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid properties");
        properties = parsed as Record<string, unknown>;
      } catch {
        throw new Error("This item's stored properties are invalid; refusing to overwrite them.");
      }
      const storedStatus = properties.taskStatus;
      const previousStatus: TaskStatus = storedStatus === "in_progress" || storedStatus === "completed" ? storedStatus : "todo";
      if (previousStatus === status) continue;
      properties.taskStatus = status;
      if (status === "completed") properties.completedAt = timestamp;
      else delete properties.completedAt;
      await transaction.runAsync(
        "UPDATE memory_nodes SET properties_json = ?, updated_at = ? WHERE id = ? AND status = 'active'",
        JSON.stringify(properties), timestamp, nodeId,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "node", entityId: nodeId, operation: "transition",
        payload: { id: nodeId, nodeType: current.node_type, title: current.title, previousStatus, taskStatus: status, completedAt: status === "completed" ? timestamp : null },
        eventType: "task_status_changed", occurredAt: timestamp, nodeId,
      });
      changed += 1;
    }
    return changed;
  });
}

export async function setTaskStatus(db: SQLiteDatabase, nodeId: string, status: TaskStatus): Promise<void> {
  await setTaskStatusBulk(db, [nodeId], status);
}

export interface LocalNodeAttachment {
  id: string;
  nodeId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export async function addNodeAttachment(
  db: SQLiteDatabase,
  input: { nodeId: string; fileName: string; mimeType?: string | null; sizeBytes: number; contentBase64: string },
): Promise<string> {
  const fileName = (input.fileName.split(/[\\/]/).pop() ?? "").replace(/[\x00-\x1F]/g, "").trim().slice(0, 255);
  if (!fileName) throw new Error("Choose a file with a valid name.");
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0 || input.sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error("Attachments must be 5 MB or smaller.");
  }
  if (typeof input.contentBase64 !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.contentBase64)) {
    throw new Error("The selected file could not be read.");
  }
  if (input.contentBase64.length !== Math.ceil(input.sizeBytes / 3) * 4) {
    throw new Error("The selected file data does not match its reported size.");
  }
  const id = uuid();
  const timestamp = now();
  const mimeType = input.mimeType?.trim() || "application/octet-stream";
  await withLocalTransaction(db, async (transaction) => {
    const node = await transaction.getFirstAsync<{ node_type: string; status: string }>(
      "SELECT node_type, status FROM memory_nodes WHERE id = ?", input.nodeId,
    );
    if (!node || node.status !== "active") throw new Error("Active resource not found.");
    if (node.node_type !== "note" && node.node_type !== "idea") {
      throw new Error("Files can only be attached to notes.");
    }
    const total = await transaction.getFirstAsync<{ total_bytes: number }>(
      "SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM node_attachments WHERE node_id = ?", input.nodeId,
    );
    if ((total?.total_bytes ?? 0) + input.sizeBytes > 25 * 1024 * 1024) {
      throw new Error("A resource can store up to 25 MB of attachments.");
    }
    await transaction.runAsync(
      `INSERT INTO node_attachments
        (id, node_id, file_name, mime_type, size_bytes, content_base64, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, input.nodeId, fileName, mimeType, input.sizeBytes, input.contentBase64, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "node_attachment", eventEntityType: "node_attachment",
      entityId: id, operation: "create",
      payload: { id, nodeId: input.nodeId, fileName, mimeType, sizeBytes: input.sizeBytes },
      eventType: "node_attachment_added", occurredAt: timestamp, nodeId: input.nodeId,
    });
  });
  return id;
}

export async function listNodeAttachments(db: SQLiteDatabase, nodeId: string): Promise<LocalNodeAttachment[]> {
  return withLocalDatabaseLock(() => db.getAllAsync<{
    id: string; node_id: string; file_name: string; mime_type: string; size_bytes: number; created_at: string;
  }>(
    "SELECT id, node_id, file_name, mime_type, size_bytes, created_at FROM node_attachments WHERE node_id = ? ORDER BY created_at DESC, id DESC",
    nodeId,
  ).then((rows) => rows.map((row) => ({
    id: row.id, nodeId: row.node_id, fileName: row.file_name,
    mimeType: row.mime_type, sizeBytes: row.size_bytes, createdAt: row.created_at,
  }))));
}

export async function getNodeAttachmentData(
  db: SQLiteDatabase,
  attachmentId: string,
): Promise<{ fileName: string; mimeType: string; contentBase64: string } | null> {
  return withLocalDatabaseLock(() => db.getFirstAsync<{
    file_name: string; mime_type: string; content_base64: string;
  }>(
    "SELECT file_name, mime_type, content_base64 FROM node_attachments WHERE id = ?",
    attachmentId,
  ).then((row) => row ? {
    fileName: row.file_name, mimeType: row.mime_type, contentBase64: row.content_base64,
  } : null));
}

export async function deleteNodeAttachment(db: SQLiteDatabase, attachmentId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ id: string; node_id: string; file_name: string; mime_type: string; size_bytes: number }>(
      "SELECT id, node_id, file_name, mime_type, size_bytes FROM node_attachments WHERE id = ?",
      attachmentId,
    );
    if (!row) return;
    await transaction.runAsync("DELETE FROM node_attachments WHERE id = ?", attachmentId);
    await appendChange(transaction, {
      id: uuid(), entityType: "node_attachment", eventEntityType: "node_attachment",
      entityId: attachmentId, operation: "delete",
      payload: { id: attachmentId, nodeId: row.node_id, fileName: row.file_name, mimeType: row.mime_type, sizeBytes: row.size_bytes },
      eventType: "node_attachment_deleted", occurredAt: timestamp, nodeId: row.node_id,
    });
  });
}

export async function archiveNode(db: SQLiteDatabase, nodeId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const current = await transaction.getFirstAsync<{ node_type: string; title: string }>(
      "SELECT node_type, title FROM memory_nodes WHERE id = ? AND status = 'active'",
      nodeId,
    );
    if (!current) throw new Error("Active node not found.");
    await transaction.runAsync(
      "UPDATE memory_nodes SET status = 'archived', updated_at = ? WHERE id = ? AND status = 'active'",
      timestamp, nodeId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "node", entityId: nodeId, operation: "transition",
      payload: { id: nodeId, status: "archived", nodeType: current.node_type, title: current.title },
      eventType: "node_archived", occurredAt: timestamp, nodeId,
    });
  });
}

/** Soft-delete a primary item and its descendants while preserving every historical row. */
/**
 * Removes an item and everything inside it for good. Notes, files, checkpoints,
 * connections and tracked time are erased. Money and other resource records stay,
 * pointing at a nameless marker, so balances remain correct.
 */
export async function deleteNode(db: SQLiteDatabase, nodeId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const root = await transaction.getFirstAsync<{ node_type: string; title: string; status: string }>(
      "SELECT node_type, title, status FROM memory_nodes WHERE id = ?", nodeId,
    );
    if (!root || root.title === PURGED_TITLE && root.status === "deleted") throw new Error("Item not found.");
    if (!["life_area", "activity", "action", "task", "note", "idea"].includes(root.node_type)) {
      throw new Error("Only domains, activities, actions and notes can be deleted here.");
    }
    const descendants = await transaction.getAllAsync<{ id: string; node_type: string; title: string; status: string }>(
      `WITH RECURSIVE subtree(id) AS (
         SELECT ?
         UNION
         SELECT e.child_id FROM memory_hierarchy_edges e JOIN subtree s ON e.parent_id = s.id
       )
       SELECT n.id, n.node_type, n.title, n.status
         FROM memory_nodes n JOIN subtree s ON s.id = n.id
 `,
      nodeId,
    );
    for (const item of descendants) {
      const schedules = await transaction.getAllAsync<{ id: string }>(
        "SELECT id FROM planning_schedules WHERE node_id = ? AND status = 'active'", item.id,
      );
      for (const schedule of schedules) {
        await transaction.runAsync("UPDATE planning_schedules SET status = 'cancelled', updated_at = ? WHERE id = ?", timestamp, schedule.id);
        await appendChange(transaction, {
          id: uuid(), entityType: "planning_schedule", entityId: schedule.id, operation: "transition",
          payload: { id: schedule.id, status: "cancelled", reason: "node_deleted" },
          eventType: "schedule_cancelled", occurredAt: timestamp, nodeId: item.id,
        });
      }
      const rules = await transaction.getAllAsync<{ id: string }>(
        "SELECT id FROM recurrence_rules WHERE node_id = ? AND status IN ('active', 'paused')", item.id,
      );
      for (const rule of rules) {
        await transaction.runAsync("UPDATE recurrence_rules SET status = 'ended', updated_at = ? WHERE id = ?", timestamp, rule.id);
        await appendChange(transaction, {
          id: uuid(), entityType: "recurrence_rule", entityId: rule.id, operation: "transition",
          payload: { id: rule.id, status: "ended", reason: "node_deleted" },
          eventType: "recurrence_ended", occurredAt: timestamp, nodeId: item.id,
        });
      }
      const occurrences = await transaction.getAllAsync<{ id: string }>(
        "SELECT id FROM task_occurrences WHERE node_id = ? AND status IN ('pending', 'in_progress', 'overdue')", item.id,
      );
      for (const occurrence of occurrences) {
        await transaction.runAsync("UPDATE task_occurrences SET status = 'dismissed', updated_at = ? WHERE id = ?", timestamp, occurrence.id);
        await appendChange(transaction, {
          id: uuid(), entityType: "task_occurrence", entityId: occurrence.id, operation: "transition",
          payload: { id: occurrence.id, status: "dismissed", reason: "node_deleted" },
          eventType: "occurrence_dismissed", occurredAt: timestamp, nodeId: item.id,
        });
      }
      const reminders = await transaction.getAllAsync<{ id: string }>(
        `SELECT id FROM reminders
          WHERE status IN ('scheduled', 'due', 'snoozed', 'failed')
            AND (schedule_id IN (SELECT id FROM planning_schedules WHERE node_id = ?)
              OR occurrence_id IN (SELECT id FROM task_occurrences WHERE node_id = ?))`,
        item.id, item.id,
      );
      for (const reminder of reminders) {
        await transaction.runAsync("UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?", timestamp, reminder.id);
        await appendChange(transaction, {
          id: uuid(), entityType: "reminder", entityId: reminder.id, operation: "transition",
          payload: { id: reminder.id, status: "cancelled", reason: "node_deleted" },
          eventType: "reminder_cancelled", occurredAt: timestamp, nodeId: item.id,
        });
      }
      await purgeNode(transaction, item.id, timestamp);
    }
  });
}

export interface DeletedItem { id: string; title: string; type: string; deletedAt: string; }

/** The items that were deleted directly; what went with them comes back with them. */
const PURGED_TITLE = "Deleted item";

// The history tables are append-only; erasing is the one case that lifts that.
const guard = (table: string, short: string, verb: "update" | "delete") =>
  `CREATE TRIGGER IF NOT EXISTS ${short}_no_${verb} BEFORE ${verb.toUpperCase()} ON ${table}
   BEGIN SELECT RAISE(ABORT, '${table} are append-only'); END;`;

async function purgeNode(transaction: SQLiteDatabase, id: string, timestamp: string): Promise<void> {
  const ids = async (sql: string, ...params: string[]) =>
    (await transaction.getAllAsync<{ id: string }>(sql, ...params)).map((row) => row.id);
  const sessions = await ids("SELECT id FROM tracking_sessions WHERE node_id = ?", id);
  const parts = [
    id, ...sessions,
    ...await ids("SELECT id FROM tracking_session_segments WHERE session_id IN (SELECT id FROM tracking_sessions WHERE node_id = ?)", id),
    ...await ids("SELECT id FROM node_checkpoints WHERE node_id = ?", id),
    ...await ids("SELECT id FROM node_attachments WHERE node_id = ?", id),
    ...await ids("SELECT id FROM memory_relationships WHERE (source_id = ? OR target_id = ?) AND relationship_type NOT IN ('contains', 'part of')", id, id),
  ];
  const list = JSON.stringify(parts);

  await transaction.execAsync("DROP TRIGGER IF EXISTS domain_events_no_update; DROP TRIGGER IF EXISTS tracking_corrections_no_delete;");
  for (const table of ["tracking_session_corrections", "tracking_focus_group_memberships", "tracking_session_segments"]) {
    await transaction.runAsync(`DELETE FROM ${table} WHERE session_id IN (SELECT id FROM tracking_sessions WHERE node_id = ?)`, id);
  }
  for (const table of ["tracking_sessions", "node_attachments", "node_checkpoints", "action_people", "item_action_links"]) {
    await transaction.runAsync(`DELETE FROM ${table} WHERE node_id = ?`, id);
  }
  // Parent links stay: they hold no content, and resource totals still roll up through them.
  await transaction.runAsync("DELETE FROM memory_relationships WHERE (source_id = ? OR target_id = ?) AND relationship_type NOT IN ('contains', 'part of')", id, id);
  await transaction.runAsync("UPDATE task_occurrences SET status = 'dismissed', updated_at = ? WHERE node_id = ? AND status <> 'dismissed'", timestamp, id);
  await transaction.runAsync("UPDATE budget_allocations SET status = 'removed', updated_at = ? WHERE node_id = ?", timestamp, id);
  await transaction.runAsync(
    `UPDATE memory_nodes SET title = ?, description = NULL, status = 'deleted', updated_at = ?,
       properties_json = CASE WHEN json_extract(properties_json, '$.starterCategory') THEN '{"purged":true,"starterCategory":true}' ELSE '{"purged":true}' END
     WHERE id = ?`, PURGED_TITLE, timestamp, id);
  // The logs keep that something happened, not what it said.
  await transaction.runAsync(
    `UPDATE domain_events SET metadata_json = '{"purged":true}'
      WHERE node_id = ? OR entity_id IN (SELECT value FROM json_each(?)) OR session_id IN (SELECT value FROM json_each(?))`,
    id, list, list);
  await transaction.runAsync(
    `UPDATE change_log SET payload_json = json_object('id', entity_id, 'purged', 1) WHERE entity_id IN (SELECT value FROM json_each(?))`, list);
  await transaction.execAsync(guard("domain_events", "domain_events", "update") + guard("tracking_session_corrections", "tracking_corrections", "delete"));
  await appendChange(transaction, {
    id: uuid(), entityType: "node", entityId: id, operation: "delete",
    payload: { id, status: "deleted", purged: true },
    eventType: "node_purged", occurredAt: timestamp, nodeId: id,
  });
}

export interface ArchivedItem { id: string; title: string; type: string; archivedAt: string }
export async function listArchived(db: SQLiteDatabase): Promise<ArchivedItem[]> {
  return db.getAllAsync<ArchivedItem>(
    "SELECT id, title, node_type AS type, updated_at AS archivedAt FROM memory_nodes WHERE status = 'archived' ORDER BY updated_at DESC");
}
export async function listDeleted(db: SQLiteDatabase): Promise<DeletedItem[]> {
  return db.getAllAsync<DeletedItem>(
    `SELECT n.id, n.title, n.node_type AS type, MAX(e.occurred_at) AS deletedAt
       FROM memory_nodes n JOIN domain_events e ON e.node_id = n.id AND e.event_type = 'node_deleted'
      WHERE n.status = 'deleted' AND json_extract(e.metadata_json, '$.deletedRootId') = n.id
        AND json_extract(n.properties_json, '$.purged') IS NULL
      GROUP BY n.id ORDER BY deletedAt DESC`);
}

/** Undoes a delete. Plans and reminders it cancelled stay cancelled. */
export async function restoreDeleted(db: SQLiteDatabase, rootId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const parent = await transaction.getFirstAsync<{ title: string }>(
      `SELECT p.title FROM memory_hierarchy_edges h JOIN memory_nodes p ON p.id = h.parent_id
        WHERE h.child_id = ? AND p.status = 'deleted'`, rootId);
    if (parent) throw new Error(`Restore ${parent.title} first.`);
    // The latest deletion of each node says what it was deleted with and what it was before.
    const rows = await transaction.getAllAsync<{ id: string; node_type: string; title: string; root: string | null; previous: string | null }>(
      `SELECT n.id, n.node_type, n.title, json_extract(e.metadata_json, '$.deletedRootId') AS root,
              json_extract(e.metadata_json, '$.previousStatus') AS previous
         FROM memory_nodes n JOIN domain_events e ON e.node_id = n.id AND e.event_type = 'node_deleted'
        WHERE n.status = 'deleted' ORDER BY e.occurred_at, e.rowid`);
    const latest = new Map(rows.map((row) => [row.id, row]));
    const found = [...latest.values()].filter((row) => row.root === rootId);
    if (!found.length) throw new Error("That item is not deleted.");
    for (const item of found) {
      const status = item.previous === "archived" ? "archived" : "active";
      await transaction.runAsync("UPDATE memory_nodes SET status = ?, updated_at = ? WHERE id = ?", status, timestamp, item.id);
      await appendChange(transaction, {
        id: uuid(), entityType: "node", entityId: item.id, operation: "transition",
        payload: { id: item.id, status, nodeType: item.node_type, title: item.title },
        eventType: "node_restored", occurredAt: timestamp, nodeId: item.id,
      });
    }
  });
}

export async function restoreNode(db: SQLiteDatabase, nodeId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const current = await transaction.getFirstAsync<{ node_type: string; title: string; status: string }>(
      "SELECT node_type, title, status FROM memory_nodes WHERE id = ?", nodeId,
    );
    if (!current) throw new Error("Node not found.");
    if (current.status === "active") return;
    if (current.status !== "archived") throw new Error("Deleted items cannot be restored from the app.");
    await transaction.runAsync(
      "UPDATE memory_nodes SET status = 'active', updated_at = ? WHERE id = ?",
      timestamp, nodeId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "node", entityId: nodeId, operation: "transition",
      payload: { id: nodeId, status: "active", nodeType: current.node_type, title: current.title },
      eventType: "node_restored", occurredAt: timestamp, nodeId,
    });
  });
}

export interface LocalRelationship {
  id: string;
  sourceId: string;
  targetId: string;
  relationshipType: string;
  direction: "outgoing" | "incoming";
  relatedNodeId: string;
  relatedNodeTitle: string;
  relatedNodeType: string;
}

export async function listNodeRelationships(db: SQLiteDatabase, nodeId: string): Promise<LocalRelationship[]> {
  return withLocalDatabaseLock(async () => db.getAllAsync(
    `SELECT r.id, r.source_id AS sourceId, r.target_id AS targetId,
            r.relationship_type AS relationshipType, 'outgoing' AS direction,
            n.id AS relatedNodeId, n.title AS relatedNodeTitle, n.node_type AS relatedNodeType
       FROM memory_relationships r JOIN memory_nodes n ON n.id = r.target_id
      WHERE r.source_id = ? AND n.status = 'active'
      UNION ALL
     SELECT r.id, r.source_id AS sourceId, r.target_id AS targetId,
            r.relationship_type AS relationshipType, 'incoming' AS direction,
            n.id AS relatedNodeId, n.title AS relatedNodeTitle, n.node_type AS relatedNodeType
       FROM memory_relationships r JOIN memory_nodes n ON n.id = r.source_id
      WHERE r.target_id = ? AND n.status = 'active'
      ORDER BY relationshipType, relatedNodeTitle COLLATE NOCASE`,
    nodeId, nodeId,
  ));
}

export async function createRelationship(
  db: SQLiteDatabase,
  input: { sourceId: string; targetId: string; relationshipType: string },
): Promise<string> {
  const rawType = input.relationshipType.trim();
  const relationshipType = isHierarchyEdgeType(rawType) ? rawType.toLowerCase() : rawType;
  if (!input.sourceId || !input.targetId || input.sourceId === input.targetId) {
    throw new Error("Choose two different items to connect.");
  }
  if (!relationshipType) throw new Error("Choose a relationship type.");
  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const nodes = await transaction.getAllAsync<{ id: string }>(
      "SELECT id FROM memory_nodes WHERE id IN (?, ?) AND status = 'active'",
      input.sourceId, input.targetId,
    );
    if (nodes.length !== 2) throw new Error("Both relationship endpoints must exist.");
    const existing = await transaction.getFirstAsync<{ id: string }>(
      "SELECT id FROM memory_relationships WHERE source_id = ? AND target_id = ? AND relationship_type = ?",
      input.sourceId, input.targetId, relationshipType,
    );
    if (existing) throw new Error("This relationship already exists.");
    if (isHierarchyEdgeType(relationshipType)) {
      const childId = relationshipType === "contains" ? input.targetId : input.sourceId;
      const parentId = relationshipType === "contains" ? input.sourceId : input.targetId;
      const child = await transaction.getFirstAsync<{ node_type: string }>(
        "SELECT node_type FROM memory_nodes WHERE id = ?", childId,
      );
      await assertNoParent(transaction, childId);
      await assertValidParent(transaction, { id: childId, nodeType: child!.node_type }, parentId);
    }
    await transaction.runAsync(
      `INSERT INTO memory_relationships
        (id, source_id, target_id, relationship_type, properties_json, created_at)
        VALUES (?, ?, ?, ?, '{}', ?)`,
      id, input.sourceId, input.targetId, relationshipType, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "relationship", entityId: id, operation: "create",
      payload: { id, ...input, relationshipType }, eventType: "relationship_created",
      occurredAt: timestamp, nodeId: input.sourceId,
    });
  });
  return id;
}

export async function updateRelationship(
  db: SQLiteDatabase,
  relationshipId: string,
  nextRelationshipType: string,
): Promise<void> {
  const relationshipType = nextRelationshipType.trim();
  if (!relationshipType) throw new Error("Choose a relationship type.");
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const current = await transaction.getFirstAsync<{
      source_id: string; target_id: string; relationship_type: string;
    }>(
      "SELECT source_id, target_id, relationship_type FROM memory_relationships WHERE id = ?",
      relationshipId,
    );
    if (!current) throw new Error("Relationship not found.");
    if (current.relationship_type === relationshipType) return;
    if (isHierarchyEdgeType(current.relationship_type) || isHierarchyEdgeType(relationshipType)) {
      throw new Error("Editing a link cannot change an item's parent. Use Move instead.");
    }
    const duplicate = await transaction.getFirstAsync<{ id: string }>(
      `SELECT id FROM memory_relationships
        WHERE source_id = ? AND target_id = ? AND relationship_type = ? AND id <> ?`,
      current.source_id, current.target_id, relationshipType, relationshipId,
    );
    if (duplicate) throw new Error("That relationship type already exists between these items.");
    await transaction.runAsync(
      "UPDATE memory_relationships SET relationship_type = ? WHERE id = ?",
      relationshipType, relationshipId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "relationship", entityId: relationshipId, operation: "update",
      payload: {
        id: relationshipId, sourceId: current.source_id, targetId: current.target_id,
        previousRelationshipType: current.relationship_type, relationshipType,
      },
      eventType: "relationship_updated", occurredAt: timestamp, nodeId: current.source_id,
    });
  });
}

export async function deleteRelationship(db: SQLiteDatabase, relationshipId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ source_id: string; target_id: string; relationship_type: string }>(
      "SELECT source_id, target_id, relationship_type FROM memory_relationships WHERE id = ?",
      relationshipId,
    );
    if (!row) throw new Error("Relationship not found.");
    await transaction.runAsync("DELETE FROM memory_relationships WHERE id = ?", relationshipId);
    await appendChange(transaction, {
      id: uuid(), entityType: "relationship", entityId: relationshipId, operation: "delete",
      payload: { id: relationshipId, sourceId: row.source_id, targetId: row.target_id, relationshipType: row.relationship_type },
      eventType: "relationship_deleted", occurredAt: timestamp, nodeId: row.source_id,
    });
  });
}

export async function startLocalSession(
  db: SQLiteDatabase,
  input: { nodeId: string; title: string; mode: "focus" | "background"; contextNote?: string },
): Promise<string> {
  let id = uuid();
  const segmentId = uuid();
  const timestamp = now();

  await withLocalTransaction(db, async (transaction) => {
    const open = await transaction.getFirstAsync<{ id: string; status: string }>(
      "SELECT id, status FROM tracking_sessions WHERE node_id = ? AND status <> 'completed' ORDER BY started_at DESC", input.nodeId);
    if (open) {
      id = open.id;
      if (open.status === input.mode) return;
      if (input.mode === "focus") await sendFocusToBackground(transaction, open.id, timestamp);
      await applyTransition(transaction, open.id,
        { action: open.status === "paused" ? "resume" : "set-mode", mode: input.mode, at: timestamp }, timestamp);
      return;
    }
    const node = await transaction.getFirstAsync<{ status: string }>(
      "SELECT status FROM memory_nodes WHERE id = ?", input.nodeId,
    );
    if (!node || node.status !== "active") throw new Error("Tracking requires an active item.");
    const trackingState = await transaction.getFirstAsync<{ tracking_started_at: string | null; current_focus_group_id: string | null }>(
      "SELECT tracking_started_at, current_focus_group_id FROM user_tracking_state WHERE user_id = 'local-user'",
    );
    if (input.mode === "focus") await sendFocusToBackground(transaction, null, timestamp);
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
        (id, node_id, title, status, started_at, current_state_since, focus_group_id, context_note, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      session.id,
      session.nodeId,
      session.title,
      session.status,
      session.startedAt,
      session.currentStateSince,
      session.focusGroupId,
      input.contextNote?.trim() || null,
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

export async function updateLocalSessionContextNote(
  db: SQLiteDatabase,
  sessionId: string,
  contextNote: string | null,
): Promise<void> {
  const normalized = contextNote?.trim() || null;
  if (normalized && normalized.length > 10000) throw new Error("Session context notes must be 10,000 characters or fewer.");
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const session = await transaction.getFirstAsync<{ id: string; node_id: string | null; title: string }>(
      "SELECT id, node_id, title FROM tracking_sessions WHERE id = ?", sessionId,
    );
    if (!session) throw new Error("Tracking session not found.");
    await transaction.runAsync(
      "UPDATE tracking_sessions SET context_note = ?, updated_at = ? WHERE id = ?",
      normalized, timestamp, sessionId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "tracking_session", eventEntityType: "session",
      entityId: sessionId, operation: "update",
      payload: { sessionId, nodeId: session.node_id, title: session.title, contextNote: normalized },
      eventType: "session_context_updated", occurredAt: timestamp,
      nodeId: session.node_id, sessionId,
    });
  });
}

export async function transitionLocalSession(
  db: SQLiteDatabase,
  sessionId: string,
  transition: TrackingTransition,
): Promise<void> {
  const timestamp = new Date(transition.at).toISOString();
  await withLocalTransaction(db, async (transaction) => {
    if ((transition.action === "resume" || transition.action === "set-mode") && transition.mode === "focus") {
      await sendFocusToBackground(transaction, sessionId, timestamp);
    }
    await applyTransition(transaction, sessionId, transition, timestamp);
  });
}

/** Only one thing holds Focus: whatever had it moves to Background and keeps running. */
async function sendFocusToBackground(transaction: SQLiteDatabase, keepId: string | null, at: string): Promise<void> {
  const others = await transaction.getAllAsync<{ id: string; since: string | null }>(
    `SELECT s.id, (SELECT MAX(g.started_at) FROM tracking_session_segments g WHERE g.session_id = s.id) AS since
       FROM tracking_sessions s WHERE s.status = 'focus' AND s.id IS NOT ?`, keepId);
  for (const other of others) {
    // Never earlier than the stretch it closes.
    const when = other.since && other.since > at ? other.since : at;
    await applyTransition(transaction, other.id, { action: "set-mode", mode: "background", at: when }, when);
  }
}

async function applyTransition(transaction: SQLiteDatabase, sessionId: string, transition: TrackingTransition, timestamp: string): Promise<void> {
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
  const current = mapSession(row, segmentsBySession(segmentRows));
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
}

export interface Checkpoint { id: string; title: string; created_at: string; completed_at: string | null; }

export async function addCheckpoint(db: SQLiteDatabase, nodeId: string, title: string): Promise<string> {
  const clean = title.trim();
  if (!clean) throw new Error("Give the checkpoint a title.");
  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const node = await transaction.getFirstAsync<{ id: string }>(
      "SELECT id FROM memory_nodes WHERE id = ? AND status = 'active'", nodeId,
    );
    if (!node) throw new Error("Active item not found.");
    await transaction.runAsync(
      "INSERT INTO node_checkpoints (id, node_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      id, nodeId, clean, timestamp, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "checkpoint", entityId: id, operation: "create",
      payload: { id, nodeId, title: clean }, eventType: "checkpoint_added", occurredAt: timestamp, nodeId,
    });
  });
  return id;
}

export async function renameCheckpoint(db: SQLiteDatabase, checkpointId: string, title: string): Promise<void> {
  const clean = title.trim();
  if (!clean) throw new Error("Give the checkpoint a title.");
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ node_id: string; title: string }>(
      "SELECT node_id, title FROM node_checkpoints WHERE id = ? AND removed_at IS NULL", checkpointId,
    );
    if (!row) throw new Error("Checkpoint not found.");
    await transaction.runAsync("UPDATE node_checkpoints SET title = ?, updated_at = ? WHERE id = ?", clean, timestamp, checkpointId);
    await appendChange(transaction, {
      id: uuid(), entityType: "checkpoint", entityId: checkpointId, operation: "update",
      payload: { id: checkpointId, nodeId: row.node_id, title: clean, previousTitle: row.title },
      eventType: "checkpoint_renamed", occurredAt: timestamp, nodeId: row.node_id,
    });
  });
}

export async function changeCheckpoint(db: SQLiteDatabase, checkpointId: string, action: "complete" | "reopen" | "remove"): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ node_id: string; title: string }>(
      "SELECT node_id, title FROM node_checkpoints WHERE id = ? AND removed_at IS NULL", checkpointId,
    );
    if (!row) throw new Error("Checkpoint not found.");
    const column = action === "remove" ? "removed_at" : "completed_at";
    await transaction.runAsync(
      `UPDATE node_checkpoints SET ${column} = ?, updated_at = ? WHERE id = ?`,
      action === "reopen" ? null : timestamp, timestamp, checkpointId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "checkpoint", entityId: checkpointId, operation: "transition",
      payload: { id: checkpointId, nodeId: row.node_id, title: row.title, action },
      eventType: `checkpoint_${action === "complete" ? "completed" : action === "reopen" ? "reopened" : "removed"}`,
      occurredAt: timestamp, nodeId: row.node_id,
    });
  });
}

export async function listCheckpoints(db: SQLiteDatabase, nodeId: string): Promise<Checkpoint[]> {
  return withLocalDatabaseLock(async () => db.getAllAsync<Checkpoint>(
    "SELECT id, title, created_at, completed_at FROM node_checkpoints WHERE node_id = ? AND removed_at IS NULL ORDER BY completed_at IS NOT NULL, created_at, id",
    nodeId,
  ));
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
    const reviewed = acknowledgeInactivityReview(mapSession(row, segmentsBySession(segmentRows)), at, thresholdSeconds);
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

/** Accounts for time after the fact: a finished session for an item, between two past times. */
export async function recordPastSession(
  db: SQLiteDatabase,
  input: { nodeId: string; mode: "focus" | "background"; startedAt: string; endedAt: string },
): Promise<string> {
  const id = uuid();
  const segmentId = uuid();
  const timestamp = now();
  if (!(Date.parse(input.endedAt) > Date.parse(input.startedAt))) throw new Error("The end must be after the start.");
  if (Date.parse(input.endedAt) > Date.parse(timestamp)) throw new Error("Only time that has passed can be recorded.");
  await withLocalTransaction(db, async (transaction) => {
    const node = await transaction.getFirstAsync<{ title: string }>(
      "SELECT title FROM memory_nodes WHERE id = ? AND status = 'active'", input.nodeId,
    );
    if (!node) throw new Error("Tracking requires an active item.");
    const session = transitionSession(
      startSession({ id, nodeId: input.nodeId, title: node.title, mode: input.mode, at: input.startedAt, segmentId }),
      { action: "complete", at: input.endedAt },
    );
    await transaction.runAsync(
      `INSERT INTO tracking_sessions
        (id, node_id, title, status, started_at, ended_at, revision, created_at, updated_at)
        VALUES (?, ?, ?, 'completed', ?, ?, 0, ?, ?)`,
      id, input.nodeId, node.title, session.startedAt, session.endedAt, timestamp, timestamp,
    );
    await transaction.runAsync(
      `INSERT INTO tracking_session_segments
        (id, session_id, mode, started_at, ended_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
      segmentId, id, input.mode, session.startedAt, session.endedAt, timestamp,
    );
    // The first record of tracked time decides where unaccounted time starts to be counted.
    await transaction.runAsync(
      `UPDATE user_tracking_state SET tracking_started_at = ?, revision = revision + 1, updated_at = ?
        WHERE user_id = 'local-user' AND tracking_started_at IS NULL`,
      session.startedAt, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "tracking_session", eventEntityType: "session", entityId: id, operation: "create",
      payload: { ...session, recordedAfterwards: true }, eventType: "session_recorded",
      occurredAt: timestamp, nodeId: input.nodeId, sessionId: id,
    });
  });
  return id;
}

export async function correctLocalSession(
  db: SQLiteDatabase,
  sessionId: string,
  reason: string,
  correctedSegments: readonly HistoricalSegmentInput[],
  correctedAt = now(),
  /** A running or paused session is finished at its corrected end. */
  finish = false,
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
      mapSession(row, segmentsBySession(segmentRows)), correctedSegments, reason, correctedAt, correctionId,
    );
    if (row.status === "focus" || row.status === "background") {
      const openSegment = segmentRows.find((segment) => segment.ended_at === null);
      if (!openSegment) throw new Error("Active session has no open segment to close.");
      await transaction.runAsync(
        "UPDATE tracking_session_segments SET ended_at = ? WHERE id = ? AND ended_at IS NULL",
        correctedAt,
        openSegment.id,
      );
    }
    const memberships = await transaction.getAllAsync<{ id: string; joined_at: string }>(
      "SELECT id, joined_at FROM tracking_focus_group_memberships WHERE session_id = ? AND left_at IS NULL",
      sessionId,
    );
    for (const membership of memberships) {
      if (Date.parse(correctedAt) < Date.parse(membership.joined_at)) {
        throw new Error("Correction cannot end focus-group membership before it starts.");
      }
      await transaction.runAsync(
        "UPDATE tracking_focus_group_memberships SET left_at = ? WHERE id = ? AND left_at IS NULL",
        correctedAt,
        membership.id,
      );
    }
    if (finish && result.session.status !== "completed") {
      result.session.status = "completed";
      result.session.currentStateSince = null;
      result.session.endedAt = result.correction.segments.at(-1)!.endedAt;
    }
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

/** Takes a stretch recorded by mistake out of history. Its time reads as unrecorded again. */
export async function removeSession(db: SQLiteDatabase, sessionId: string): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ node_id: string | null }>("SELECT node_id FROM tracking_sessions WHERE id = ?", sessionId);
    if (!row) throw new Error("That record is already gone.");
    await transaction.execAsync("DROP TRIGGER IF EXISTS tracking_corrections_no_delete;");
    for (const table of ["tracking_session_corrections", "tracking_focus_group_memberships", "tracking_session_segments"]) {
      await transaction.runAsync(`DELETE FROM ${table} WHERE session_id = ?`, sessionId);
    }
    await transaction.runAsync("DELETE FROM tracking_sessions WHERE id = ?", sessionId);
    await transaction.execAsync(guard("tracking_session_corrections", "tracking_corrections", "delete"));
    await appendChange(transaction, {
      id: uuid(), entityType: "tracking_session", eventEntityType: "session", entityId: sessionId, operation: "delete",
      payload: { id: sessionId }, eventType: "session_removed", occurredAt: timestamp, nodeId: row.node_id, sessionId,
    });
  });
}

export const DEFAULT_INACTIVITY_SECONDS = 3600;

async function readInactivityThreshold(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ seconds: number | null }>(
    "SELECT inactivity_threshold_seconds AS seconds FROM user_tracking_state WHERE user_id = 'local-user'",
  );
  return row?.seconds ?? DEFAULT_INACTIVITY_SECONDS;
}

export async function getInactivityThreshold(db: SQLiteDatabase): Promise<number> {
  return withLocalDatabaseLock(async () => readInactivityThreshold(db));
}

export async function setInactivityThreshold(db: SQLiteDatabase, seconds: number): Promise<void> {
  if (!Number.isInteger(seconds) || seconds < 60) throw new Error("The review threshold must be at least one minute.");
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      "UPDATE user_tracking_state SET inactivity_threshold_seconds = ?, revision = revision + 1, updated_at = ? WHERE user_id = 'local-user'",
      seconds, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "tracking_settings", entityId: "local-user", operation: "update",
      payload: { inactivityThresholdSeconds: seconds }, eventType: "inactivity_threshold_changed", occurredAt: timestamp,
    });
  });
}

/** Adds a focus session to the open group, or removes it (groupId null). History is kept. */
export async function setSessionFocusGroup(db: SQLiteDatabase, sessionId: string, groupId: string | null): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const session = await transaction.getFirstAsync<{ status: string; focus_group_id: string | null }>(
      "SELECT status, focus_group_id FROM tracking_sessions WHERE id = ?", sessionId,
    );
    if (!session || session.status === "completed") throw new Error("Open session not found.");
    if (session.focus_group_id === groupId) return;
    if (groupId) {
      if (session.status !== "focus") throw new Error("Only Focus sessions can join a focus group.");
      const group = await transaction.getFirstAsync<{ id: string }>(
        "SELECT id FROM tracking_focus_groups WHERE id = ? AND ended_at IS NULL", groupId,
      );
      if (!group) throw new Error("Open focus group not found.");
    }
    await transaction.runAsync(
      "UPDATE tracking_focus_group_memberships SET left_at = ? WHERE session_id = ? AND left_at IS NULL",
      timestamp, sessionId,
    );
    if (groupId) {
      await transaction.runAsync(
        "INSERT INTO tracking_focus_group_memberships (id, focus_group_id, session_id, joined_at) VALUES (?, ?, ?, ?)",
        uuid(), groupId, sessionId, timestamp,
      );
    }
    await transaction.runAsync(
      "UPDATE tracking_sessions SET focus_group_id = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
      groupId, timestamp, sessionId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "focus_group", eventEntityType: "focus_group",
      entityId: groupId ?? session.focus_group_id!, operation: "transition",
      payload: { sessionIds: [sessionId] },
      eventType: groupId ? "focus_group_members_added" : "focus_group_members_removed",
      occurredAt: timestamp, sessionId,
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

/** Deleted-category sessions remain in history but are treated as unclassified elapsed time. */
async function excludeDeletedNodeSessions(db: SQLiteDatabase, sessions: TrackingSession[]): Promise<TrackingSession[]> {
  const rows = await db.getAllAsync<{ id: string }>("SELECT id FROM memory_nodes WHERE status = 'deleted'");
  const deleted = new Set(rows.map((row) => row.id));
  return sessions.filter((session) => !session.nodeId || !deleted.has(session.nodeId));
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
    const bySession = segmentsBySession(segmentRows);
    const sessions = await attachCorrections(db, sessionRows.map((row) => mapSession(row, bySession)));
    const classified = await excludeDeletedNodeSessions(db, sessions);
    const segments = classified.flatMap((session) => session.segments);
    return calculateTrackingMetrics(segments, {
      from, to, trackingStartedAt: state?.tracking_started_at ?? null,
    });
  });
}


/** Every session with effective (corrected) time inside the range, however old. */
export async function listSessionsInRange(db: SQLiteDatabase, from: string, to: string): Promise<TrackingSession[]> {
  return withLocalDatabaseLock(async () => {
    const rows = await db.getAllAsync<SessionRow>(
      "SELECT id, node_id, title, status, started_at, ended_at, current_state_since, focus_group_id, persistent_background, inactivity_reviewed_at FROM tracking_sessions ORDER BY started_at DESC",
    );
    const segments = await db.getAllAsync<SegmentRow>(
      "SELECT id, session_id, mode, started_at, ended_at FROM tracking_session_segments ORDER BY started_at ASC",
    );
    const bySession = segmentsBySession(segments);
    const sessions = await attachCorrections(db, rows.map((row) => mapSession(row, bySession)));
    const start = Date.parse(from);
    const end = Date.parse(to);
    return sessions.filter((session) => session.segments.some((segment) =>
      Date.parse(segment.startedAt) < end && (!segment.endedAt || Date.parse(segment.endedAt) > start)));
  });
}

/** With nodeIds, focus/background totals cover only those nodes; unclassified time is always account-wide. */
export async function getTrackingMetricsForRange(
  db: SQLiteDatabase,
  from: string,
  to: string,
  nodeIds?: ReadonlySet<string> | null,
): Promise<TrackingMetrics> {
  return withLocalDatabaseLock(async () => {
    const state = await db.getFirstAsync<{ tracking_started_at: string | null }>(
      "SELECT tracking_started_at FROM user_tracking_state WHERE user_id = 'local-user'",
    );
    const sessionRows = await db.getAllAsync<SessionRow>(
      "SELECT id, node_id, title, status, started_at, ended_at, current_state_since, focus_group_id, persistent_background, inactivity_reviewed_at FROM tracking_sessions",
    );
    const segmentRows = await db.getAllAsync<SegmentRow>(
      "SELECT id, session_id, mode, started_at, ended_at FROM tracking_session_segments ORDER BY started_at ASC",
    );
    const bySession = segmentsBySession(segmentRows);
    const sessions = await attachCorrections(db, sessionRows.map((row) => mapSession(row, bySession)));
    const classified = await excludeDeletedNodeSessions(db, sessions);
    const range = { from, to, trackingStartedAt: state?.tracking_started_at ?? null };
    const all = calculateTrackingMetrics(classified.flatMap((session) => session.segments), range);
    if (!nodeIds) return all;
    const scoped = calculateTrackingMetrics(
      classified.filter((session) => session.nodeId && nodeIds.has(session.nodeId)).flatMap((session) => session.segments),
      range,
    );
    return { ...scoped, unassignedSeconds: all.unassignedSeconds, unassignedIntervals: all.unassignedIntervals };
  });
}

export interface LocalSchedule extends NormalizedSchedule {
  id: string;
  status: "active" | "cancelled" | "superseded";
  createdAt: string;
  updatedAt: string;
}

export interface LocalRecurrenceRule extends RecurrenceRule {}

export async function listSchedulableNodes(
  db: SQLiteDatabase,
): Promise<Array<{ id: string; nodeType: string; title: string }>> {
  return withLocalDatabaseLock(async () => db.getAllAsync(
    `SELECT id, node_type AS nodeType, title
       FROM memory_nodes
      WHERE status = 'active'
        AND node_type IN ('life_area', 'activity', 'subject', 'pursuit', 'action', 'task')
      ORDER BY title COLLATE NOCASE`,
  ));
}

export async function createLocalSchedule(
  db: SQLiteDatabase,
  input: ScheduleInput,
): Promise<string> {
  const schedule = validateSchedule(input);
  if (schedule.nodeId) {
    const node = await db.getFirstAsync<{ node_type: string }>(
      "SELECT node_type FROM memory_nodes WHERE id = ? AND status = 'active'",
      schedule.nodeId,
    );
    if (!node) throw new Error("Schedulable node not found.");
    assertSchedulableNode(node.node_type);
  }
  const id = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `INSERT INTO planning_schedules
        (id, node_id, schedule_kind, planned_start_at, planned_end_at,
         planned_start_date, planned_end_date, deadline_at, target_duration_seconds,
         timezone, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      id, schedule.nodeId, schedule.scheduleKind, schedule.plannedStartAt,
      schedule.plannedEndAt, schedule.plannedStartDate, schedule.plannedEndDate,
      schedule.deadlineAt, schedule.targetDurationSeconds, schedule.timezone,
      timestamp, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "planning_schedule", entityId: id, operation: "create",
      payload: { id, ...schedule }, eventType: "schedule_created", occurredAt: timestamp,
      nodeId: schedule.nodeId,
    });
  });
  return id;
}

export async function listLocalSchedules(
  db: SQLiteDatabase,
  from?: string,
  to?: string,
  nodeId?: string,
): Promise<LocalSchedule[]> {
  return withLocalDatabaseLock(async () => {
    const rows = await db.getAllAsync<{
      id: string; node_id: string | null; schedule_kind: LocalSchedule["scheduleKind"];
      planned_start_at: string | null; planned_end_at: string | null;
      planned_start_date: string | null; planned_end_date: string | null;
      deadline_at: string | null; target_duration_seconds: number | null;
      timezone: string; status: LocalSchedule["status"]; created_at: string; updated_at: string;
    }>(
      `SELECT id, node_id, schedule_kind, planned_start_at, planned_end_at,
              planned_start_date, planned_end_date, deadline_at, target_duration_seconds,
              timezone, status, created_at, updated_at
         FROM planning_schedules
        WHERE status = 'active'
          AND (? IS NULL OR node_id = ? OR node_id IS NULL)
          AND (? IS NULL OR planned_end_at IS NULL OR planned_end_at >= ?)
          AND (? IS NULL OR planned_start_at IS NULL OR planned_start_at <= ?)
        ORDER BY COALESCE(planned_start_at, planned_start_date, deadline_at) ASC`,
      nodeId ?? null, nodeId ?? null, from ?? null, from ?? null, to ?? null, to ?? null,
    );
    return rows.map((row) => ({
      id: row.id, nodeId: row.node_id, scheduleKind: row.schedule_kind,
      plannedStartAt: row.planned_start_at, plannedEndAt: row.planned_end_at,
      plannedStartDate: row.planned_start_date, plannedEndDate: row.planned_end_date,
      deadlineAt: row.deadline_at, targetDurationSeconds: row.target_duration_seconds,
      timezone: row.timezone, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  });
}

export async function updateLocalSchedule(
  db: SQLiteDatabase,
  scheduleId: string,
  changes: Partial<ScheduleInput>,
): Promise<void> {
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{
      node_id: string | null; schedule_kind: LocalSchedule["scheduleKind"];
      planned_start_at: string | null; planned_end_at: string | null;
      planned_start_date: string | null; planned_end_date: string | null;
      deadline_at: string | null; target_duration_seconds: number | null; timezone: string;
    }>(
      `SELECT node_id, schedule_kind, planned_start_at, planned_end_at,
              planned_start_date, planned_end_date, deadline_at, target_duration_seconds, timezone
         FROM planning_schedules WHERE id = ? AND status = 'active'`,
      scheduleId,
    );
    if (!row) throw new Error("Active schedule not found.");
    const current: NormalizedSchedule = {
      nodeId: row.node_id, scheduleKind: row.schedule_kind,
      plannedStartAt: row.planned_start_at, plannedEndAt: row.planned_end_at,
      plannedStartDate: row.planned_start_date, plannedEndDate: row.planned_end_date,
      deadlineAt: row.deadline_at, targetDurationSeconds: row.target_duration_seconds,
      timezone: row.timezone,
    };
    const next = validateSchedule({ ...current, ...changes, nodeId: current.nodeId });
    const timestamp = now();
    await transaction.runAsync(
      `UPDATE planning_schedules
          SET schedule_kind = ?, planned_start_at = ?, planned_end_at = ?,
              planned_start_date = ?, planned_end_date = ?, deadline_at = ?,
              target_duration_seconds = ?, timezone = ?, updated_at = ?
        WHERE id = ?`,
      next.scheduleKind, next.plannedStartAt, next.plannedEndAt, next.plannedStartDate,
      next.plannedEndDate, next.deadlineAt, next.targetDurationSeconds, next.timezone,
      timestamp, scheduleId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "planning_schedule", entityId: scheduleId, operation: "update",
      payload: { id: scheduleId, ...next }, eventType: "schedule_updated", occurredAt: timestamp,
      nodeId: next.nodeId,
    });
  });
}

export const cancelLocalSchedule = (db: SQLiteDatabase, scheduleId: string) => closeLocalSchedule(db, scheduleId, "cancelled");
/** "superseded" is a plan that was carried out. */
export async function closeLocalSchedule(db: SQLiteDatabase, scheduleId: string, status: "cancelled" | "superseded"): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{ node_id: string | null }>(
      "SELECT node_id FROM planning_schedules WHERE id = ? AND status = 'active'",
      scheduleId,
    );
    if (!row) throw new Error("Active schedule not found.");
    await transaction.runAsync(
      "UPDATE planning_schedules SET status = ?, updated_at = ? WHERE id = ? AND status = 'active'",
      status, timestamp, scheduleId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "planning_schedule", entityId: scheduleId, operation: "transition",
      payload: { id: scheduleId, status }, eventType: status === "cancelled" ? "schedule_cancelled" : "schedule_completed",
      occurredAt: timestamp, nodeId: row.node_id,
    });
  });
}

export async function createLocalRecurrenceRule(
  db: SQLiteDatabase,
  input: Omit<RecurrenceRule, "id" | "ownerId" | "status">,
): Promise<string> {
  const rule: RecurrenceRule = { ...input, id: uuid(), ownerId: "local-user", status: "active" };
  // Calling the date generator validates the rule using the same recurrence engine as the web domain.
  occurrenceDates(rule, rule.startDate, rule.startDate);
  const node = await db.getFirstAsync<{ node_type: string }>(
    "SELECT node_type FROM memory_nodes WHERE id = ? AND status = 'active'",
    rule.nodeId,
  );
  if (!node) throw new Error("Recurrence target node not found.");
  assertSchedulableNode(node.node_type);
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    await transaction.runAsync(
      `INSERT INTO recurrence_rules
        (id, node_id, frequency, interval, by_weekday_json, local_time, timezone,
         start_date, end_date, max_occurrences, duration_seconds, reminder_offset_seconds,
         status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      rule.id, rule.nodeId, rule.frequency, rule.interval,
      rule.byWeekday ? JSON.stringify(rule.byWeekday) : null, rule.localTime,
      rule.timezone, rule.startDate, rule.endDate, rule.maxOccurrences,
      rule.durationSeconds, rule.reminderOffsetSeconds, timestamp, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "recurrence_rule", entityId: rule.id, operation: "create",
      payload: rule, eventType: "recurrence_rule_created", occurredAt: timestamp, nodeId: rule.nodeId,
    });
  });
  return rule.id;
}

export async function listLocalRecurrenceRules(
  db: SQLiteDatabase,
  nodeId?: string,
): Promise<RecurrenceRule[]> {
  return withLocalDatabaseLock(async () => {
    const rows = await db.getAllAsync<{
      id: string; node_id: string; frequency: RecurrenceRule["frequency"]; interval: number;
      by_weekday_json: string | null; local_time: string | null; timezone: string;
      start_date: string; end_date: string | null; max_occurrences: number | null;
      duration_seconds: number | null; reminder_offset_seconds: number | null;
      status: RecurrenceRule["status"];
    }>(
      `SELECT id, node_id, frequency, interval, by_weekday_json, local_time, timezone,
              start_date, end_date, max_occurrences, duration_seconds, reminder_offset_seconds, status
         FROM recurrence_rules
        WHERE (? IS NULL OR node_id = ?)
        ORDER BY created_at DESC`,
      nodeId ?? null, nodeId ?? null,
    );
    return rows.map((row) => ({
      id: row.id, ownerId: "local-user", nodeId: row.node_id, frequency: row.frequency,
      interval: row.interval, byWeekday: row.by_weekday_json ? JSON.parse(row.by_weekday_json) as number[] : null,
      localTime: row.local_time, timezone: row.timezone, startDate: row.start_date,
      endDate: row.end_date, maxOccurrences: row.max_occurrences, durationSeconds: row.duration_seconds,
      reminderOffsetSeconds: row.reminder_offset_seconds, status: row.status,
    }));
  });
}

export async function updateLocalRecurrenceRule(
  db: SQLiteDatabase,
  ruleId: string,
  changes: Pick<RecurrenceRule, "frequency" | "interval" | "byWeekday" | "localTime" | "timezone" | "startDate" | "endDate">,
): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{
      id: string; node_id: string; frequency: RecurrenceRule["frequency"]; interval: number;
      by_weekday_json: string | null; local_time: string | null; timezone: string;
      start_date: string; end_date: string | null; max_occurrences: number | null;
      duration_seconds: number | null; reminder_offset_seconds: number | null;
      status: RecurrenceRule["status"];
    }>(
      `SELECT id, node_id, frequency, interval, by_weekday_json, local_time, timezone,
              start_date, end_date, max_occurrences, duration_seconds, reminder_offset_seconds, status
         FROM recurrence_rules WHERE id = ?`,
      ruleId,
    );
    if (!row) throw new Error("Recurrence rule not found.");
    if (row.status === "ended") throw new Error("An ended recurrence rule cannot be edited.");
    const next: RecurrenceRule = {
      id: row.id, ownerId: "local-user", nodeId: row.node_id,
      frequency: changes.frequency, interval: changes.interval, byWeekday: changes.byWeekday,
      localTime: changes.localTime, timezone: changes.timezone, startDate: changes.startDate,
      endDate: changes.endDate, maxOccurrences: row.max_occurrences,
      durationSeconds: row.duration_seconds, reminderOffsetSeconds: row.reminder_offset_seconds,
      status: row.status,
    };
    occurrenceDates(next, next.startDate, next.endDate ?? next.startDate);
    await transaction.runAsync(
      `UPDATE recurrence_rules
          SET frequency = ?, interval = ?, by_weekday_json = ?, local_time = ?,
              timezone = ?, start_date = ?, end_date = ?, updated_at = ?
        WHERE id = ?`,
      next.frequency, next.interval, next.byWeekday ? JSON.stringify(next.byWeekday) : null,
      next.localTime, next.timezone, next.startDate, next.endDate, timestamp, ruleId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "recurrence_rule", entityId: ruleId, operation: "update",
      payload: { ...next, previous: { frequency: row.frequency, interval: row.interval, byWeekday: row.by_weekday_json ? JSON.parse(row.by_weekday_json) : null, localTime: row.local_time, timezone: row.timezone, startDate: row.start_date, endDate: row.end_date } },
      eventType: "recurrence_modified", occurredAt: timestamp, nodeId: row.node_id,
    });
  });
}

export async function updateLocalRecurrenceRuleStatus(db: SQLiteDatabase, ruleId: string, status: RecurrenceRule["status"]): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const current = await transaction.getFirstAsync<{ status: RecurrenceRule["status"]; node_id: string }>(
      "SELECT status, node_id FROM recurrence_rules WHERE id = ?", ruleId,
    );
    if (!current) throw new Error("Recurrence rule not found.");
    if (current.status === "ended") throw new Error("An ended recurrence rule cannot be reactivated or changed.");
    if (status === current.status) return;
    await transaction.runAsync("UPDATE recurrence_rules SET status = ?, updated_at = ? WHERE id = ?", status, timestamp, ruleId);
    await appendChange(transaction, {
      id: uuid(), entityType: "recurrence_rule", entityId: ruleId, operation: "update",
      payload: { status, previousStatus: current.status },
      eventType: status === "paused" ? "recurrence_paused" : status === "ended" ? "recurrence_ended" : "recurrence_resumed",
      occurredAt: timestamp, nodeId: current.node_id,
    });
  });
}

export async function materializeLocalOccurrences(
  db: SQLiteDatabase,
  ruleId: string,
  from: string,
  to: string,
): Promise<number> {
  const timestamp = now();
  return withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{
      id: string; node_id: string; frequency: RecurrenceRule["frequency"]; interval: number;
      by_weekday_json: string | null; local_time: string | null; timezone: string;
      start_date: string; end_date: string | null; max_occurrences: number | null;
      duration_seconds: number | null; reminder_offset_seconds: number | null;
      status: RecurrenceRule["status"];
    }>(
      `SELECT id, node_id, frequency, interval, by_weekday_json, local_time, timezone,
              start_date, end_date, max_occurrences, duration_seconds, reminder_offset_seconds, status
         FROM recurrence_rules WHERE id = ? AND status = 'active'`,
      ruleId,
    );
    if (!row) throw new Error("Active recurrence rule not found.");
    const rule: RecurrenceRule = {
      id: row.id, ownerId: "local-user", nodeId: row.node_id, frequency: row.frequency,
      interval: row.interval, byWeekday: row.by_weekday_json ? JSON.parse(row.by_weekday_json) as number[] : null,
      localTime: row.local_time, timezone: row.timezone, startDate: row.start_date,
      endDate: row.end_date, maxOccurrences: row.max_occurrences, durationSeconds: row.duration_seconds,
      reminderOffsetSeconds: row.reminder_offset_seconds, status: row.status,
    };
    const existing = await transaction.getAllAsync<{ occurrence_key: string }>(
      "SELECT occurrence_key FROM task_occurrences WHERE recurrence_rule_id = ?",
      ruleId,
    );
    const created = materializeOccurrences(
      rule, from, to, new Set(existing.map((item) => item.occurrence_key)), () => uuid(),
    );
    for (const occurrence of created) {
      await transaction.runAsync(
        `INSERT INTO task_occurrences
          (id, recurrence_rule_id, node_id, occurrence_key, scheduled_date,
           scheduled_start_at, scheduled_end_at, deadline_at, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'pending', ?, ?)`,
        occurrence.id, occurrence.recurrenceRuleId, occurrence.nodeId, occurrence.occurrenceKey,
        occurrence.scheduledDate, occurrence.scheduledStartAt, occurrence.scheduledEndAt,
        timestamp, timestamp,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "task_occurrence", entityId: occurrence.id, operation: "create",
        payload: occurrence, eventType: "recurrence_occurrence_materialized", occurredAt: timestamp,
        nodeId: occurrence.nodeId,
      });
      if (rule.reminderOffsetSeconds !== null && occurrence.scheduledStartAt) {
        const fireAt = new Date(Date.parse(occurrence.scheduledStartAt) - rule.reminderOffsetSeconds * 1000).toISOString();
        const reminderId = uuid();
        await transaction.runAsync(
          `INSERT INTO reminders (id, occurrence_id, fire_at, status, created_at, updated_at)
            VALUES (?, ?, ?, 'scheduled', ?, ?)`,
          reminderId, occurrence.id, fireAt, timestamp, timestamp,
        );
        await appendChange(transaction, {
          id: uuid(), entityType: "reminder", entityId: reminderId, operation: "create",
          payload: { id: reminderId, occurrenceId: occurrence.id, fireAt },
          eventType: "reminder_scheduled", occurredAt: timestamp, nodeId: occurrence.nodeId,
        });
      }
    }
    return created.length;
  });
}

export async function refreshLocalOverdueOccurrences(db: SQLiteDatabase, at = now()): Promise<number> {
  return withLocalTransaction(db, async (transaction) => {
    const rows = await transaction.getAllAsync<{
      id: string; recurrence_rule_id: string; node_id: string; schedule_id: string | null;
      occurrence_key: string; scheduled_date: string | null; scheduled_start_at: string | null;
      scheduled_end_at: string | null; deadline_at: string | null; status: OccurrenceStatus;
      completed_at: string | null; rescheduled_from_occurrence_id: string | null; timezone: string;
    }>(
      `SELECT o.id, o.recurrence_rule_id, o.node_id, o.schedule_id, o.occurrence_key,
              o.scheduled_date, o.scheduled_start_at, o.scheduled_end_at, o.deadline_at,
              o.status, o.completed_at, o.rescheduled_from_occurrence_id, r.timezone
         FROM task_occurrences o
         JOIN recurrence_rules r ON r.id = o.recurrence_rule_id
        WHERE o.status = 'pending'`,
    );
    let changed = 0;
    for (const row of rows) {
      const current: TaskOccurrence = {
        id: row.id, ownerId: "local-user", recurrenceRuleId: row.recurrence_rule_id,
        nodeId: row.node_id, scheduleId: row.schedule_id, occurrenceKey: row.occurrence_key,
        scheduledDate: row.scheduled_date, scheduledStartAt: row.scheduled_start_at,
        scheduledEndAt: row.scheduled_end_at, deadlineAt: row.deadline_at, status: row.status,
        completedAt: row.completed_at, rescheduledFromOccurrenceId: row.rescheduled_from_occurrence_id,
      };
      const next = markOverdue(current, at, row.timezone);
      if (next.status === current.status) continue;
      await transaction.runAsync(
        "UPDATE task_occurrences SET status = 'overdue', updated_at = ? WHERE id = ? AND status = 'pending'",
        at, row.id,
      );
      await appendChange(transaction, {
        id: uuid(), entityType: "task_occurrence", entityId: row.id, operation: "transition",
        payload: { occurrenceId: row.id, from: "pending", to: "overdue" },
        eventType: "recurrence_occurrence_overdue", occurredAt: at, nodeId: row.node_id,
      });
      changed += 1;
    }
    return changed;
  });
}

export async function listLocalOccurrences(
  db: SQLiteDatabase,
  from?: string,
  to?: string,
  nodeId?: string,
): Promise<TaskOccurrence[]> {
  await refreshLocalOverdueOccurrences(db);
  return withLocalDatabaseLock(async () => {
    const rows = await db.getAllAsync<{
      id: string; recurrence_rule_id: string; node_id: string; schedule_id: string | null;
      occurrence_key: string; scheduled_date: string | null; scheduled_start_at: string | null;
      scheduled_end_at: string | null; deadline_at: string | null; status: OccurrenceStatus;
      completed_at: string | null;
    }>(
      `SELECT id, recurrence_rule_id, node_id, schedule_id, occurrence_key, scheduled_date,
              scheduled_start_at, scheduled_end_at, deadline_at, status, completed_at
         FROM task_occurrences
        WHERE (? IS NULL OR node_id = ?)
          AND (? IS NULL OR scheduled_start_at IS NULL OR scheduled_start_at >= ?)
          AND (? IS NULL OR scheduled_start_at IS NULL OR scheduled_start_at <= ?)
        ORDER BY COALESCE(scheduled_start_at, scheduled_date) ASC`,
      nodeId ?? null, nodeId ?? null, from ?? null, from ?? null, to ?? null, to ?? null,
    );
    return rows.map((row) => ({
      id: row.id, ownerId: "local-user", recurrenceRuleId: row.recurrence_rule_id,
      nodeId: row.node_id, scheduleId: row.schedule_id, occurrenceKey: row.occurrence_key,
      scheduledDate: row.scheduled_date, scheduledStartAt: row.scheduled_start_at,
      scheduledEndAt: row.scheduled_end_at, deadlineAt: row.deadline_at, status: row.status,
      completedAt: row.completed_at, rescheduledFromOccurrenceId: null,
    }));
  });
}

export async function updateLocalOccurrence(
  db: SQLiteDatabase,
  occurrenceId: string,
  status: "in_progress" | "completed" | "skipped" | "dismissed",
): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{
      id: string; recurrence_rule_id: string; node_id: string; schedule_id: string | null;
      occurrence_key: string; scheduled_date: string | null; scheduled_start_at: string | null;
      scheduled_end_at: string | null; deadline_at: string | null; status: OccurrenceStatus;
      completed_at: string | null; rescheduled_from_occurrence_id: string | null;
    }>(
      `SELECT id, recurrence_rule_id, node_id, schedule_id, occurrence_key, scheduled_date,
              scheduled_start_at, scheduled_end_at, deadline_at, status, completed_at,
              rescheduled_from_occurrence_id
         FROM task_occurrences WHERE id = ?`,
      occurrenceId,
    );
    if (!row) throw new Error("Occurrence not found.");
    const current: TaskOccurrence = {
      id: row.id, ownerId: "local-user", recurrenceRuleId: row.recurrence_rule_id,
      nodeId: row.node_id, scheduleId: row.schedule_id, occurrenceKey: row.occurrence_key,
      scheduledDate: row.scheduled_date, scheduledStartAt: row.scheduled_start_at,
      scheduledEndAt: row.scheduled_end_at, deadlineAt: row.deadline_at, status: row.status,
      completedAt: row.completed_at, rescheduledFromOccurrenceId: row.rescheduled_from_occurrence_id,
    };
    const next = transitionOccurrenceStatus(current, status, timestamp);
    if (next === current) return;
    await transaction.runAsync(
      "UPDATE task_occurrences SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?",
      next.status, next.completedAt, timestamp, occurrenceId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "task_occurrence", entityId: occurrenceId, operation: "transition",
      payload: { occurrenceId, status: next.status, completedAt: next.completedAt },
      eventType: "recurrence_occurrence_transitioned", occurredAt: timestamp, nodeId: current.nodeId,
    });
  });
}

export async function rescheduleLocalOccurrence(
  db: SQLiteDatabase,
  occurrenceId: string,
  changes: { scheduledDate?: string | null; scheduledStartAt?: string | null; scheduledEndAt?: string | null; deadlineAt?: string | null },
): Promise<string> {
  const newId = uuid();
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const row = await transaction.getFirstAsync<{
      id: string; recurrence_rule_id: string; node_id: string; schedule_id: string | null;
      occurrence_key: string; scheduled_date: string | null; scheduled_start_at: string | null;
      scheduled_end_at: string | null; deadline_at: string | null; status: OccurrenceStatus;
      completed_at: string | null; rescheduled_from_occurrence_id: string | null;
    }>(
      `SELECT id, recurrence_rule_id, node_id, schedule_id, occurrence_key, scheduled_date,
              scheduled_start_at, scheduled_end_at, deadline_at, status, completed_at,
              rescheduled_from_occurrence_id
         FROM task_occurrences WHERE id = ?`,
      occurrenceId,
    );
    if (!row) throw new Error("Occurrence not found.");
    const current: TaskOccurrence = {
      id: row.id, ownerId: "local-user", recurrenceRuleId: row.recurrence_rule_id,
      nodeId: row.node_id, scheduleId: row.schedule_id, occurrenceKey: row.occurrence_key,
      scheduledDate: row.scheduled_date, scheduledStartAt: row.scheduled_start_at,
      scheduledEndAt: row.scheduled_end_at, deadlineAt: row.deadline_at, status: row.status,
      completedAt: row.completed_at, rescheduledFromOccurrenceId: row.rescheduled_from_occurrence_id,
    };
    const result = makeRescheduledOccurrence(current, changes, newId);
    await transaction.runAsync(
      "UPDATE task_occurrences SET status = 'rescheduled', updated_at = ? WHERE id = ?",
      timestamp, occurrenceId,
    );
    await transaction.runAsync(
      `INSERT INTO task_occurrences
        (id, recurrence_rule_id, node_id, schedule_id, occurrence_key, scheduled_date,
         scheduled_start_at, scheduled_end_at, deadline_at, status, completed_at,
         rescheduled_from_occurrence_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, ?)`,
      result.replacement.id, result.replacement.recurrenceRuleId, result.replacement.nodeId,
      result.replacement.scheduleId, result.replacement.occurrenceKey, result.replacement.scheduledDate,
      result.replacement.scheduledStartAt, result.replacement.scheduledEndAt, result.replacement.deadlineAt,
      result.replacement.rescheduledFromOccurrenceId, timestamp, timestamp,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "task_occurrence", entityId: occurrenceId, operation: "correction",
      payload: { original: result.original, replacement: result.replacement },
      eventType: "recurrence_occurrence_rescheduled", occurredAt: timestamp, nodeId: current.nodeId,
    });
  });
  return newId;
}

async function editProperties(
  db: SQLiteDatabase, nodeId: string, eventType: string,
  edit: (properties: Record<string, unknown>, nodeType: string) => void,
): Promise<void> {
  const timestamp = now();
  await withLocalTransaction(db, async (transaction) => {
    const node = await transaction.getFirstAsync<{ node_type: string; properties_json: string }>(
      "SELECT node_type, properties_json FROM memory_nodes WHERE id = ? AND status = 'active'", nodeId,
    );
    if (!node) throw new Error("Active item not found.");
    const properties = parseProperties(node.properties_json);
    if (!properties) throw new Error("This item's stored properties are invalid; refusing to overwrite them.");
    edit(properties, node.node_type);
    await transaction.runAsync(
      "UPDATE memory_nodes SET properties_json = ?, updated_at = ? WHERE id = ?",
      JSON.stringify(properties), timestamp, nodeId,
    );
    await appendChange(transaction, {
      id: uuid(), entityType: "node", entityId: nodeId, operation: "update",
      payload: { id: nodeId, properties }, eventType, occurredAt: timestamp, nodeId,
    });
  });
}

function parseProperties(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const textOf = (value: unknown): string => typeof value === "string" ? value : "";

/** User-defined name/value pairs, stored apart from the built-in properties. A blank value removes the field. */
export async function setCustomField(db: SQLiteDatabase, nodeId: string, name: string, value: string): Promise<void> {
  const key = name.trim();
  if (!key || key.length > 60) throw new Error("A field name needs 1 to 60 characters.");
  await editProperties(db, nodeId, "node_updated", (properties) => {
    const custom = new Map(Object.entries((properties.custom ?? {}) as Record<string, string>));
    if (value.trim()) custom.set(key, value.trim());
    else custom.delete(key);
    if (custom.size) properties.custom = Object.fromEntries(custom);
    else delete properties.custom;
  });
}

export type Lifecycle = "ongoing" | "paused" | "completed";
export const LIFECYCLE_TYPES: readonly string[] = ["activity", "project", "pursuit", "subject"];

export interface Availability { weekdays: number[]; from: string; to: string; }

/** Stored usual times, including the single window that older versions saved. */
export const windowsOf = (value: unknown): Availability[] => (Array.isArray(value) ? value : value ? [value] : []) as Availability[];

/** The times of the week an activity or area is usually worked on. Null or none removes them. */
export async function setAvailability(db: SQLiteDatabase, nodeId: string, value: Availability | Availability[] | null): Promise<void> {
  const windows = windowsOf(value);
  if (windows.some((window) => !window.weekdays.length || window.from >= window.to)) throw new Error("Choose days and an end time after the start.");
  await editProperties(db, nodeId, "availability_changed", (properties, nodeType) => {
    if (nodeType !== "life_area" && nodeType !== "activity") throw new Error("Set usual times on a domain or activity.");
    if (windows.length) properties.availability = windows;
    else delete properties.availability;
  });
}

/** Keeps domains in the order the user arranged them. */
export async function setDomainOrder(db: SQLiteDatabase, ids: readonly string[]): Promise<void> {
  const rows = await db.getAllAsync<{ id: string; properties_json: string }>(
    "SELECT id, properties_json FROM memory_nodes WHERE node_type = 'life_area' AND status = 'active'");
  const held = new Map(rows.map((row) => [row.id, parseProperties(row.properties_json)?.order]));
  for (const [order, id] of ids.entries()) {
    // Only what moved is written.
    if (held.get(id) === order) continue;
    await editProperties(db, id, "domains_rearranged", (properties, nodeType) => {
      if (nodeType !== "life_area") throw new Error("Only domains can be arranged.");
      properties.order = order;
    });
  }
}

/** The user's colour for a domain or activity. */
export async function setAccent(db: SQLiteDatabase, nodeId: string, accent: string | null): Promise<void> {
  if (accent && !/^#[0-9a-f]{6}$/i.test(accent)) throw new Error("Choose one of the colours.");
  await editProperties(db, nodeId, "accent_changed", (properties, nodeType) => {
    if (nodeType !== "life_area" && nodeType !== "activity") throw new Error("Only domains and activities have a colour.");
    if (accent) properties.accent = accent;
    else delete properties.accent;
  });
}

export async function setLifecycle(db: SQLiteDatabase, nodeId: string, state: Lifecycle): Promise<void> {
  if (state !== "ongoing" && state !== "paused" && state !== "completed") throw new Error("Unsupported state.");
  await editProperties(db, nodeId, "lifecycle_changed", (properties, nodeType) => {
    if (!LIFECYCLE_TYPES.includes(nodeType)) throw new Error("This item type has no lifecycle.");
    properties.lifecycle = state;
  });
}

export async function setTaskAssigneeBulk(db: SQLiteDatabase, taskIds: string[], personId: string | null): Promise<void> {
  if (personId) {
    const person = await withLocalDatabaseLock(() => db.getFirstAsync(
      "SELECT id FROM memory_nodes WHERE id = ? AND node_type = 'person' AND status = 'active'", personId,
    ));
    if (!person) throw new Error("Choose an active person.");
  }
  for (const id of new Set(taskIds)) {
    await editProperties(db, id, "node_updated", (properties, nodeType) => {
      if (nodeType !== "task" && nodeType !== "action") throw new Error("Only tasks and actions can be assigned.");
      if (personId) properties.assignedPersonId = personId;
      else delete properties.assignedPersonId;
    });
  }
}

export interface OpenTask {
  id: string; title: string; status: "todo" | "in_progress"; priority: string; dueDate: string;
  assigneeId: string; blockedBy: string[];
}

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Unfinished tasks: unblocked first, then by priority and due date. */
export async function listOpenTasks(db: SQLiteDatabase): Promise<OpenTask[]> {
  return withLocalDatabaseLock(async () => {
    const rows = await db.getAllAsync<{ id: string; title: string; properties_json: string }>(
      "SELECT id, title, properties_json FROM memory_nodes WHERE status = 'active' AND node_type IN ('task', 'action')",
    );
    const open = new Map<string, OpenTask>();
    for (const row of rows) {
      const properties = parseProperties(row.properties_json) ?? {};
      if (properties.taskStatus === "completed") continue;
      open.set(row.id, {
        id: row.id, title: row.title,
        status: properties.taskStatus === "in_progress" ? "in_progress" : "todo",
        priority: textOf(properties.taskPriority) || "normal",
        dueDate: textOf(properties.dueDate), assigneeId: textOf(properties.assignedPersonId), blockedBy: [],
      });
    }
    const links = await db.getAllAsync<{ source_id: string; target_id: string; relationship_type: string }>(
      "SELECT source_id, target_id, relationship_type FROM memory_relationships WHERE relationship_type IN ('depends on', 'prerequisite for')",
    );
    for (const link of links) {
      const [waiting, blocker] = link.relationship_type === "depends on"
        ? [link.source_id, link.target_id] : [link.target_id, link.source_id];
      const task = open.get(waiting);
      const other = open.get(blocker);
      if (task && other) task.blockedBy.push(other.title);
    }
    return [...open.values()].sort((a, b) =>
      Number(a.blockedBy.length > 0) - Number(b.blockedBy.length > 0)
      || (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2)
      || (a.dueDate || "9999").localeCompare(b.dueDate || "9999")
      || a.title.localeCompare(b.title));
  });
}

export interface Resumption {
  sessions: Array<{ id: string; node_id: string; node_title: string; started_at: string; status: string; context_note: string | null }>;
  tasks: OpenTask[];
  checkpoints: Array<{ id: string; node_id: string; node_title: string; title: string }>;
  events: Array<{ id: string; node_id: string; node_title: string; event_type: string; occurred_at: string }>;
}

/** Where things stand for an item and everything filed under it. */
export async function getResumption(db: SQLiteDatabase, nodeId: string): Promise<Resumption> {
  const tasks = await listOpenTasks(db);
  return withLocalDatabaseLock(async () => {
    const scope = `WITH RECURSIVE scope(id) AS (
      SELECT ? UNION SELECT e.child_id FROM memory_hierarchy_edges e JOIN scope s ON e.parent_id = s.id)`;
    const ids = new Set((await db.getAllAsync<{ id: string }>(`${scope} SELECT id FROM scope`, nodeId)).map((row) => row.id));
    const sessions = await db.getAllAsync<Resumption["sessions"][number]>(
      `${scope} SELECT t.id, t.node_id, n.title AS node_title, t.started_at, t.status, t.context_note
         FROM tracking_sessions t JOIN memory_nodes n ON n.id = t.node_id
        WHERE t.node_id IN (SELECT id FROM scope) ORDER BY t.started_at DESC LIMIT 5`, nodeId,
    );
    const checkpoints = await db.getAllAsync<Resumption["checkpoints"][number]>(
      `${scope} SELECT c.id, c.node_id, n.title AS node_title, c.title
         FROM node_checkpoints c JOIN memory_nodes n ON n.id = c.node_id
        WHERE c.node_id IN (SELECT id FROM scope) AND n.status = 'active'
          AND c.completed_at IS NULL AND c.removed_at IS NULL ORDER BY c.created_at LIMIT 20`, nodeId,
    );
    const events = await db.getAllAsync<Resumption["events"][number]>(
      `${scope} SELECT d.id, d.node_id, n.title AS node_title, d.event_type, d.occurred_at
         FROM domain_events d JOIN memory_nodes n ON n.id = d.node_id
        WHERE d.node_id IN (SELECT id FROM scope) ORDER BY d.occurred_at DESC, d.id DESC LIMIT 15`, nodeId,
    );
    return { sessions, checkpoints, events, tasks: tasks.filter((task) => ids.has(task.id)) };
  });
}
