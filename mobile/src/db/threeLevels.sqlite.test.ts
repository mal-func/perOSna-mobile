import { describe, expect, it, vi } from "vitest";
import { NODE_TYPES, canContain } from "@perosna/domain";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import { testDatabase } from "./testDatabase";
import type { RealSQLiteAdapter } from "./testAdapter";
import { applyThreeLevels, ensureAction, normalizeHierarchy } from "./threeLevels";

const node = (db: RealSQLiteAdapter, id: string, type: string, title = id) =>
  db.raw.run("INSERT INTO memory_nodes (id, node_type, title, created_at, updated_at) VALUES (?, ?, ?, 'now', 'now')", [id, type, title]);
const edge = (db: RealSQLiteAdapter, source: string, target: string, type = "contains") =>
  db.raw.run("INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, created_at) VALUES (?, ?, ?, ?, 'now')",
    [`${source}-${target}-${type}`, source, target, type]);
const column = (db: RealSQLiteAdapter, sql: string) => db.raw.exec(sql)[0]?.values.map((row) => String(row[0])) ?? [];
const typeOf = (db: RealSQLiteAdapter, id: string) => column(db, `SELECT node_type FROM memory_nodes WHERE id = '${id}'`)[0];
const chain = (db: RealSQLiteAdapter, id: string): string[] => {
  const parent = column(db, `SELECT p.title FROM memory_hierarchy_edges e JOIN memory_nodes p ON p.id = e.parent_id WHERE e.child_id = '${id}'`);
  if (!parent.length) return [];
  const parentId = column(db, `SELECT parent_id FROM memory_hierarchy_edges WHERE child_id = '${id}'`)[0]!;
  return [...chain(db, parentId), parent[0]!];
};

describe("three-level hierarchy", () => {
  it("database triggers agree with the shared rules for every type pair", async () => {
    const db = await testDatabase();
    const types = [...NODE_TYPES, "custom_type"];
    types.forEach((type) => { node(db, `p-${type}`, type); node(db, `c-${type}`, type); });
    for (const parent of types) for (const child of types) {
      let accepted = true;
      try {
        edge(db, `p-${parent}`, `c-${child}`);
        db.raw.run("DELETE FROM memory_relationships");
      } catch { accepted = false; }
      expect(accepted, `${parent} -> ${child}`).toBe(canContain(parent, child));
    }
  });

  it("converts an existing deep hierarchy without losing anything", async () => {
    const db = await testDatabase(8);
    node(db, "area", "life_area", "Research");
    node(db, "subject", "subject", "Cognition");
    node(db, "inner", "project", "Review");
    node(db, "task", "task", "Read");
    node(db, "chapter", "chapter", "Ch 1");
    node(db, "person", "person", "Asha");
    node(db, "loose", "resource", "Paper");
    edge(db, "area", "subject");
    edge(db, "subject", "inner");
    db.raw.run("DELETE FROM memory_relationships WHERE 0");
    node(db, "activity", "activity", "Writing");
    edge(db, "inner", "activity");
    edge(db, "activity", "task");
    edge(db, "subject", "chapter");
    db.raw.run("INSERT INTO inbox_items (id, title, status, created_at, updated_at) VALUES ('in', 'Buy book', 'open', 'now', 'now')");
    const before = db.count("memory_nodes");
    await applyThreeLevels(db.asExpoDatabase());

    expect(["subject", "inner", "activity"].map((id) => typeOf(db, id))).toEqual(["activity", "activity", "activity"]);
    for (const id of ["subject", "inner", "activity"]) expect(chain(db, id)).toEqual(["Research"]);
    expect(chain(db, "task")).toEqual(["Research", "Writing"]);
    expect(typeOf(db, "task")).toBe("action");
    expect(chain(db, "chapter")).toEqual(["Research", "Cognition"]);
    expect(chain(db, "person")).toEqual(["Uncategorised", "Untitled activity", "Untitled action"]);
    expect(typeOf(db, "loose")).toBe("note");
    expect(column(db, "SELECT relationship_type FROM memory_relationships WHERE source_id = 'subject' AND target_id = 'inner'")).toEqual(["related to"]);
    expect(column(db, "SELECT properties_json FROM memory_nodes WHERE id = 'person'")[0]).toContain('"originalType":"person"');
    expect(column(db, "SELECT COUNT(*) FROM memory_nodes WHERE title = 'Buy book' AND node_type = 'note'")).toEqual(["1"]);
    expect(db.count("memory_nodes")).toBeGreaterThan(before);
    expect(column(db, "PRAGMA user_version")).toEqual(["9"]);
    // Idempotent.
    db.raw.exec("DROP TRIGGER memory_hierarchy_guard_insert; DROP TRIGGER memory_hierarchy_guard_update;");
    expect(await normalizeHierarchy(db.asExpoDatabase())).toEqual({ changed: 0, demoted: 0 });
  });

  it("files captures under placeholders in the chosen scope, reusing them", async () => {
    const db = await testDatabase();
    const expo = db.asExpoDatabase();
    node(db, "area", "life_area", "Health");
    const first = await ensureAction(expo, "area");
    expect(await ensureAction(expo, "area")).toBe(first);
    expect(chain(db, first)).toEqual(["Health", "Untitled activity"]);
    expect(chain(db, await ensureAction(expo))).toEqual(["Uncategorised", "Untitled activity"]);
  });
});
