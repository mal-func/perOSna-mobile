import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQLiteDatabase } from "expo-sqlite";

let randomSeed = 0;
vi.mock("expo-crypto", () => ({
  getRandomBytes: (size: number) => {
    const seed = ++randomSeed;
    return Uint8Array.from({ length: size }, (_, index) => (seed + index) & 0xff);
  },
}));

import {
  exportEncryptedLocalBackup,
  importEncryptedLocalBackup,
  importLocalBackup,
} from "./backup";

type Row = Record<string, string | number | null>;

class FakeSQLite {
  tables = new Map<string, Row[]>();
  exclusiveTransactions = 0;
  columns = new Map<string, string[]>([
    ["memory_nodes", ["id", "owner_id", "node_type", "title", "description", "properties_json", "status", "created_at", "updated_at"]],
  ]);

  async getAllAsync<T>(sql: string, ...values: (string | number | null)[]): Promise<T[]> {
    const select = sql.match(/^SELECT \* FROM "([^"]+)"/i);
    if (select) return structuredClone(this.tables.get(select[1]) ?? []) as T[];
    const pragma = sql.match(/^PRAGMA table_info\("([^"]+)"\)/i);
    if (pragma) return (this.columns.get(pragma[1]) ?? []).map((name) => ({ name })) as T[];
    if (sql === "PRAGMA foreign_key_check") return [];
    if (sql === "SELECT id, status FROM tracking_sessions") return [];
    const nodeById = sql.match(/^SELECT status, title, properties_json FROM memory_nodes WHERE id = \?$/i);
    if (nodeById) {
      const row = (this.tables.get("memory_nodes") ?? []).find((item) => item.id === values[0]);
      return row ? [{ status: row.status, title: row.title, properties_json: row.properties_json }] as T[] : [];
    }
    const statusTable = sql.match(/^SELECT status FROM (planning_schedules|recurrence_rules|task_occurrences|reminders) WHERE id = \?$/i);
    if (statusTable) {
      const row = (this.tables.get(statusTable[1]!) ?? []).find((item) => item.id === values[0]);
      return row ? [{ status: row.status }] as T[] : [];
    }
    if (sql.includes("'$.purged'") || sql.includes("'session_removed'")) return [];
    // Hierarchy normalisation has its own real-SQLite tests.
    if (/FROM memory_(nodes ORDER BY|relationships WHERE relationship_type IN)/.test(sql)) return [];
    throw new Error(`Unsupported query: ${sql}`);
  }

  async execAsync(): Promise<void> {}

  async runAsync(sql: string, ...values: (string | number | null)[]): Promise<{ changes: number }> {
    const insert = sql.match(/^INSERT INTO "([^"]+)" \(([^)]+)\).*ON CONFLICT DO NOTHING$/i);
    if (!insert) throw new Error(`Unsupported statement: ${sql}`);
    const table = insert[1];
    const columns = insert[2].split(",").map((column) => column.replaceAll('"', "").trim());
    const row = Object.fromEntries(columns.map((column, index) => [column, values[index]])) as Row;
    const rows = this.tables.get(table) ?? [];
    if (rows.some((existing) => existing.id !== undefined && existing.id === row.id)) return { changes: 0 };
    rows.push(row);
    this.tables.set(table, rows);
    return { changes: 1 };
  }

  async withTransactionAsync<T>(callback: () => Promise<T>): Promise<T> {
    const snapshot = structuredClone([...this.tables.entries()]);
    try {
      return await callback();
    } catch (error) {
      this.tables = new Map(snapshot);
      throw error;
    }
  }

  async withExclusiveTransactionAsync<T>(callback: (transaction: FakeSQLite) => Promise<T>): Promise<T> {
    this.exclusiveTransactions += 1;
    const snapshot = structuredClone([...this.tables.entries()]);
    try {
      return await callback(this);
    } catch (error) {
      this.tables = new Map(snapshot);
      throw error;
    }
  }

  asDatabase(): SQLiteDatabase {
    return this as unknown as SQLiteDatabase;
  }
}

