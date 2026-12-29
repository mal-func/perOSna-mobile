import type { Database } from "sql.js";
import type { SQLiteDatabase } from "expo-sqlite";

/** Runs repository code against a real in-memory SQLite database in tests. */
export class RealSQLiteAdapter {
  constructor(readonly raw: Database) {}

  async getAllAsync<T>(sql: string, ...values: unknown[]): Promise<T[]> {
    const statement = this.raw.prepare(sql);
    try {
      if (values.length) statement.bind(values as (string | number | null)[]);
      const rows: T[] = [];
      while (statement.step()) rows.push(statement.getAsObject() as T);
      return rows;
    } finally {
      statement.free();
    }
  }

  async getFirstAsync<T>(sql: string, ...values: unknown[]): Promise<T | null> {
    const rows = await this.getAllAsync<T>(sql, ...values);
    return rows[0] ?? null;
  }

  async execAsync(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  async runAsync(sql: string, ...values: unknown[]): Promise<{ changes: number }> {
    this.raw.run(sql, values as (string | number | null)[]);
    return { changes: this.raw.getRowsModified() };
  }

  async withTransactionAsync<T>(callback: () => Promise<T>): Promise<T> {
    this.raw.exec("BEGIN");
    try {
      const result = await callback();
      this.raw.exec("COMMIT");
      return result;
    } catch (error) {
      this.raw.exec("ROLLBACK");
      throw error;
    }
  }

  async withExclusiveTransactionAsync<T>(callback: (transaction: RealSQLiteAdapter) => Promise<T>): Promise<T> {
    this.raw.exec("BEGIN EXCLUSIVE");
    try {
      const result = await callback(this);
      this.raw.exec("COMMIT");
      return result;
    } catch (error) {
      this.raw.exec("ROLLBACK");
      throw error;
    }
  }

  asExpoDatabase(): SQLiteDatabase {
    return this as unknown as SQLiteDatabase;
  }

  count(table: string): number {
    const statement = this.raw.prepare(`SELECT COUNT(*) AS count FROM "${table}"`);
    try {
      statement.step();
      return Number(statement.getAsObject().count);
    } finally {
      statement.free();
    }
  }

  close(): void {
    this.raw.close();
  }
}
