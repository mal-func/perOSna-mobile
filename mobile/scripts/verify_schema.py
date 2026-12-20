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

    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(initial)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 1

    db.executescript(migration)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 2
    db.executescript(migration_3)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 3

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
        assert reopened.execute("PRAGMA user_version").fetchone()[0] == 3
        assert reopened.execute(
            "SELECT title FROM memory_nodes WHERE id = 'persisted-node'"
        ).fetchone()[0] == "Memory"
        assert reopened.execute("PRAGMA foreign_key_check").fetchall() == []
        reopened.close()

    print("SQLite schema v1-v3, foreign keys, concurrency indexes, append-only guards, transaction rollback, and close/reopen persistence: OK")


if __name__ == "__main__":
    main()
