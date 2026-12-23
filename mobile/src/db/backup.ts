import type { SQLiteDatabase } from "expo-sqlite";
import { DATABASE_VERSION } from "./schema";
import { getRandomBytes } from "expo-crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { fromByteArray, toByteArray } from "base64-js";

const TABLES = ["memory_nodes","node_checkpoints","node_attachments","memory_relationships","tracking_focus_groups","tracking_sessions","tracking_session_segments","tracking_focus_group_memberships","user_tracking_state","planning_schedules","recurrence_rules","task_occurrences","reminders","domain_events","change_log","inbox_items","tracking_session_corrections"] as const;
export interface LocalBackup { format: "perosna-local-backup"; version: 1; schemaVersion?: number; exportedAt: string; tables: Record<string, Record<string, unknown>[]>; }
interface EncryptedBackup {
  format: "perosna-encrypted-backup"; version: 1; cipher: "xchacha20-poly1305";
  kdf: "pbkdf2-sha256"; iterations: 310000; salt: string; nonce: string; ciphertext: string;
}
/** demoted: parent links that broke hierarchy rules and were kept as "related to" cross-links. */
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
    // Sessions already on this device; their local state wins.
    const localSessions = new Map<string, string>();
    for (const session of await transaction.getAllAsync<{ id: string; status: string }>("SELECT id, status FROM tracking_sessions")) {
      localSessions.set(session.id, session.status);
    }
    for (const table of TABLES) {
      const rows = (backup.tables[table] ?? []) as BackupRow[];
      if (!rows.length) continue;
      const columns = await transaction.getAllAsync<{ name: string }>(`PRAGMA table_info("${table}")`);
      const allowed = new Set(columns.map((column) => column.name));
      for (const source of rows) {
        if (Object.keys(source).some((key) => !allowed.has(key))) throw new Error(`Unknown column in ${table}.`);
        const row = remapOccurrence(source, occurrenceIds);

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
        try {
          const result = await transaction.runAsync(insert, ...values);
          if (result.changes) inserted += 1; else skipped += 1;
        } catch (error) {
          if (table !== "memory_relationships" || !(error instanceof Error) || !error.message.includes("hierarchy:")) throw error;
          const type = String(row.relationship_type);
          const childId = type === "contains" ? row.target_id : row.source_id;
          const parentId = type === "contains" ? row.source_id : row.target_id;
          const same = await transaction.getFirstAsync<{ id: string }>(
            "SELECT id FROM memory_hierarchy_edges WHERE child_id = ? AND parent_id = ?",
            childId ?? null, parentId ?? null,
          );
          // The same parent link already exists under another ID.
          if (same) { skipped += 1; continue; }
          const demotedValues = keys.map((key) =>
            key === "relationship_type" ? "related to"
              : key === "properties_json" ? JSON.stringify({ restoredHierarchyType: type })
              : row[key]!);
          const result = await transaction.runAsync(insert, ...demotedValues);
          if (result.changes) { inserted += 1; demoted += 1; } else skipped += 1;
        }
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
    const introduced = [...await foreignKeyViolations(transaction)].filter((key) => !violationsBefore.has(key));
    if (introduced.length) throw new Error("This backup has broken links between records. Nothing was restored.");
  });
  return demoted ? { inserted, skipped, demoted } : { inserted, skipped };
}

function remapOccurrence(row: BackupRow, ids: Map<string, string>): BackupRow {
  if (!ids.size) return row;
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
