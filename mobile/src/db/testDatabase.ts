import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";

import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_10, MIGRATION_11, MIGRATION_12, PERFORMANCE_INDEXES } from "./schema";
import { RealSQLiteAdapter } from "./testAdapter";
import { applyThreeLevels, seedDefaultLifeAreas } from "./threeLevels";

const require = createRequire(import.meta.url);
let loading: Promise<SqlJsStatic> | null = null;

/** A real SQLite database. Versions 8 to 10 model older installs; the version 11 tables
 * (no version marker) are always present so current code can run against them. */
export async function testDatabase(version: 8 | 9 | 10 | 11 = 9): Promise<RealSQLiteAdapter> {
  loading ??= initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
  const raw = new (await loading).Database();
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  if (version >= 9) await applyThreeLevels(db.asExpoDatabase());
  if (version >= 10) { const database = db.asExpoDatabase(); await database.execAsync(MIGRATION_10); await seedDefaultLifeAreas(database); }
  await db.asExpoDatabase().execAsync(MIGRATION_11);
  // The version 12 tables are present for the same reason; the version marker stays as modelled.
  const marker = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
  await db.asExpoDatabase().execAsync(MIGRATION_12);
  await db.asExpoDatabase().execAsync(`PRAGMA user_version = ${version >= 11 ? 12 : marker!.user_version};`);
  await db.asExpoDatabase().execAsync(PERFORMANCE_INDEXES);
  return db;
}
