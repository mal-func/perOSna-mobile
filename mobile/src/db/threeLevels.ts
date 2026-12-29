import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange } from "./repository";
import { HIERARCHY_TRIGGERS, MIGRATION_9 } from "./schema";

export const UNCATEGORISED = "Uncategorised";
export const UNTITLED_ACTIVITY = "Untitled activity";
export const UNTITLED_ACTION = "Untitled action";

type Level = "life_area" | "activity" | "action" | "note" | "idea";
interface Row { id: string; node_type: string; properties_json: string; status: string; }

const timestamp = () => new Date().toISOString();

export async function insertNode(
  db: SQLiteDatabase,
  input: { id?: string; nodeType: string; title: string; parentId?: string | null; description?: string | null; properties?: Record<string, unknown> },
): Promise<string> {
  const id = input.id ?? randomUUID();
  const at = timestamp();
  await db.runAsync(
    `INSERT INTO memory_nodes (id, node_type, title, description, properties_json, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    id, input.nodeType, input.title, input.description ?? null, JSON.stringify(input.properties ?? {}), at, at,
  );
  if (input.parentId) await link(db, input.parentId, id, "contains");
  await appendChange(db, {
    id: randomUUID(), entityType: "node", entityId: id, operation: "create",
    payload: { id, ...input }, eventType: "node_created", occurredAt: at, nodeId: id,
  });
  return id;
}

async function link(db: SQLiteDatabase, source: string, target: string, type: string): Promise<void> {
  const existing = await db.getFirstAsync(
    "SELECT id FROM memory_relationships WHERE source_id = ? AND target_id = ? AND relationship_type = ?",
    source, target, type,
  );
  if (existing) return;
  await db.runAsync(
    `INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, properties_json, created_at)
      VALUES (?, ?, ?, ?, '{}', ?)`,
    randomUUID(), source, target, type, timestamp(),
  );
}

/** The placeholder of this level under `parentId`, created when missing. */
async function placeholder(db: SQLiteDatabase, nodeType: Level, parentId: string | null): Promise<string> {
  const title = nodeType === "life_area" ? UNCATEGORISED : nodeType === "activity" ? UNTITLED_ACTIVITY : UNTITLED_ACTION;
  const found = await db.getFirstAsync<{ id: string }>(
    `SELECT n.id FROM memory_nodes n
      WHERE n.node_type = ? AND n.title = ? AND n.status = 'active'
        AND (? IS NULL OR EXISTS (SELECT 1 FROM memory_hierarchy_edges e WHERE e.child_id = n.id AND e.parent_id = ?))
      ORDER BY n.created_at LIMIT 1`,
    nodeType, title, parentId, parentId,
  );
  return found?.id ?? insertNode(db, { nodeType, title, parentId, properties: { system: "placeholder" } });
}

/**
 * The action that content captured in this context belongs to, creating the
 * untitled levels that are missing. No context means Uncategorised.
 */
export async function ensureAction(db: SQLiteDatabase, contextId?: string | null): Promise<string> {
  const context = contextId
    ? await db.getFirstAsync<{ id: string; node_type: string; status: string }>(
      "SELECT id, node_type, status FROM memory_nodes WHERE id = ?", contextId)
    : null;
  if (contextId && (!context || context.status !== "active")) throw new Error("That item is no longer active.");
  if (context?.node_type === "action" || context?.node_type === "task") return context.id;
  return placeholder(db, "action", await ensureActivity(db, context?.id ?? null));
}

/** The activity for a context: itself, or an untitled one in the area (or Uncategorised). */
export async function ensureActivity(db: SQLiteDatabase, contextId?: string | null): Promise<string> {
  if (contextId) {
    const context = await db.getFirstAsync<{ node_type: string }>("SELECT node_type FROM memory_nodes WHERE id = ?", contextId);
    if (context?.node_type === "activity") return contextId;
    if (context?.node_type === "life_area") return placeholder(db, "activity", contextId);
    throw new Error("Choose a life area or an activity.");
  }
  return placeholder(db, "activity", await placeholder(db, "life_area", null));
}

function newType(node: Row, parent: Row | undefined): Level {
  switch (node.node_type) {
    case "life_area": return "life_area";
    case "activity": case "subject": case "pursuit": case "project": return "activity";
    case "topic": case "chapter": return parent?.node_type === "life_area" ? "activity" : "action";
    case "task": case "action": return "action";
    case "idea": return "idea";
    default: return "note";
  }
}

/**
 * Fits every node into life area → activity → action, with notes and ideas
 * under actions. Nothing is deleted: the old type is kept in properties and a
 * replaced parent stays connected as a "related to" link. Running it again
 * changes nothing. The hierarchy triggers must be absent while this runs.
 */
export async function normalizeHierarchy(db: SQLiteDatabase): Promise<{ changed: number; demoted: number }> {
  const nodes = await db.getAllAsync<Row>("SELECT id, node_type, properties_json, status FROM memory_nodes ORDER BY created_at, id");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = await db.getAllAsync<{ id: string; source_id: string; target_id: string; relationship_type: string }>(
    "SELECT id, source_id, target_id, relationship_type FROM memory_relationships WHERE relationship_type IN ('contains', 'part of') ORDER BY rowid",
  );
  const parentOf = new Map<string, { edgeId: string; parentId: string }>();
  let demoted = 0;
  const demote = async (edgeId: string) => {
    const edge = edges.find((item) => item.id === edgeId)!;
    await db.runAsync(
      "UPDATE OR IGNORE memory_relationships SET relationship_type = 'related to', properties_json = ? WHERE id = ?",
      JSON.stringify({ restoredHierarchyType: edge.relationship_type }), edgeId,
    );
    await db.runAsync("DELETE FROM memory_relationships WHERE id = ? AND relationship_type IN ('contains', 'part of')", edgeId);
  };
  for (const edge of edges) {
    const childId = edge.relationship_type === "contains" ? edge.target_id : edge.source_id;
    const parentId = edge.relationship_type === "contains" ? edge.source_id : edge.target_id;
    const current = parentOf.get(childId);
    if (!current) parentOf.set(childId, { edgeId: edge.id, parentId });
    else {
      if (current.parentId === parentId) await db.runAsync("DELETE FROM memory_relationships WHERE id = ?", edge.id);
      else { await demote(edge.id); demoted += 1; }
    }
  }

  const types = new Map<string, Level>(nodes.map((node) => [node.id, newType(node, byId.get(parentOf.get(node.id)?.parentId ?? ""))]));
  const ancestor = (id: string, wanted: Level): string | null => {
    const seen = new Set([id]);
    for (let next = parentOf.get(id)?.parentId; next && !seen.has(next); next = parentOf.get(next)?.parentId) {
      if (types.get(next) === wanted) return next;
      seen.add(next);
    }
    return null;
  };

  let changed = 0;
  for (const level of ["life_area", "activity", "action", "note", "idea"] as const) {
    for (const node of nodes) {
      if (types.get(node.id) !== level) continue;
      const edge = parentOf.get(node.id);
      const needed: Level | null = level === "life_area" ? null : level === "activity" ? "life_area" : level === "action" ? "activity" : "action";
      const direct = edge && types.get(edge.parentId) === needed ? edge.parentId : null;
      let target = direct;
      if (needed && !target) target = ancestor(node.id, needed);
      if (needed && !target) {
        // Placeholders go in the nearest surviving scope.
        const area = ancestor(node.id, "life_area");
        if (needed === "life_area") target = await placeholder(db, "life_area", null);
        else if (needed === "activity") target = await placeholder(db, "activity", area ?? await placeholder(db, "life_area", null));
        else {
          const activity = ancestor(node.id, "activity")
            ?? await placeholder(db, "activity", area ?? await placeholder(db, "life_area", null));
          target = await placeholder(db, "action", activity);
        }
      }
      const moved = (edge?.parentId ?? null) !== target;
      if (node.node_type === level && !moved) continue;
      changed += 1;
      if (moved) {
        if (edge) await db.runAsync("DELETE FROM memory_relationships WHERE id = ?", edge.edgeId);
        if (target) {
          await link(db, target, node.id, "contains");
          parentOf.set(node.id, { edgeId: "", parentId: target });
        } else parentOf.delete(node.id);
        if (edge && byId.has(edge.parentId)) await link(db, edge.parentId, node.id, "related to");
      }
      if (node.node_type !== level) {
        let properties: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(node.properties_json || "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) properties = parsed as Record<string, unknown>;
        } catch { /* keep unreadable properties exactly as they are */ }
        if (properties) properties.originalType ??= node.node_type;
        await db.runAsync(
          "UPDATE memory_nodes SET node_type = ?, properties_json = ? WHERE id = ?",
          level, properties ? JSON.stringify(properties) : node.properties_json, node.id,
        );
      }
      await appendChange(db, {
        id: randomUUID(), entityType: "node", entityId: node.id, operation: "update",
        payload: { id: node.id, from: node.node_type, to: level, parentId: target },
        eventType: "node_reclassified", occurredAt: timestamp(), nodeId: node.id,
      });
    }
  }
  await recordPeople(db);
  return { changed, demoted };
}

/**
 * People recorded as their own items (before version 9) stay as notes and also
 * become people, with the same ID, on every action they were connected to.
 */
async function recordPeople(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    INSERT OR IGNORE INTO people (id, name, note, created_at)
      SELECT id, title, description, created_at FROM memory_nodes
       WHERE properties_json LIKE '%"originalType":"person"%' AND length(trim(title)) > 0;
    INSERT OR IGNORE INTO action_people (id, node_id, person_id, created_at)
      SELECT n.id || ':' || p.id, n.id, p.id, n.created_at FROM memory_nodes n JOIN people p
        ON n.properties_json LIKE '%"assignedPersonId":"' || p.id || '"%'
       WHERE n.node_type = 'action';
    INSERT OR IGNORE INTO action_people (id, node_id, person_id, created_at)
      SELECT n.id || ':' || p.id, n.id, p.id, r.created_at FROM memory_relationships r
        JOIN people p ON p.id IN (r.source_id, r.target_id)
        JOIN memory_nodes n ON n.id IN (r.source_id, r.target_id) AND n.id <> p.id
       WHERE n.node_type = 'action' AND r.relationship_type NOT IN ('contains', 'part of');
  `);
}

