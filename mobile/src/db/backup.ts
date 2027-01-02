import type { SQLiteDatabase } from "expo-sqlite";
import { DATABASE_VERSION, HIERARCHY_TRIGGERS } from "./schema";
import { normalizeHierarchy } from "./threeLevels";
import { moveEntriesToLedger } from "./ledger";
import { getRandomBytes } from "expo-crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { fromByteArray, toByteArray } from "base64-js";

const TABLES = ["memory_nodes","node_checkpoints","node_attachments","memory_relationships","tracking_focus_groups","tracking_sessions","tracking_session_segments","tracking_focus_group_memberships","user_tracking_state","planning_schedules","recurrence_rules","task_occurrences","reminders","domain_events","change_log","inbox_items","tracking_session_corrections","resource_types","resource_entries","people","action_people","resource_transactions","items","item_action_links","item_usage_events","metric_definitions","metric_observations","money_rules","money_skips","resource_budgets","budget_allocations"] as const;
export interface LocalBackup { format: "perosna-local-backup"; version: 1; schemaVersion?: number; exportedAt: string; tables: Record<string, Record<string, unknown>[]>; }
interface EncryptedBackup {
  format: "perosna-encrypted-backup"; version: 1; cipher: "xchacha20-poly1305";
  kdf: "pbkdf2-sha256"; iterations: 310000; salt: string; nonce: string; ciphertext: string;
}
/** demoted: parent links that conflicted and were kept as "related to" cross-links. */
export interface ImportResult { inserted: number; skipped: number; demoted?: number; }
function assertPassphrase(passphrase: string): void {
  if (passphrase.trim().length < 12) throw new Error("Use a backup passphrase of at least 12 characters.");
}
export async function exportLocalBackup(db: SQLiteDatabase): Promise<string> {
  // Read every table from one SQLite snapshot. Without a read transaction, a
  // write between two SELECTs could produce a backup with mismatched foreign
  // keys or a domain event whose entity row is from a different point in time.
  let snapshot: Record<string, Record<string, unknown>[]> = {};
  await db.withExclusiveTransactionAsync(async (transaction) => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (const table of TABLES) {
      tables[table] = await transaction.getAllAsync<Record<string, unknown>>(`SELECT * FROM "${table}"`);
    }
    snapshot = tables;
  });

  // Native notification identifiers are device-local. Preserve the user's
  // reminder intent but clear the OS identifier so the receiving installation
  // can schedule it again after permission is granted.
  snapshot.reminders = (snapshot.reminders ?? []).map((row) => ({
    ...row,
    delivery_channel: "local_notification",
    status: row.status === "failed" ? "scheduled" : row.status,
  }));
  return JSON.stringify({ format: "perosna-local-backup", version: 1, schemaVersion: DATABASE_VERSION, exportedAt: new Date().toISOString(), tables: snapshot } satisfies LocalBackup);
}
type BackupValue = string | number | null;
type BackupRow = Record<string, BackupValue>;

function parseBackup(raw: string): LocalBackup {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("This is not valid JSON."); }
  if (!parsed || typeof parsed !== "object") throw new Error("Backup is not an object.");
  const backup = parsed as Partial<LocalBackup>;
  if (backup.format !== "perosna-local-backup" || backup.version !== 1 || !backup.tables || typeof backup.tables !== "object" || Array.isArray(backup.tables)) throw new Error("Unsupported PerOSna backup format or version.");
  // Backups made before schemaVersion was recorded are accepted.
  if (backup.schemaVersion !== undefined && !(backup.schemaVersion <= DATABASE_VERSION)) {
    throw new Error("This backup was made by a newer version of PerOSna. Update the app, then restore it.");
  }
  for (const [table, rows] of Object.entries(backup.tables)) {
    if (!(TABLES as readonly string[]).includes(table)) throw new Error(`Unsupported table: ${table}`);
    if (!Array.isArray(rows)) throw new Error(`Malformed table: ${table}`);
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row) || !Object.keys(row).length) throw new Error(`Invalid row in ${table}.`);
      for (const value of Object.values(row)) {
        if (value !== null && typeof value !== "string" && typeof value !== "number") throw new Error(`Unsupported value in ${table}.`);
      }
    }
  }
  return backup as LocalBackup;
}

