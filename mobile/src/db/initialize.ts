import type { SQLiteDatabase } from "expo-sqlite";
import { DATABASE_VERSION, INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8, MIGRATION_10, MIGRATION_11, MIGRATION_12, PERFORMANCE_INDEXES } from "./schema";
import { moveEntriesToLedger } from "./ledger";
import { applyThreeLevels, seedDefaultLifeAreas } from "./threeLevels";

export async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  await db.execAsync("PRAGMA foreign_keys = ON;");
  await db.execAsync("PRAGMA journal_mode = WAL;");

  const result = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
  const currentVersion = result?.user_version ?? 0;

  if (currentVersion > DATABASE_VERSION) {
    throw new Error(
      `PerOSna database version ${currentVersion} is newer than this app supports (${DATABASE_VERSION}).`,
    );
  }

  if (currentVersion < 1) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(INITIAL_SCHEMA);
    });
  }

  if (currentVersion < 2) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_2);
    });
  }
  if (currentVersion < 3) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_3);
    });
  }

  if (currentVersion < 4) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_4);
    });
  }

  if (currentVersion < 5) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_5);
    });
  }

  if (currentVersion < 6) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_6);
    });
  }

  if (currentVersion < 7) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_7);
    });
  }

  if (currentVersion < 8) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_8);
    });
  }

  if (currentVersion < 9) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await applyThreeLevels(transaction);
    });
  }

  if (currentVersion < 10) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_10);
      await seedDefaultLifeAreas(transaction);
    });
  }

  if (currentVersion < 11) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_11);
      await moveEntriesToLedger(transaction);
      await transaction.execAsync("PRAGMA user_version = 11;");
    });
  }

  if (currentVersion < 12) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_12);
    });
  }
  await db.execAsync(PERFORMANCE_INDEXES);
}
