import type { SQLiteDatabase } from "expo-sqlite";
import { getRandomBytes } from "expo-crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { fromByteArray, toByteArray } from "base64-js";

const TABLES = ["memory_nodes","memory_relationships","tracking_focus_groups","tracking_sessions","tracking_session_segments","tracking_focus_group_memberships","user_tracking_state","planning_schedules","recurrence_rules","task_occurrences","reminders","domain_events","change_log","inbox_items","tracking_session_corrections"] as const;
export interface LocalBackup { format: "perosna-local-backup"; version: 1; exportedAt: string; tables: Record<string, Record<string, unknown>[]>; }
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
  return JSON.stringify({ format: "perosna-local-backup", version: 1, exportedAt: new Date().toISOString(), tables: snapshot } satisfies LocalBackup);
}
export async function importLocalBackup(db: SQLiteDatabase, raw: string): Promise<ImportResult> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("This is not valid JSON."); }
  if (!parsed || typeof parsed !== "object") throw new Error("Backup is not an object.");
  const backup = parsed as Partial<LocalBackup>;
  if (backup.format !== "perosna-local-backup" || backup.version !== 1 || !backup.tables || typeof backup.tables !== "object" || Array.isArray(backup.tables)) throw new Error("Unsupported PerOSna backup format or version.");
  for (const table of Object.keys(backup.tables)) {
    if (!(TABLES as readonly string[]).includes(table)) throw new Error(`Unsupported table: ${table}`);
    if (!Array.isArray(backup.tables[table])) throw new Error(`Malformed table: ${table}`);
  }
  let inserted = 0, skipped = 0, demoted = 0;
  await db.withExclusiveTransactionAsync(async (transaction) => {
    for (const table of TABLES) {
      const rows = backup.tables?.[table] ?? [];
      const columns = await transaction.getAllAsync<{ name: string }>(`PRAGMA table_info("${table}")`);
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
        const insert = `INSERT OR IGNORE INTO "${table}" (${keys.map((key) => `"${key}"`).join(",")}) VALUES (${keys.map(() => "?").join(",")})`;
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
            childId as string, parentId as string,
          );
          // The same parent link already exists under another ID.
          if (same) { skipped += 1; continue; }
          const demotedValues = keys.map((key, index) =>
            key === "relationship_type" ? "related to"
              : key === "properties_json" ? JSON.stringify({ restoredHierarchyType: type })
              : values[index]!);
          const result = await transaction.runAsync(insert, ...demotedValues);
          if (result.changes) { inserted += 1; demoted += 1; } else skipped += 1;
        }
      }
    }
  });
  return demoted ? { inserted, skipped, demoted } : { inserted, skipped };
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
export async function importEncryptedLocalBackup(db: SQLiteDatabase, raw: string, passphrase: string): Promise<ImportResult> {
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
  return importLocalBackup(db, plaintext);
}