async function foreignKeyViolations(db: SQLiteDatabase): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ table: string; rowid: number; parent: string; fkid: number }>("PRAGMA foreign_key_check");
  return new Set(rows.map((row) => `${row.table}:${row.rowid}:${row.parent}:${row.fkid}`));
}

export async function importLocalBackup(db: SQLiteDatabase, raw: string): Promise<ImportResult> {
  const backup = parseBackup(raw);
  let inserted = 0, skipped = 0, demoted = 0;
  await db.withExclusiveTransactionAsync(async (transaction) => {
    // Exclusive transactions use their own connection, where foreign keys may
    // be off, so referential integrity is checked explicitly before commit.
    const violationsBefore = await foreignKeyViolations(transaction);
    // Occurrences both sides generated separately, mapped to the local ID.
    const occurrenceIds = new Map<string, string>();
    // Resource types both sides created under the same name.
    const resourceTypeIds = new Map<string, string>();
    const budgetIds = new Map<string, string>();
    // Likewise metrics.
    const metricIds = new Map<string, string>();
    // Older backups hold older hierarchies: load the rows, then normalise.
    await transaction.execAsync("DROP TRIGGER IF EXISTS memory_hierarchy_guard_insert; DROP TRIGGER IF EXISTS memory_hierarchy_guard_update;");
    // Sessions already on this device; their local state wins.
    const localSessions = new Map<string, string>();
    for (const session of await transaction.getAllAsync<{ id: string; status: string }>("SELECT id, status FROM tracking_sessions")) {
      localSessions.set(session.id, session.status);
    }
    // What was deleted for good here does not come back from an older backup.
    const purged = new Set((await transaction.getAllAsync<{ id: string }>(
      "SELECT id FROM memory_nodes WHERE status = 'deleted' AND json_extract(properties_json, '$.purged') = 1")).map((row) => row.id));
    const purgedSessions = new Set<string>((await transaction.getAllAsync<{ entity_id: string }>(
      "SELECT entity_id FROM domain_events WHERE event_type = 'session_removed'")).map((row) => row.entity_id));
    const belongsToPurged = (table: string, row: BackupRow): boolean => {
      if (table === "memory_nodes") return purged.has(String(row.id));
      if (table === "memory_relationships") {
        return !["contains", "part of"].includes(String(row.relationship_type)) && (purged.has(String(row.source_id)) || purged.has(String(row.target_id)));
      }
      if (table === "tracking_sessions" && purgedSessions.has(String(row.id))) return true;
      if (["tracking_sessions", "node_attachments", "node_checkpoints"].includes(table) && purged.has(String(row.node_id))) {
        if (table === "tracking_sessions") purgedSessions.add(String(row.id));
        return true;
      }
      return ["tracking_session_segments", "tracking_focus_group_memberships", "tracking_session_corrections"].includes(table)
        && purgedSessions.has(String(row.session_id));
    };
    for (const table of TABLES) {
      const rows = (backup.tables[table] ?? []) as BackupRow[];
      if (!rows.length) continue;
      const columns = await transaction.getAllAsync<{ name: string }>(`PRAGMA table_info("${table}")`);
      const allowed = new Set(columns.map((column) => column.name));
      for (const source of rows) {
        if (Object.keys(source).some((key) => !allowed.has(key))) throw new Error(`Unknown column in ${table}.`);
        const row = remapOccurrence(source, occurrenceIds);
        if (belongsToPurged(table, row)) { skipped += 1; continue; }

        // Deletion is a tombstone: when a backup carries it, it must also
        // remove an already-present local copy from active views.
        if (table === "memory_nodes") {
          const existingRows = await transaction.getAllAsync<{ status: string; title: string; properties_json: string }>(
            "SELECT status, title, properties_json FROM memory_nodes WHERE id = ?", row.id ?? null,
          );
          const existing = existingRows[0];
          if (existing && row.status === "deleted") {
            let incomingProperties: Record<string, unknown> = {};
            let localProperties: Record<string, unknown> = {};
            try { incomingProperties = JSON.parse(String(row.properties_json ?? "{}")) as Record<string, unknown>; } catch { /* preserve local metadata */ }
            try { localProperties = JSON.parse(existing.properties_json) as Record<string, unknown>; } catch { /* preserve local metadata */ }
            if (incomingProperties.starterCategory === true && localProperties.starterCategory === true) {
              await transaction.runAsync(
                "UPDATE memory_nodes SET title = ?, description = ?, properties_json = ?, status = 'deleted', updated_at = ? WHERE id = ?",
                row.title ?? existing.title, row.description ?? null, row.properties_json ?? existing.properties_json,
                row.updated_at ?? new Date().toISOString(), row.id!,
              );
            } else {
              await transaction.runAsync(
                "UPDATE memory_nodes SET status = 'deleted', updated_at = ? WHERE id = ?",
                row.updated_at ?? new Date().toISOString(), row.id!,
              );
            }
            skipped += 1;
            continue;
          }
          if (existing && row.status === "archived" && existing.status === "active") {
            await transaction.runAsync(
              "UPDATE memory_nodes SET status = 'archived', updated_at = ? WHERE id = ?",
              row.updated_at ?? new Date().toISOString(), row.id!,
            );
            skipped += 1;
            continue;
          }
          if (existing && existing.status !== "deleted") {
            let incomingProperties: Record<string, unknown> = {};
            let localProperties: Record<string, unknown> = {};
            try { incomingProperties = JSON.parse(String(row.properties_json ?? "{}")) as Record<string, unknown>; } catch { /* ignore malformed optional metadata */ }
            try { localProperties = JSON.parse(existing.properties_json) as Record<string, unknown>; } catch { /* ignore malformed optional metadata */ }
            if (incomingProperties.starterCategory === true && localProperties.starterCategory === true
              && existing.title === localProperties.starterCategorySeedTitle) {
              await transaction.runAsync(
                "UPDATE memory_nodes SET title = ?, description = ?, properties_json = ?, updated_at = ? WHERE id = ?",
                row.title ?? existing.title, row.description ?? null, row.properties_json ?? existing.properties_json,
                row.updated_at ?? new Date().toISOString(), row.id!,
              );
              skipped += 1;
              continue;
            }
          }
        }
        if (table === "planning_schedules" && row.status === "cancelled") {
          const existing = (await transaction.getAllAsync<{ status: string }>("SELECT status FROM planning_schedules WHERE id = ?", row.id ?? null))[0];
          if (existing?.status === "active") {
            await transaction.runAsync("UPDATE planning_schedules SET status = 'cancelled', updated_at = ? WHERE id = ?", row.updated_at ?? new Date().toISOString(), row.id!);
            skipped += 1; continue;
          }
        }
        if (table === "recurrence_rules" && row.status === "ended") {
          const existing = (await transaction.getAllAsync<{ status: string }>("SELECT status FROM recurrence_rules WHERE id = ?", row.id ?? null))[0];
          if (existing && (existing.status === "active" || existing.status === "paused")) {
            await transaction.runAsync("UPDATE recurrence_rules SET status = 'ended', updated_at = ? WHERE id = ?", row.updated_at ?? new Date().toISOString(), row.id!);
            skipped += 1; continue;
          }
        }
        if (table === "task_occurrences" && row.status === "dismissed") {
          const existing = (await transaction.getAllAsync<{ status: string }>("SELECT status FROM task_occurrences WHERE id = ?", row.id ?? null))[0];
          if (existing && ["pending", "in_progress", "overdue"].includes(existing.status)) {
            await transaction.runAsync("UPDATE task_occurrences SET status = 'dismissed', updated_at = ? WHERE id = ?", row.updated_at ?? new Date().toISOString(), row.id!);
            skipped += 1; continue;
          }
        }
        if (table === "reminders" && row.status === "cancelled") {
          const existing = (await transaction.getAllAsync<{ status: string }>("SELECT status FROM reminders WHERE id = ?", row.id ?? null))[0];
          if (existing && ["scheduled", "due", "snoozed", "failed"].includes(existing.status)) {
            await transaction.runAsync("UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?", row.updated_at ?? new Date().toISOString(), row.id!);
            skipped += 1; continue;
          }
        }
        // Ending or removing is final, so a restore applies it to a copy still open here.
        const closed = table === "money_rules" ? "ended" : table === "resource_budgets" || table === "budget_allocations" ? "removed" : null;
        if (closed && row.status === closed) {
          const existing = await transaction.getFirstAsync<{ status: string }>(`SELECT status FROM ${table} WHERE id = ?`, row.id ?? null);
          if (existing && existing.status !== closed) {
            await transaction.runAsync(`UPDATE ${table} SET status = ?, updated_at = ? WHERE id = ?`, closed, row.updated_at ?? new Date().toISOString(), row.id!);
            if (table === "money_rules") await transaction.runAsync("UPDATE money_rules SET end_date = ?, paused_on = NULL WHERE id = ?", row.end_date ?? null, row.id!);
            skipped += 1; continue;
          }
        }
        if (table === "resource_types") {
          const twin = await transaction.getFirstAsync<{ id: string }>(
            "SELECT id FROM resource_types WHERE name = ? AND id <> ?", row.name ?? null, row.id ?? null,
          );
          if (twin) { resourceTypeIds.set(String(row.id), twin.id); skipped += 1; continue; }
        }
        const mappedType = resourceTypeIds.get(String(row.resource_type_id));
        if (mappedType) row.resource_type_id = mappedType;
        // The same budget or earmark made on two phones is one, not two that add up.
        if (table === "resource_budgets" && row.status === "active") {
          const twin = await transaction.getFirstAsync<{ id: string }>(
            "SELECT id FROM resource_budgets WHERE resource_type_id = ? AND start_date = ? AND end_date = ? AND status = 'active'",
            row.resource_type_id ?? null, row.start_date ?? null, row.end_date ?? null);
          if (twin && twin.id !== row.id) { budgetIds.set(String(row.id), twin.id); skipped += 1; continue; }
        }
        if (table === "budget_allocations") {
          row.budget_id = budgetIds.get(String(row.budget_id)) ?? row.budget_id!;
          if (row.status === "active" && await transaction.getFirstAsync(
            "SELECT id FROM budget_allocations WHERE budget_id = ? AND node_id = ? AND status = 'active' AND id <> ?",
            row.budget_id ?? null, row.node_id ?? null, row.id ?? null)) { skipped += 1; continue; }
        }
        if (table === "metric_definitions") {
          const twin = await transaction.getFirstAsync<{ id: string }>(
            "SELECT id FROM metric_definitions WHERE lower(name) = lower(?) AND id <> ?", row.name ?? null, row.id ?? null,
          );
          if (twin) { metricIds.set(String(row.id), twin.id); skipped += 1; continue; }
        }
        const mappedMetric = metricIds.get(String(row.metric_id));
        if (mappedMetric) row.metric_id = mappedMetric;

        if (table === "task_occurrences") {
          const twin = await transaction.getFirstAsync<{ id: string }>(
            "SELECT id FROM task_occurrences WHERE owner_id = ? AND recurrence_rule_id = ? AND occurrence_key = ? AND id <> ?",
            row.owner_id ?? "local-user", row.recurrence_rule_id ?? null, row.occurrence_key ?? null, row.id ?? null,
          );
          if (twin) { occurrenceIds.set(String(row.id), twin.id); skipped += 1; continue; }
        }
        // An open segment must not be attached to a session that is paused or completed here.
        if (table === "tracking_session_segments" && row.ended_at === null) {
          const status = localSessions.get(String(row.session_id));
          if (status === "paused" || status === "completed") { skipped += 1; continue; }
        }

        const keys = Object.keys(row);
        // DO NOTHING ignores duplicates only; invalid rows still fail the restore.
        const insert = `INSERT INTO "${table}" (${keys.map((key) => `"${key}"`).join(",")}) VALUES (${keys.map(() => "?").join(",")}) ON CONFLICT DO NOTHING`;
        const values = keys.map((key) => row[key]!);
        const result = await transaction.runAsync(insert, ...values);
        if (result.changes) inserted += 1; else skipped += 1;
      }

      // A fresh install already has a blank tracking-state row. Fill only the
      // blanks so the user's tracking-start boundary survives a restore.
      if (table === "user_tracking_state") {
        for (const row of rows) {
          for (const column of ["tracking_started_at", "inactivity_threshold_seconds"]) {
            if (row[column] === null || row[column] === undefined) continue;
            await transaction.runAsync(
              `UPDATE user_tracking_state SET ${column} = ? WHERE user_id = ? AND ${column} IS NULL`,
              row[column]!, row.user_id ?? "local-user",
            );
          }
        }
      }
    }
    if (backup.tables.resource_entries?.length) await moveEntriesToLedger(transaction);
    demoted = (await normalizeHierarchy(transaction)).demoted;
    await transaction.execAsync(HIERARCHY_TRIGGERS);
    const introduced = [...await foreignKeyViolations(transaction)].filter((key) => !violationsBefore.has(key));
    if (introduced.length) throw new Error("This backup has broken links between records. Nothing was restored.");
  });
  return demoted ? { inserted, skipped, demoted } : { inserted, skipped };
}