const sampleNode: Row = {
  id: "node-1",
  owner_id: "local-user",
  node_type: "life_area",
  title: "Research",
  description: null,
  properties_json: "{}",
  status: "active",
  created_at: "2026-12-18T08:00:00.000Z",
  updated_at: "2026-12-18T08:00:00.000Z",
};

describe("encrypted local backups", () => {
  beforeEach(() => { randomSeed = 0; });

  it("exports and restores an encrypted snapshot", async () => {
    const source = new FakeSQLite();
    source.tables.set("memory_nodes", [sampleNode]);
    const encrypted = await exportEncryptedLocalBackup(source.asDatabase(), "correct horse battery staple");
    expect(source.exclusiveTransactions).toBe(1);
    expect(JSON.parse(encrypted).format).toBe("perosna-encrypted-backup");

    const target = new FakeSQLite();
    const result = await importEncryptedLocalBackup(target.asDatabase(), encrypted, "correct horse battery staple");
    expect(result).toEqual({ inserted: 1, skipped: 0 });
    expect(target.tables.get("memory_nodes")).toEqual([sampleNode]);
  });

  it("rejects a wrong passphrase without changing local data", async () => {
    const source = new FakeSQLite();
    source.tables.set("memory_nodes", [sampleNode]);
    const encrypted = await exportEncryptedLocalBackup(source.asDatabase(), "correct horse battery staple");
    const target = new FakeSQLite();
    target.tables.set("memory_nodes", [{ ...sampleNode, id: "existing", title: "Keep me" }]);

    await expect(importEncryptedLocalBackup(target.asDatabase(), encrypted, "incorrect passphrase")).rejects.toThrow(/decrypt/i);
    expect(target.tables.get("memory_nodes")).toEqual([{ ...sampleNode, id: "existing", title: "Keep me" }]);
  });

  it("rejects malformed encrypted envelopes", async () => {
    const target = new FakeSQLite();
    await expect(importEncryptedLocalBackup(target.asDatabase(), JSON.stringify({ format: "perosna-encrypted-backup", version: 99 }), "correct horse battery staple")).rejects.toThrow(/malformed|unsupported/i);
    expect(target.tables.size).toBe(0);
  });

  it("merges plaintext rows idempotently and preserves existing records", async () => {
    const target = new FakeSQLite();
    target.tables.set("memory_nodes", [{ ...sampleNode, id: "existing", title: "Existing" }]);
    const backup = JSON.stringify({
      format: "perosna-local-backup",
      version: 1,
      exportedAt: "2026-12-18T08:00:00.000Z",
      tables: { memory_nodes: [sampleNode, { ...sampleNode, id: "existing", title: "Overwritten" }] },
    });

    const result = await importLocalBackup(target.asDatabase(), backup);
    expect(result).toEqual({ inserted: 1, skipped: 1 });
    expect(target.tables.get("memory_nodes")).toEqual([
      { ...sampleNode, id: "existing", title: "Existing" },
      sampleNode,
    ]);
  });

  it("rolls back the entire merge when a row contains an unknown column", async () => {
    const target = new FakeSQLite();
    target.tables.set("memory_nodes", [{ ...sampleNode, id: "existing", title: "Existing" }]);
    const backup = JSON.stringify({
      format: "perosna-local-backup",
      version: 1,
      exportedAt: "2026-12-18T08:00:00.000Z",
      tables: { memory_nodes: [sampleNode, { ...sampleNode, id: "bad", unexpected: "no" }] },
    });

    await expect(importLocalBackup(target.asDatabase(), backup)).rejects.toThrow(/unknown column/i);
    expect(target.tables.get("memory_nodes")).toEqual([{ ...sampleNode, id: "existing", title: "Existing" }]);
  });
});
