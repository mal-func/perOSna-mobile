import type { SQLiteDatabase } from "expo-sqlite";
const TABLES = ["memory_nodes","memory_relationships","tracking_focus_groups","tracking_sessions","tracking_session_segments","tracking_focus_group_memberships","user_tracking_state","planning_schedules","recurrence_rules","task_occurrences","reminders","domain_events","change_log","inbox_items","tracking_session_corrections"] as const;
export interface LocalBackup { format: "perosna-local-backup"; version: 1; exportedAt: string; tables: Record<string, Record<string, unknown>[]>; }
export async function exportLocalBackup(db: SQLiteDatabase): Promise<string> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const table of TABLES) tables[table] = await db.getAllAsync<Record<string, unknown>>(`SELECT * FROM "${table}"`);
  // Native notification identifiers are device-local and cannot be restored on another installation.
  tables.reminders = (tables.reminders ?? []).map((row) => ({
    ...row,
    delivery_channel: "local_notification",
    status: row.status === "scheduled" ? "cancelled" : row.status,
  }));
  return JSON.stringify({ format: "perosna-local-backup", version: 1, exportedAt: new Date().toISOString(), tables } satisfies LocalBackup);
}
export async function importLocalBackup(db: SQLiteDatabase, raw: string): Promise<{ inserted: number; skipped: number }> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("This is not valid JSON."); }
  if (!parsed || typeof parsed !== "object") throw new Error("Backup is not an object.");
  const backup = parsed as Partial<LocalBackup>;
  if (backup.format !== "perosna-local-backup" || backup.version !== 1 || !backup.tables || typeof backup.tables !== "object") throw new Error("Unsupported PerOSna backup format or version.");
  for (const table of Object.keys(backup.tables)) {
    if (!(TABLES as readonly string[]).includes(table)) throw new Error(`Unsupported table: ${table}`);
    if (!Array.isArray(backup.tables[table])) throw new Error(`Malformed table: ${table}`);
  }
  let inserted = 0, skipped = 0;
  await db.withTransactionAsync(async () => {
    for (const table of TABLES) {
      const rows = backup.tables?.[table] ?? [];
      const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info("${table}")`);
      const allowed = new Set(columns.map((column) => column.name));
      for (const row of rows) {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Invalid row in ${table}.`);
        const keys = Object.keys(row);
        if (!keys.length || keys.some((key) => !allowed.has(key))) throw new Error(`Unknown column in ${table}.`);
        const values = keys.map((key) => {
          const value = row[key];
          if (value === null || typeof value === "string" || typeof value === "number") return value;
          throw new Error(`Unsupported value in ${table}.`);
        });
        const result = await db.runAsync(`INSERT OR IGNORE INTO "${table}" (${keys.map((key) => `"${key}"`).join(",")}) VALUES (${keys.map(() => "?").join(",")})`, ...values);
        if (result.changes) inserted += 1; else skipped += 1;
      }
    }
  });
  return { inserted, skipped };
}
