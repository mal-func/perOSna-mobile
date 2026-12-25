/** People involved in actions. Each has its own ID, so equal names stay separate. */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange, withLocalTransaction } from "./repository";

export interface Person { id: string; name: string; note: string | null; actions: number; where: string | null; }

const COLUMNS = `p.id, p.name, p.note,
  (SELECT COUNT(*) FROM action_people c WHERE c.person_id = p.id AND c.removed_at IS NULL) AS actions,
  (SELECT group_concat(n.title, ', ') FROM action_people w JOIN memory_nodes n ON n.id = w.node_id
    WHERE w.person_id = p.id AND w.removed_at IS NULL) AS "where"`;

export const listPeople = (db: SQLiteDatabase): Promise<Person[]> =>
  db.getAllAsync<Person>(`SELECT ${COLUMNS} FROM people p ORDER BY p.name COLLATE NOCASE, p.created_at`);

export const listActionPeople = (db: SQLiteDatabase, nodeId: string): Promise<Person[]> =>
  db.getAllAsync<Person>(
    `SELECT ${COLUMNS} FROM action_people a JOIN people p ON p.id = a.person_id
      WHERE a.node_id = ? AND a.removed_at IS NULL ORDER BY a.created_at`,
    nodeId,
  );

/** Adds an existing person (personId) or a new one (name) to an action. */
export async function addPersonToAction(
  db: SQLiteDatabase, nodeId: string, who: { personId: string } | { name: string },
): Promise<string> {
  const at = new Date().toISOString();
  let personId = "personId" in who ? who.personId : randomUUID();
  await withLocalTransaction(db, async () => {
    const node = await db.getFirstAsync<{ node_type: string }>("SELECT node_type FROM memory_nodes WHERE id = ? AND status = 'active'", nodeId);
    if (node?.node_type !== "action" && node?.node_type !== "task") throw new Error("People can be added to actions.");
    if ("name" in who) {
      const name = who.name.trim();
      if (!name) throw new Error("Enter a name.");
      await db.runAsync("INSERT INTO people (id, name, created_at) VALUES (?, ?, ?)", personId, name, at);
      await appendChange(db, { id: randomUUID(), entityType: "person", entityId: personId, operation: "create", payload: { id: personId, name }, eventType: "person_created", occurredAt: at });
    }
    await db.runAsync(
      `INSERT INTO action_people (id, node_id, person_id, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (node_id, person_id) DO UPDATE SET removed_at = NULL`,
      randomUUID(), nodeId, personId, at,
    );
    await appendChange(db, { id: randomUUID(), entityType: "action_person", entityId: personId, operation: "create", payload: { nodeId, personId }, eventType: "person_added", occurredAt: at, nodeId });
  });
  return personId;
}

export async function removePersonFromAction(db: SQLiteDatabase, nodeId: string, personId: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE action_people SET removed_at = ? WHERE node_id = ? AND person_id = ?", at, nodeId, personId);
    await appendChange(db, { id: randomUUID(), entityType: "action_person", entityId: personId, operation: "delete", payload: { nodeId, personId }, eventType: "person_removed", occurredAt: at, nodeId });
  });
}

export const listPersonActions = (db: SQLiteDatabase, personId: string) =>
  db.getAllAsync<{ id: string; title: string }>(
    `SELECT n.id, n.title FROM action_people a JOIN memory_nodes n ON n.id = a.node_id
      WHERE a.person_id = ? AND a.removed_at IS NULL ORDER BY a.created_at`,
    personId,
  );

/** Notes about a person travel with them to every action they are part of. */
export async function setPersonNote(db: SQLiteDatabase, personId: string, note: string): Promise<void> {
  const at = new Date().toISOString();
  const clean = note.trim() || null;
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE people SET note = ? WHERE id = ?", clean, personId);
    await appendChange(db, { id: randomUUID(), entityType: "person", entityId: personId, operation: "update", payload: { id: personId, note: clean }, eventType: "person_noted", occurredAt: at });
  });
}
