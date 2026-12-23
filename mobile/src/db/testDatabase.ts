import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";

import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8 } from "./schema";
import { RealSQLiteAdapter } from "./testAdapter";
import { applyThreeLevels } from "./threeLevels";

const require = createRequire(import.meta.url);
let loading: Promise<SqlJsStatic> | null = null;

/** A real SQLite database. `version` 8 gives the schema before the three-level change. */
export async function testDatabase(version: 8 | 9 = 9): Promise<RealSQLiteAdapter> {
  loading ??= initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
  const raw = new (await loading).Database();
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  if (version === 9) await applyThreeLevels(db.asExpoDatabase());
  return db;
}
