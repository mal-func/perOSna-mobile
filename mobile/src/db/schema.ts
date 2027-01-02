export const DATABASE_VERSION = 12;

export const INITIAL_SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memory_nodes (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_type TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT,
  properties_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_nodes_owner_type
  ON memory_nodes(owner_id, node_type, status, title);

CREATE TABLE IF NOT EXISTS memory_relationships (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  source_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  properties_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  CHECK (source_id <> target_id)
);

CREATE INDEX IF NOT EXISTS idx_memory_relationships_source
  ON memory_relationships(owner_id, source_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_memory_relationships_target
  ON memory_relationships(owner_id, target_id, relationship_type);

CREATE TABLE IF NOT EXISTS tracking_focus_groups (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  title TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracking_focus_groups_owner_open
  ON tracking_focus_groups(owner_id, ended_at);

CREATE TABLE IF NOT EXISTS tracking_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_id TEXT REFERENCES memory_nodes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('focus', 'background', 'paused', 'completed')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  current_state_since TEXT,
  focus_group_id TEXT REFERENCES tracking_focus_groups(id) ON DELETE SET NULL,
  persistent_background INTEGER NOT NULL DEFAULT 0 CHECK (persistent_background IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status IN ('focus', 'background') AND current_state_since IS NOT NULL AND ended_at IS NULL)
    OR (status = 'paused' AND current_state_since IS NULL AND ended_at IS NULL)
    OR (status = 'completed' AND current_state_since IS NULL AND ended_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_tracking_sessions_owner_status
  ON tracking_sessions(owner_id, status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracking_sessions_node_started
  ON tracking_sessions(node_id, started_at DESC);

CREATE TABLE IF NOT EXISTS tracking_session_segments (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  session_id TEXT NOT NULL REFERENCES tracking_sessions(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('focus', 'background')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS idx_tracking_segments_owner_range
  ON tracking_session_segments(owner_id, started_at, ended_at);
CREATE INDEX IF NOT EXISTS idx_tracking_segments_session_range
  ON tracking_session_segments(session_id, started_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracking_one_open_segment_per_session
  ON tracking_session_segments(session_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS tracking_focus_group_memberships (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  focus_group_id TEXT NOT NULL REFERENCES tracking_focus_groups(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES tracking_sessions(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  left_at TEXT,
  CHECK (left_at IS NULL OR left_at >= joined_at)
);

CREATE INDEX IF NOT EXISTS idx_tracking_membership_group
  ON tracking_focus_group_memberships(focus_group_id, joined_at);
CREATE INDEX IF NOT EXISTS idx_tracking_membership_session
  ON tracking_focus_group_memberships(session_id, joined_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracking_one_active_group_per_session
  ON tracking_focus_group_memberships(session_id) WHERE left_at IS NULL;

CREATE TABLE IF NOT EXISTS user_tracking_state (
  user_id TEXT PRIMARY KEY NOT NULL,
  tracking_started_at TEXT,
  current_focus_group_id TEXT REFERENCES tracking_focus_groups(id) ON DELETE SET NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO user_tracking_state(user_id, tracking_started_at, revision, updated_at)
VALUES ('local-user', NULL, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE IF NOT EXISTS planning_schedules (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_id TEXT REFERENCES memory_nodes(id) ON DELETE CASCADE,
  schedule_kind TEXT NOT NULL CHECK (schedule_kind IN ('period', 'time_block', 'deadline', 'availability')),
  planned_start_at TEXT,
  planned_end_at TEXT,
  planned_start_date TEXT,
  planned_end_date TEXT,
  deadline_at TEXT,
  target_duration_seconds INTEGER CHECK (target_duration_seconds IS NULL OR target_duration_seconds >= 0),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'superseded')),
  idempotency_key TEXT,
  request_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (schedule_kind = 'availability' AND node_id IS NULL AND deadline_at IS NULL AND target_duration_seconds IS NULL)
    OR (schedule_kind <> 'availability' AND node_id IS NOT NULL)
  ),
  CHECK (planned_end_at IS NULL OR planned_start_at IS NULL OR planned_end_at >= planned_start_at),
  CHECK (planned_end_date IS NULL OR planned_start_date IS NULL OR planned_end_date >= planned_start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_schedule_idempotency
  ON planning_schedules(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_planning_schedules_window
  ON planning_schedules(owner_id, planned_start_at, planned_end_at);
CREATE INDEX IF NOT EXISTS idx_planning_schedules_node
  ON planning_schedules(owner_id, node_id);

CREATE TABLE IF NOT EXISTS recurrence_rules (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'custom')),
  interval INTEGER NOT NULL DEFAULT 1 CHECK (interval >= 1),
  by_weekday_json TEXT,
  local_time TEXT,
  timezone TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  max_occurrences INTEGER CHECK (max_occurrences IS NULL OR max_occurrences >= 1),
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  reminder_offset_seconds INTEGER CHECK (reminder_offset_seconds IS NULL OR reminder_offset_seconds >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  idempotency_key TEXT,
  request_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recurrence_rule_idempotency
  ON recurrence_rules(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recurrence_rules_node_status
  ON recurrence_rules(owner_id, node_id, status);

CREATE TABLE IF NOT EXISTS task_occurrences (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  recurrence_rule_id TEXT NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  schedule_id TEXT REFERENCES planning_schedules(id) ON DELETE SET NULL,
  occurrence_key TEXT NOT NULL,
  scheduled_date TEXT,
  scheduled_start_at TEXT,
  scheduled_end_at TEXT,
  deadline_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'skipped', 'dismissed', 'overdue', 'rescheduled')),
  completed_at TEXT,
  rescheduled_from_occurrence_id TEXT REFERENCES task_occurrences(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (scheduled_end_at IS NULL OR scheduled_start_at IS NULL OR scheduled_end_at >= scheduled_start_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_occurrence_rule_key
  ON task_occurrences(owner_id, recurrence_rule_id, occurrence_key);
CREATE INDEX IF NOT EXISTS idx_task_occurrences_start
  ON task_occurrences(owner_id, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_task_occurrences_date
  ON task_occurrences(owner_id, scheduled_date);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  occurrence_id TEXT REFERENCES task_occurrences(id) ON DELETE CASCADE,
  schedule_id TEXT REFERENCES planning_schedules(id) ON DELETE CASCADE,
  fire_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'due', 'delivered', 'snoozed', 'dismissed', 'cancelled', 'failed')),
  snoozed_until TEXT,
  delivery_channel TEXT NOT NULL DEFAULT 'local_notification',
  idempotency_key TEXT,
  delivery_revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((occurrence_id IS NOT NULL) <> (schedule_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reminders_idempotency
  ON reminders(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reminders_due
  ON reminders(owner_id, status, fire_at);

CREATE TABLE IF NOT EXISTS domain_events (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  node_id TEXT,
  session_id TEXT,
  occurrence_id TEXT,
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_domain_events_idempotency
  ON domain_events(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_domain_events_owner_time
  ON domain_events(owner_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_domain_events_entity_time
  ON domain_events(owner_id, entity_type, entity_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_domain_events_session_time
  ON domain_events(owner_id, session_id, occurred_at);

CREATE TRIGGER IF NOT EXISTS domain_events_no_update
BEFORE UPDATE ON domain_events BEGIN
  SELECT RAISE(ABORT, 'domain_events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS domain_events_no_delete
BEFORE DELETE ON domain_events BEGIN
  SELECT RAISE(ABORT, 'domain_events are append-only');
END;

CREATE TABLE IF NOT EXISTS change_log (
  id TEXT PRIMARY KEY NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete', 'transition', 'correction')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  server_version TEXT
);

CREATE INDEX IF NOT EXISTS idx_change_log_sync_queue
  ON change_log(sync_status, created_at);
CREATE INDEX IF NOT EXISTS idx_change_log_entity
  ON change_log(entity_type, entity_id, created_at);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  body TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'processed', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inbox_items_owner_status
  ON inbox_items(owner_id, status, created_at DESC);

PRAGMA user_version = 1;
`;

export const MIGRATION_2 = `
ALTER TABLE tracking_sessions ADD COLUMN inactivity_reviewed_at TEXT;

CREATE TABLE IF NOT EXISTS tracking_session_corrections (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  session_id TEXT NOT NULL REFERENCES tracking_sessions(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  segments_json TEXT NOT NULL,
  corrected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracking_corrections_session_time
  ON tracking_session_corrections(session_id, corrected_at DESC);

CREATE TRIGGER IF NOT EXISTS tracking_corrections_no_update
BEFORE UPDATE ON tracking_session_corrections BEGIN
  SELECT RAISE(ABORT, 'tracking_session_corrections are append-only');
END;

CREATE TRIGGER IF NOT EXISTS tracking_corrections_no_delete
BEFORE DELETE ON tracking_session_corrections BEGIN
  SELECT RAISE(ABORT, 'tracking_session_corrections are append-only');
END;

PRAGMA user_version = 2;
`;

export const MIGRATION_3 = `
CREATE TABLE IF NOT EXISTS sync_metadata (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

PRAGMA user_version = 3;
`;

export const MIGRATION_4 = `
-- Support fast activity-history lookups for node detail and Home's
-- hierarchical domain recency summaries.
CREATE INDEX IF NOT EXISTS idx_domain_events_node_time
  ON domain_events(node_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_domain_events_entity_id_time
  ON domain_events(entity_id, occurred_at);

PRAGMA user_version = 4;
`;

// Triggers guard new writes only. Hierarchy rows created before this migration
// are preserved as they are.
export const MIGRATION_5 = `
CREATE VIEW IF NOT EXISTS memory_hierarchy_edges AS
  SELECT id, source_id AS parent_id, target_id AS child_id
    FROM memory_relationships WHERE relationship_type = 'contains'
  UNION ALL
  SELECT id, target_id AS parent_id, source_id AS child_id
    FROM memory_relationships WHERE relationship_type = 'part of';

CREATE TRIGGER IF NOT EXISTS memory_hierarchy_guard_insert
BEFORE INSERT ON memory_relationships
WHEN NEW.relationship_type IN ('contains', 'part of')
 AND NOT EXISTS (SELECT 1 FROM memory_relationships WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'hierarchy: this item already has a parent')
   WHERE EXISTS (SELECT 1 FROM memory_hierarchy_edges e
                  WHERE e.child_id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END AND e.id <> NEW.id);
  SELECT RAISE(ABORT, 'hierarchy: this parent type cannot contain that item type')
    FROM memory_nodes p, memory_nodes c
   WHERE p.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END AND c.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
     AND NOT CASE
       WHEN c.node_type = 'life_area' THEN 0
       WHEN c.node_type IN ('subject', 'pursuit', 'project', 'activity')
         THEN p.node_type IN ('life_area', 'subject', 'pursuit', 'project')
       WHEN c.node_type IN ('task', 'action') THEN p.node_type = 'activity'
       WHEN c.node_type = 'topic'
         THEN p.node_type IN ('life_area', 'subject', 'pursuit', 'project', 'activity', 'topic')
       WHEN c.node_type = 'chapter'
         THEN p.node_type IN ('subject', 'pursuit', 'project', 'topic', 'chapter')
       ELSE p.node_type IN ('life_area', 'subject', 'pursuit', 'project', 'activity', 'task', 'action', 'topic', 'chapter')
     END;
  SELECT RAISE(ABORT, 'hierarchy: an item cannot be placed inside itself')
   WHERE EXISTS (
     WITH RECURSIVE ancestors(id) AS (
       SELECT CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END
       UNION
       SELECT e.parent_id FROM memory_hierarchy_edges e
         JOIN ancestors a ON e.child_id = a.id
        WHERE e.id <> NEW.id
     )
     SELECT 1 FROM ancestors WHERE id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
   );
END;

CREATE TRIGGER IF NOT EXISTS memory_hierarchy_guard_update
BEFORE UPDATE OF source_id, target_id, relationship_type ON memory_relationships
WHEN NEW.relationship_type IN ('contains', 'part of')
BEGIN
  SELECT RAISE(ABORT, 'hierarchy: this item already has a parent')
   WHERE EXISTS (SELECT 1 FROM memory_hierarchy_edges e
                  WHERE e.child_id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END AND e.id <> NEW.id);
  SELECT RAISE(ABORT, 'hierarchy: this parent type cannot contain that item type')
    FROM memory_nodes p, memory_nodes c
   WHERE p.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END AND c.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
     AND NOT CASE
       WHEN c.node_type = 'life_area' THEN 0
       WHEN c.node_type IN ('subject', 'pursuit', 'project', 'activity')
         THEN p.node_type IN ('life_area', 'subject', 'pursuit', 'project')
       WHEN c.node_type IN ('task', 'action') THEN p.node_type = 'activity'
       WHEN c.node_type = 'topic'
         THEN p.node_type IN ('life_area', 'subject', 'pursuit', 'project', 'activity', 'topic')
       WHEN c.node_type = 'chapter'
         THEN p.node_type IN ('subject', 'pursuit', 'project', 'topic', 'chapter')
       ELSE p.node_type IN ('life_area', 'subject', 'pursuit', 'project', 'activity', 'task', 'action', 'topic', 'chapter')
     END;
  SELECT RAISE(ABORT, 'hierarchy: an item cannot be placed inside itself')
   WHERE EXISTS (
     WITH RECURSIVE ancestors(id) AS (
       SELECT CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END
       UNION
       SELECT e.parent_id FROM memory_hierarchy_edges e
         JOIN ancestors a ON e.child_id = a.id
        WHERE e.id <> NEW.id
     )
     SELECT 1 FROM ancestors WHERE id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
   );
END;

PRAGMA user_version = 5;
`;

export const MIGRATION_6 = `
-- Session-specific context is distinct from the durable context on its node.
ALTER TABLE tracking_sessions ADD COLUMN context_note TEXT;

-- Small local resource files are stored in SQLite so encrypted backups remain
-- self-contained and restore does not depend on app-private filesystem paths.
CREATE TABLE IF NOT EXISTS node_attachments (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  content_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_node_attachments_node
  ON node_attachments(owner_id, node_id, created_at DESC);

PRAGMA user_version = 6;
`;

export const MIGRATION_7 = `
CREATE TABLE IF NOT EXISTS node_checkpoints (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'local-user',
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  removed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_node_checkpoints_node
  ON node_checkpoints(node_id, created_at);

PRAGMA user_version = 7;
`;

// NULL means the default threshold.
export const MIGRATION_8 = `
ALTER TABLE user_tracking_state ADD COLUMN inactivity_threshold_seconds INTEGER
  CHECK (inactivity_threshold_seconds IS NULL OR inactivity_threshold_seconds >= 60);

PRAGMA user_version = 8;
`;

/** Three levels and resource usage. Existing rows are converted by normalizeHierarchy. */
export const MIGRATION_9 = `
DROP TRIGGER IF EXISTS memory_hierarchy_guard_insert;
DROP TRIGGER IF EXISTS memory_hierarchy_guard_update;

CREATE TABLE IF NOT EXISTS resource_types (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  unit TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resource_entries (
  id TEXT PRIMARY KEY NOT NULL,
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  resource_type_id TEXT NOT NULL REFERENCES resource_types(id),
  amount REAL NOT NULL CHECK (amount > 0),
  note TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_resource_entries_node ON resource_entries(node_id, resource_type_id);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS action_people (
  id TEXT PRIMARY KEY NOT NULL,
  node_id TEXT NOT NULL REFERENCES memory_nodes(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id),
  created_at TEXT NOT NULL,
  removed_at TEXT,
  UNIQUE (node_id, person_id)
);
CREATE INDEX IF NOT EXISTS idx_action_people_person ON action_people(person_id);
INSERT OR IGNORE INTO resource_types (id, name, unit, created_at)
  VALUES ('resource-money', 'Money', '₹', '2026-12-24T00:00:00.000Z');
`;

/** Version 10 adds an index for lifecycle-aware node views. */
export const MIGRATION_10 = `
CREATE INDEX IF NOT EXISTS idx_memory_nodes_status_type_updated
  ON memory_nodes(status, node_type, updated_at DESC);
PRAGMA user_version = 10;
`;

/**
 * Version 11: an append-only resource ledger, items and metrics. Balances are
 * sums of ledger rows. No PRAGMA here: the caller records the version after
 * the older resource entries have been copied into the ledger.
 */
export const MIGRATION_11 = `
CREATE TABLE IF NOT EXISTS resource_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  resource_type_id TEXT NOT NULL REFERENCES resource_types(id),
  kind TEXT NOT NULL CHECK (kind IN ('opening', 'addition', 'consumption', 'adjustment', 'reversal')),
  delta REAL NOT NULL CHECK (delta <> 0),
  node_id TEXT REFERENCES memory_nodes(id),
  note TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reverses_id TEXT UNIQUE REFERENCES resource_transactions(id)
);
CREATE INDEX IF NOT EXISTS idx_resource_transactions_type ON resource_transactions(resource_type_id, occurred_at);
CREATE TRIGGER IF NOT EXISTS resource_transactions_no_update
BEFORE UPDATE ON resource_transactions BEGIN SELECT RAISE(ABORT, 'resource_transactions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS resource_transactions_no_delete
BEFORE DELETE ON resource_transactions BEGIN SELECT RAISE(ABORT, 'resource_transactions are append-only'); END;

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category TEXT,
  description TEXT,
  origin_node_id TEXT NOT NULL REFERENCES memory_nodes(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS item_action_links (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  node_id TEXT NOT NULL REFERENCES memory_nodes(id),
  created_at TEXT NOT NULL,
  removed_at TEXT,
  UNIQUE (node_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_item_links_item ON item_action_links(item_id);
CREATE TABLE IF NOT EXISTS item_usage_events (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id),
  node_id TEXT NOT NULL REFERENCES memory_nodes(id),
  note TEXT,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_item_usage_item ON item_usage_events(item_id, occurred_at);

CREATE TABLE IF NOT EXISTS metric_definitions (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  unit TEXT NOT NULL,
  value_type TEXT NOT NULL DEFAULT 'number' CHECK (value_type IN ('number', 'duration')),
  aggregation TEXT NOT NULL CHECK (aggregation IN ('sum', 'latest', 'average', 'daily_average')),
  pinned INTEGER NOT NULL DEFAULT 1 CHECK (pinned IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS metric_observations (
  id TEXT PRIMARY KEY NOT NULL,
  metric_id TEXT NOT NULL REFERENCES metric_definitions(id),
  value REAL NOT NULL,
  node_id TEXT REFERENCES memory_nodes(id),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_metric_observations_metric ON metric_observations(metric_id, occurred_at);
`;

export const HIERARCHY_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS memory_hierarchy_guard_insert
BEFORE INSERT ON memory_relationships
WHEN NEW.relationship_type IN ('contains', 'part of')
 AND NOT EXISTS (SELECT 1 FROM memory_relationships WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'hierarchy: this item already has a parent')
   WHERE EXISTS (SELECT 1 FROM memory_hierarchy_edges e
                  WHERE e.child_id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END AND e.id <> NEW.id);
  SELECT RAISE(ABORT, 'hierarchy: this parent type cannot contain that item type')
    FROM memory_nodes p, memory_nodes c
   WHERE p.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END
     AND c.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
     AND NOT CASE
       WHEN c.node_type = 'life_area' THEN 0
       WHEN c.node_type = 'activity' THEN p.node_type = 'life_area'
       WHEN c.node_type IN ('task', 'action') THEN p.node_type = 'activity'
       ELSE p.node_type IN ('action', 'task')
     END;
END;

CREATE TRIGGER IF NOT EXISTS memory_hierarchy_guard_update
BEFORE UPDATE OF source_id, target_id, relationship_type ON memory_relationships
WHEN NEW.relationship_type IN ('contains', 'part of')
BEGIN
  SELECT RAISE(ABORT, 'hierarchy: this item already has a parent')
   WHERE EXISTS (SELECT 1 FROM memory_hierarchy_edges e
                  WHERE e.child_id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END AND e.id <> NEW.id);
  SELECT RAISE(ABORT, 'hierarchy: this parent type cannot contain that item type')
    FROM memory_nodes p, memory_nodes c
   WHERE p.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.source_id ELSE NEW.target_id END
     AND c.id = CASE NEW.relationship_type WHEN 'contains' THEN NEW.target_id ELSE NEW.source_id END
     AND NOT CASE
       WHEN c.node_type = 'life_area' THEN 0
       WHEN c.node_type = 'activity' THEN p.node_type = 'life_area'
       WHEN c.node_type IN ('task', 'action') THEN p.node_type = 'activity'
       ELSE p.node_type IN ('action', 'task')
     END;
END;
`;

/**
 * Version 12: recurring money and period budgets. A rule is an expectation and an
 * allocation is an earmark; neither moves a balance. Only ledger rows do. Expected
 * occurrences are derived from the rule, so only skips are stored.
 */
export const MIGRATION_12 = `
CREATE TABLE IF NOT EXISTS money_rules (
  id TEXT PRIMARY KEY NOT NULL,
  resource_type_id TEXT NOT NULL REFERENCES resource_types(id),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount REAL NOT NULL CHECK (amount > 0),
  label TEXT NOT NULL CHECK (length(trim(label)) > 0),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  interval INTEGER NOT NULL DEFAULT 1 CHECK (interval >= 1),
  start_date TEXT NOT NULL,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  paused_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS money_skips (
  id TEXT PRIMARY KEY NOT NULL,
  rule_id TEXT NOT NULL REFERENCES money_rules(id),
  occurrence_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resource_budgets (
  id TEXT PRIMARY KEY NOT NULL,
  resource_type_id TEXT NOT NULL REFERENCES resource_types(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL CHECK (end_date >= start_date),
  amount REAL NOT NULL CHECK (amount >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget_allocations (
  id TEXT PRIMARY KEY NOT NULL,
  budget_id TEXT NOT NULL REFERENCES resource_budgets(id),
  node_id TEXT NOT NULL REFERENCES memory_nodes(id),
  amount REAL NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_budget_allocations_budget ON budget_allocations(budget_id);
PRAGMA user_version = 12;
`;

/** Safe to run at every start: they add no columns and change no rows. The earlier
 * relationship indexes begin with owner_id, which the hierarchy view never filters on,
 * so finding each item's parent read the whole table once per item. */
export const PERFORMANCE_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_memory_relationships_by_source ON memory_relationships(source_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_memory_relationships_by_target ON memory_relationships(target_id, relationship_type);
`;