function remapOccurrence(row: BackupRow, ids: Map<string, string>): BackupRow {
  if (!ids.size) return { ...row };
  const next = { ...row };
  for (const column of ["occurrence_id", "rescheduled_from_occurrence_id"]) {
    const mapped = ids.get(String(next[column]));
    if (mapped) next[column] = mapped;
  }
  const key = typeof next.idempotency_key === "string" ? /^occurrence:(.+)$/.exec(next.idempotency_key) : null;
  const mappedKey = key ? ids.get(key[1]!) : undefined;
  if (mappedKey) next.idempotency_key = `occurrence:${mappedKey}`;
  return next;
}
export async function exportEncryptedLocalBackup(db: SQLiteDatabase, passphrase: string): Promise<string> {
  assertPassphrase(passphrase);
  const salt = getRandomBytes(16);
  const nonce = getRandomBytes(24);
  const key = await pbkdf2Async(sha256, utf8ToBytes(passphrase), salt, { c: 310000, dkLen: 32 });
  const ciphertext = xchacha20poly1305(key, nonce).encrypt(utf8ToBytes(await exportLocalBackup(db)));
  const envelope: EncryptedBackup = {
    format: "perosna-encrypted-backup", version: 1, cipher: "xchacha20-poly1305",
    kdf: "pbkdf2-sha256", iterations: 310000, salt: fromByteArray(salt),
    nonce: fromByteArray(nonce), ciphertext: fromByteArray(ciphertext),
  };
  return JSON.stringify(envelope);
}
async function decryptBackup(raw: string, passphrase: string): Promise<string> {
  assertPassphrase(passphrase);
  let envelope: EncryptedBackup;
  try { envelope = JSON.parse(raw) as EncryptedBackup; }
  catch { throw new Error("This is not a valid encrypted backup file."); }
  if (!envelope || envelope.format !== "perosna-encrypted-backup" || envelope.version !== 1 ||
      envelope.cipher !== "xchacha20-poly1305" || envelope.kdf !== "pbkdf2-sha256" ||
      envelope.iterations !== 310000 || typeof envelope.salt !== "string" ||
      typeof envelope.nonce !== "string" || typeof envelope.ciphertext !== "string") {
    throw new Error("Unsupported or malformed encrypted backup.");
  }
  let plaintext: string;
  try {
    const salt = toByteArray(envelope.salt);
    const nonce = toByteArray(envelope.nonce);
    if (salt.length !== 16 || nonce.length !== 24) throw new Error("Invalid encryption parameters.");
    const key = await pbkdf2Async(sha256, utf8ToBytes(passphrase), salt, { c: envelope.iterations, dkLen: 32 });
    plaintext = new TextDecoder("utf-8", { fatal: true }).decode(xchacha20poly1305(key, nonce).decrypt(toByteArray(envelope.ciphertext)));
  } catch {
    throw new Error("Could not decrypt this backup. Check the passphrase or file integrity.");
  }
  return plaintext;
}
export async function importEncryptedLocalBackup(db: SQLiteDatabase, raw: string, passphrase: string): Promise<ImportResult> {
  return importLocalBackup(db, await decryptBackup(raw, passphrase));
}
/** Proves a file can be decrypted and read, without changing any data. */
export async function verifyEncryptedBackup(raw: string, passphrase: string): Promise<{ exportedAt: string; counts: Record<string, number> }> {
  const backup = parseBackup(await decryptBackup(raw, passphrase));
  return {
    exportedAt: backup.exportedAt,
    counts: Object.fromEntries(Object.entries(backup.tables).map(([table, rows]) => [table, rows.length])),
  };
}
