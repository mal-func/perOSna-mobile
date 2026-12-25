/**
 * Items are identifiable things (a book, a guitar, an app). One is created from
 * an action and the same record is then reused by others.
 */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange, withLocalTransaction } from "./repository";

export interface Item {
  id: string; name: string; category: string | null; description: string | null;
  origin_node_id: string; created_at: string; actions: number; last_used: string | null;
}
export interface ItemUse { id: string; node_id: string; title: string; note: string | null; duration_seconds: number | null; occurred_at: string; }

const COLUMNS = `i.id, i.name, i.category, i.description, i.origin_node_id, i.created_at,
  (SELECT count(*) FROM item_action_links l WHERE l.item_id = i.id AND l.removed_at IS NULL) AS actions,
  (SELECT max(u.occurred_at) FROM item_usage_events u WHERE u.item_id = i.id AND u.removed_at IS NULL) AS last_used`;

/** Searches name, category and description; an empty query lists everything. */
export function listItems(db: SQLiteDatabase, query = ""): Promise<Item[]> {
  const like = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return db.getAllAsync<Item>(
    `SELECT ${COLUMNS} FROM items i WHERE i.name LIKE ? ESCAPE '\\' OR i.category LIKE ? ESCAPE '\\' OR i.description LIKE ? ESCAPE '\\'
      ORDER BY i.name COLLATE NOCASE`,
    like, like, like,
  );
}

export const listActionItems = (db: SQLiteDatabase, nodeId: string): Promise<Item[]> =>
  db.getAllAsync<Item>(
    `SELECT ${COLUMNS} FROM item_action_links a JOIN items i ON i.id = a.item_id
      WHERE a.node_id = ? AND a.removed_at IS NULL ORDER BY a.created_at`,
    nodeId,
  );

async function requireAction(db: SQLiteDatabase, nodeId: string): Promise<void> {
  const node = await db.getFirstAsync<{ node_type: string; status: string }>("SELECT node_type, status FROM memory_nodes WHERE id = ?", nodeId);
  if (!node || !["action", "task"].includes(node.node_type) || node.status === "deleted") throw new Error("Items are used from actions.");
}

const record = (db: SQLiteDatabase, itemId: string, nodeId: string | null, operation: string, eventType: string, payload: object) =>
  appendChange(db, { id: randomUUID(), entityType: "item", entityId: itemId, operation, payload: { id: itemId, ...payload }, eventType, occurredAt: new Date().toISOString(), nodeId });

async function link(db: SQLiteDatabase, itemId: string, nodeId: string): Promise<void> {
  const at = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO item_action_links (id, item_id, node_id, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (node_id, item_id) DO UPDATE SET removed_at = NULL`,
    randomUUID(), itemId, nodeId, at,
  );
}

export async function createItem(db: SQLiteDatabase, nodeId: string, input: { name: string; category?: string; description?: string }): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new Error("Give the item a name.");
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await requireAction(db, nodeId);
    if (await db.getFirstAsync("SELECT id FROM items WHERE lower(name) = lower(?)", name)) {
      throw new Error("That item already exists. Pick it from the list, or give this one a different name.");
    }
    await db.runAsync(
      "INSERT INTO items (id, name, category, description, origin_node_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, name, input.category?.trim() || null, input.description?.trim() || null, nodeId, at, at,
    );
    await link(db, id, nodeId);
    await record(db, id, nodeId, "create", "item_created", { name });
  });
  return id;
}

export async function linkItem(db: SQLiteDatabase, itemId: string, nodeId: string): Promise<void> {
  await withLocalTransaction(db, async () => {
    await requireAction(db, nodeId);
    if (!await db.getFirstAsync("SELECT id FROM items WHERE id = ?", itemId)) throw new Error("Item not found.");
    await link(db, itemId, nodeId);
    await record(db, itemId, nodeId, "update", "item_linked", { nodeId });
  });
}

/** Ends the association. Origin and past usage stay. */
export async function unlinkItem(db: SQLiteDatabase, itemId: string, nodeId: string): Promise<void> {
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE item_action_links SET removed_at = ? WHERE item_id = ? AND node_id = ? AND removed_at IS NULL", new Date().toISOString(), itemId, nodeId);
    await record(db, itemId, nodeId, "update", "item_unlinked", { nodeId });
  });
}

export async function updateItem(db: SQLiteDatabase, itemId: string, input: { category: string; description: string }): Promise<void> {
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE items SET category = ?, description = ?, updated_at = ? WHERE id = ?",
      input.category.trim() || null, input.description.trim() || null, new Date().toISOString(), itemId);
    await record(db, itemId, null, "update", "item_updated", input);
  });
}

export async function logItemUse(db: SQLiteDatabase, input: { itemId: string; nodeId: string; note?: string; durationSeconds?: number | null }): Promise<string> {
  const duration = input.durationSeconds ?? null;
  if (duration !== null && (!Number.isFinite(duration) || duration < 0)) throw new Error("Enter a duration of zero or more.");
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (!await db.getFirstAsync("SELECT id FROM item_action_links WHERE item_id = ? AND node_id = ? AND removed_at IS NULL", input.itemId, input.nodeId)) {
      throw new Error("Add the item to this action first.");
    }
    await db.runAsync(
      "INSERT INTO item_usage_events (id, item_id, node_id, note, duration_seconds, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, input.itemId, input.nodeId, input.note?.trim() || null, duration, at, at,
    );
    await record(db, input.itemId, input.nodeId, "update", "item_used", { use: id });
  });
  return id;
}

export async function itemDetail(db: SQLiteDatabase, itemId: string) {
  const item = await db.getFirstAsync<Item>(`SELECT ${COLUMNS} FROM items i WHERE i.id = ?`, itemId);
  if (!item) return null;
  const actions = await db.getAllAsync<{ id: string }>(
    "SELECT node_id AS id FROM item_action_links WHERE item_id = ? AND removed_at IS NULL ORDER BY created_at", itemId,
  );
  const uses = await db.getAllAsync<ItemUse>(
    `SELECT u.id, u.node_id, n.title, u.note, u.duration_seconds, u.occurred_at FROM item_usage_events u
      JOIN memory_nodes n ON n.id = u.node_id WHERE u.item_id = ? AND u.removed_at IS NULL ORDER BY u.occurred_at DESC`,
    itemId,
  );
  return { item, actionIds: actions.map((row) => row.id), uses };
}