/** Starter categories are inserted once, only when the database has no life areas. */
export const DEFAULT_LIFE_AREAS = [
  { id: "00000000-0000-5000-8000-000000000001", title: "Research", description: "Reading, experiments, analysis and academic writing." },
  { id: "00000000-0000-5000-8000-000000000002", title: "Career", description: "Employment, professional work and career development." },
  { id: "00000000-0000-5000-8000-000000000003", title: "Health", description: "Physical health, sleep and general wellbeing." },
  { id: "00000000-0000-5000-8000-000000000004", title: "Personal", description: "Personal development and everyday life." },
  { id: "00000000-0000-5000-8000-000000000005", title: "Music", description: "Music practice, listening and creative work." },
  { id: "00000000-0000-5000-8000-000000000006", title: "Fitness", description: "Exercise, sports and physical training." },
  { id: "00000000-0000-5000-8000-000000000007", title: "Finance", description: "Income, spending, savings and financial administration." },
] as const;

export async function seedDefaultLifeAreas(db: SQLiteDatabase): Promise<boolean> {
  const flag = await db.getFirstAsync<{ value: string }>("SELECT value FROM sync_metadata WHERE key = 'starter_life_areas_seeded'");
  if (flag) return false;
  const existing = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM memory_nodes WHERE node_type = 'life_area' AND properties_json NOT LIKE '%placeholder%'");
  if (!existing?.count) {
    for (const area of DEFAULT_LIFE_AREAS) {
      await insertNode(db, { id: area.id, nodeType: "life_area", title: area.title, description: area.description, properties: { starterCategory: true, starterCategorySeedTitle: area.title } });
    }
  }
  await db.runAsync("INSERT OR REPLACE INTO sync_metadata (key, value, updated_at) VALUES ('starter_life_areas_seeded', '1', ?)", timestamp());
  return !existing?.count;
}
/** Schema version 9. Call inside a transaction. */
export async function applyThreeLevels(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(MIGRATION_9);
  await normalizeHierarchy(db);
  // Captures still waiting in the old Inbox become notes under Uncategorised.
  const waiting = await db.getAllAsync<{ id: string; title: string; body: string | null }>(
    "SELECT id, title, body FROM inbox_items WHERE status = 'open' ORDER BY created_at",
  );
  for (const item of waiting) {
    await insertNode(db, { nodeType: "note", title: item.title, description: item.body, parentId: await ensureAction(db) });
    await db.runAsync("UPDATE inbox_items SET status = 'processed', updated_at = ? WHERE id = ?", timestamp(), item.id);
  }
  await db.execAsync(HIERARCHY_TRIGGERS);
  await db.execAsync("PRAGMA user_version = 9;");
}
