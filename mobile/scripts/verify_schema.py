from __future__ import annotations

import re
import sqlite3
from pathlib import Path


SCHEMA_PATH = Path(__file__).resolve().parents[1] / "src" / "db" / "schema.ts"


def extract_template(source: str, name: str) -> str:
    match = re.search(
        rf"export const {re.escape(name)} = `([\s\S]*?)`;",
        source,
    )
    if not match:
        raise AssertionError(f"Could not find SQL template {name}")
    return match.group(1)


def expect_integrity_error(connection: sqlite3.Connection, statement: str, values: tuple) -> None:
    try:
        connection.execute(statement, values)
    except sqlite3.IntegrityError:
        return
    raise AssertionError(f"Expected an integrity error for: {statement}")


def main() -> None:
    source = SCHEMA_PATH.read_text(encoding="utf-8")
    initial = extract_template(source, "INITIAL_SCHEMA")
    migration = extract_template(source, "MIGRATION_2")
    migration_3 = extract_template(source, "MIGRATION_3")
    migration_4 = extract_template(source, "MIGRATION_4")
    migration_5 = extract_template(source, "MIGRATION_5")
    migration_6 = extract_template(source, "MIGRATION_6")
    migration_7 = extract_template(source, "MIGRATION_7")
    migration_8 = extract_template(source, "MIGRATION_8")
    migration_9 = extract_template(source, "MIGRATION_9")
    migration_10 = extract_template(source, "MIGRATION_10")
    migration_11 = extract_template(source, "MIGRATION_11")
    migration_12 = extract_template(source, "MIGRATION_12")
    triggers = extract_template(source, "HIERARCHY_TRIGGERS")

    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(initial)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 1

    db.executescript(migration)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 2
    db.executescript(migration_3)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 3
    db.executescript(migration_4)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 4

    required_tables = {
        "memory_nodes",
        "memory_relationships",
        "tracking_sessions",
        "tracking_session_segments",
        "tracking_focus_groups",
        "tracking_focus_group_memberships",
        "tracking_session_corrections",
        "planning_schedules",
        "recurrence_rules",
        "task_occurrences",
        "reminders",
        "domain_events",
        "change_log",
        "inbox_items",
        "sync_metadata",
    }
    actual_tables = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    assert required_tables <= actual_tables
    actual_indexes = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'index'"
        )
    }
    assert {"idx_domain_events_node_time", "idx_domain_events_entity_id_time"} <= actual_indexes
    assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1

    now = "2026-12-17T09:00:00.000Z"
    db.execute(
        "INSERT INTO memory_nodes(id, node_type, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        ("node-1", "activity", "Coding", now, now),
    )
    db.execute(
        "INSERT INTO tracking_focus_groups(id, title, started_at, created_at) VALUES (?, ?, ?, ?)",
        ("group-1", "Deep work", now, now),
    )

    for session_id in ("session-1", "session-2"):
        db.execute(
            """INSERT INTO tracking_sessions
               (id, node_id, title, status, started_at, current_state_since,
                focus_group_id, created_at, updated_at)
               VALUES (?, ?, ?, 'focus', ?, ?, ?, ?, ?)""",
            (session_id, "node-1", session_id, now, now, "group-1", now, now),
        )
        db.execute(
            """INSERT INTO tracking_session_segments
               (id, session_id, mode, started_at, ended_at, created_at)
               VALUES (?, ?, 'focus', ?, NULL, ?)""",
            (f"segment-{session_id}", session_id, now, now),
        )

    # Concurrent focus sessions are valid; only duplicate open segments within
    # the same session are forbidden.
    expect_integrity_error(
        db,
        """INSERT INTO tracking_session_segments
           (id, session_id, mode, started_at, ended_at, created_at)
           VALUES (?, ?, 'background', ?, NULL, ?)""",
        ("duplicate-open", "session-1", now, now),
    )

    db.execute(
        """INSERT INTO tracking_focus_group_memberships
           (id, focus_group_id, session_id, joined_at)
           VALUES (?, ?, ?, ?)""",
        ("membership-1", "group-1", "session-1", now),
    )
    expect_integrity_error(
        db,
        """INSERT INTO tracking_focus_group_memberships
           (id, focus_group_id, session_id, joined_at)
           VALUES (?, ?, ?, ?)""",
        ("membership-2", "group-1", "session-1", now),
    )

    expect_integrity_error(
        db,
        """INSERT INTO tracking_session_segments
           (id, session_id, mode, started_at, ended_at, created_at)
           VALUES (?, ?, 'focus', ?, NULL, ?)""",
        ("orphan-segment", "missing-session", now, now),
    )

    db.execute(
        """INSERT INTO tracking_session_corrections
           (id, session_id, reason, segments_json, corrected_at)
           VALUES (?, ?, ?, ?, ?)""",
        ("correction-1", "session-1", "Timer correction", "[]", now),
    )
    expect_integrity_error(
        db,
        "UPDATE tracking_session_corrections SET reason = ? WHERE id = ?",
        ("rewritten", "correction-1"),
    )
    expect_integrity_error(
        db,
        "DELETE FROM tracking_session_corrections WHERE id = ?",
        ("correction-1",),
    )

    db.execute(
        """INSERT INTO domain_events
           (id, event_type, entity_type, entity_id, occurred_at, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        ("event-1", "session_started", "session", "session-1", now, now),
    )
    expect_integrity_error(
        db,
        "UPDATE domain_events SET event_type = ? WHERE id = ?",
        ("rewritten", "event-1"),
    )
    expect_integrity_error(
        db,
        "DELETE FROM domain_events WHERE id = ?",
        ("event-1",),
    )

    # The Home overview must rank life areas by activity anywhere in their
    # nested hierarchy, not alphabetically or by a stale hard-coded list.
    for node_id, node_type, title in (
        ("area-research", "life_area", "Research"),
        ("area-health", "life_area", "Health"),
        ("nested-subject", "subject", "Memory"),
        ("nested-task", "task", "Read paper"),
    ):
        db.execute(
            """INSERT INTO memory_nodes(id, node_type, title, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)""",
            (node_id, node_type, title, now, now),
        )
    db.execute(
        """INSERT INTO memory_relationships
           (id, source_id, target_id, relationship_type, created_at)
           VALUES (?, ?, ?, 'contains', ?)""",
        ("area-link", "area-research", "nested-subject", now),
    )
    db.execute(
        """INSERT INTO memory_relationships
           (id, source_id, target_id, relationship_type, created_at)
           VALUES (?, ?, ?, 'contains', ?)""",
        ("nested-link", "nested-subject", "nested-task", now),
    )
    db.execute(
        """INSERT INTO domain_events
           (id, event_type, entity_type, entity_id, node_id, occurred_at, recorded_at)
           VALUES (?, 'session_completed', 'session', ?, ?, ?, ?)""",
        ("nested-event", "nested-session", "nested-task", now, now),
    )
    db.execute(
        """INSERT INTO tracking_sessions
           (id, node_id, title, status, started_at, ended_at, created_at, updated_at)
           VALUES (?, ?, ?, 'completed', ?, ?, ?, ?)""",
        ("nested-session", "nested-task", "Read paper", now, now, now, now),
    )
    area_usage = db.execute(
        """WITH RECURSIVE area_descendants(area_id, node_id) AS (
             SELECT id, id FROM memory_nodes
              WHERE node_type = 'life_area' AND status = 'active'
             UNION
             SELECT d.area_id, r.target_id
               FROM area_descendants d
               JOIN memory_relationships r
                 ON r.source_id = d.node_id AND r.relationship_type = 'contains'
               JOIN memory_nodes child ON child.id = r.target_id AND child.status = 'active'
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
           SELECT a.id, u.last_activity_at, COALESCE(u.session_count, 0)
             FROM memory_nodes a
             LEFT JOIN area_usage u ON u.area_id = a.id
            WHERE a.node_type = 'life_area' AND a.status = 'active'
            ORDER BY (u.last_activity_at IS NULL) ASC,
                     u.last_activity_at DESC, u.session_count DESC,
                     a.title COLLATE NOCASE"""
    ).fetchall()
    assert area_usage[0] == ("area-research", now, 1)
    assert area_usage[1][0] == "area-health"

    links_before = db.execute("SELECT COUNT(*) FROM memory_relationships").fetchone()[0]
    db.executescript(migration_5)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 5
    db.executescript(migration_6)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 6
    assert "context_note" in {row[1] for row in db.execute("PRAGMA table_info(tracking_sessions)")}
    assert "node_attachments" in {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert db.execute("SELECT context_note FROM tracking_sessions WHERE id = 'session-1'").fetchone() == (None,)
    db.execute(
        "INSERT INTO node_attachments (id, node_id, file_name, mime_type, size_bytes, content_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ("attachment-schema-check", "nested-task", "reference.txt", "text/plain", 5, "aGVsbG8=", now),
    )
    assert db.execute("SELECT content_base64 FROM node_attachments WHERE id = 'attachment-schema-check'").fetchone() == ("aGVsbG8=",)
    assert db.execute("SELECT COUNT(*) FROM memory_relationships").fetchone()[0] == links_before
    expect_integrity_error(
        db,
        """INSERT INTO memory_relationships
           (id, source_id, target_id, relationship_type, created_at)
           VALUES (?, ?, ?, 'contains', ?)""",
        ("second-parent", "area-health", "nested-subject", now),
    )

    db.executescript(migration_7)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 7
    expect_integrity_error(
        db,
        """INSERT INTO node_checkpoints (id, node_id, title, created_at, updated_at)
           VALUES (?, 'missing', 'x', ?, ?)""",
        ("orphan-checkpoint", now, now),
    )

    db.executescript(migration_8)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 8

    db.executescript(migration_9)
    db.executescript(triggers)
    db.executescript(migration_10)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 10
    current_tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {"resource_types", "resource_entries", "people", "action_people"} <= current_tables
    db.executescript(migration_11)
    db.executescript(migration_12)
    ledger_tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {"resource_transactions", "items", "item_action_links", "item_usage_events", "metric_definitions", "metric_observations"} <= ledger_tables
    assert "idx_memory_nodes_status_type_updated" in {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}

    # Exercise a file-backed database as well as the in-memory schema. This
    # catches assumptions that only hold for a single connection and verifies
    # that committed local state survives closing and reopening the database.
    import tempfile

    with tempfile.NamedTemporaryFile(suffix=".db") as handle:
        persistent = sqlite3.connect(handle.name)
        persistent.execute("PRAGMA foreign_keys = ON")
        persistent.executescript(initial)
        persistent.executescript(migration)
        persistent.executescript(migration_3)
        persistent.executescript(migration_4)
        persistent.executescript(migration_5)
        persistent.executescript(migration_6)
        persistent.executescript(migration_7)
        persistent.executescript(migration_8)
        persistent.executescript(migration_9)
        persistent.executescript(triggers)
        persistent.executescript(migration_10)
        persistent.executescript(migration_11)
        persistent.executescript(migration_12)
        persistent.execute("PRAGMA user_version = 12")
        persistent.execute(
            "INSERT INTO memory_nodes(id, node_type, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ("persisted-node", "subject", "Memory", now, now),
        )
        persistent.commit()

        # A failed multi-row write must not leave a partial local operation.
        try:
            with persistent:
                persistent.execute(
                    "INSERT INTO memory_nodes(id, node_type, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    ("rolled-back-node", "task", "Should roll back", now, now),
                )
                persistent.execute(
                    """INSERT INTO tracking_session_segments
                       (id, session_id, mode, started_at, ended_at, created_at)
                       VALUES (?, ?, 'focus', ?, NULL, ?)""",
                    ("invalid-segment", "missing-session", now, now),
                )
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError("Expected the invalid foreign key to roll back the transaction")

        assert persistent.execute(
            "SELECT COUNT(*) FROM memory_nodes WHERE id = 'rolled-back-node'"
        ).fetchone()[0] == 0
        persistent.close()

        reopened = sqlite3.connect(handle.name)
        reopened.execute("PRAGMA foreign_keys = ON")
        assert reopened.execute("PRAGMA user_version").fetchone()[0] == 12
        assert reopened.execute(
            "SELECT title FROM memory_nodes WHERE id = 'persisted-node'"
        ).fetchone()[0] == "Memory"
        assert reopened.execute("PRAGMA foreign_key_check").fetchall() == []
        reopened.close()

    print("SQLite schema v1-v12, foreign keys, concurrency indexes, append-only guards, transaction rollback, and close/reopen persistence: OK")


if __name__ == "__main__":
    main()
