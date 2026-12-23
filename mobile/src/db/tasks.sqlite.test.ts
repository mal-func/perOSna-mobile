import { createRequire } from "node:module";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

import {
  addCheckpoint, createLocalSchedule, createNode, createRelationship, getResumption, listOpenTasks,
  setCustomField, setLifecycle, setTaskAssigneeBulk, setTaskStatus,
} from "./repository";
import { INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8 } from "./schema";
import { RealSQLiteAdapter } from "./testAdapter";

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;
const open: RealSQLiteAdapter[] = [];
beforeAll(async () => {
  SQL = await initSqlJs({ locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") });
});
afterEach(() => open.splice(0).forEach((db) => db.close()));

async function fixture() {
  const raw = new SQL.Database();
  [INITIAL_SCHEMA, MIGRATION_2, MIGRATION_3, MIGRATION_4, MIGRATION_5, MIGRATION_6, MIGRATION_7, MIGRATION_8].forEach((sql) => raw.exec(sql));
  const db = new RealSQLiteAdapter(raw);
  open.push(db);
  const expo = db.asExpoDatabase();
  const area = await createNode(expo, { title: "Area", nodeType: "life_area" });
  const activity = await createNode(expo, { title: "Writing", nodeType: "activity", parentId: area });
  const task = (title: string) => createNode(expo, { title, nodeType: "task", parentId: activity });
  const properties = (id: string) => JSON.parse(String(db.raw.exec("SELECT properties_json FROM memory_nodes WHERE id = ?", [id])[0]!.values[0]![0]));
  return { db, expo, activity, task, properties };
}

describe("tasks and item details", () => {
  it("orders ready tasks before blocked ones and unblocks on completion", async () => {
    const { expo, task } = await fixture();
    const draft = await task("Draft");
    const publish = await task("Publish");
    const research = await task("Research");
    await createRelationship(expo, { sourceId: publish, targetId: draft, relationshipType: "depends on" });
    await createRelationship(expo, { sourceId: research, targetId: draft, relationshipType: "prerequisite for" });
    let list = await listOpenTasks(expo);
    expect(list[0]!.title).toBe("Research");
    expect(list.find((item) => item.id === draft)!.blockedBy).toEqual(["Research"]);
    await setTaskStatus(expo, research, "completed");
    await setTaskStatus(expo, draft, "completed");
    list = await listOpenTasks(expo);
    expect(list.map((item) => [item.title, item.blockedBy])).toEqual([["Publish", []]]);
  });

  it("assigns in bulk, keeps custom fields and lifecycle, and logs the changes", async () => {
    const { db, expo, activity, task, properties } = await fixture();
    const first = await task("First");
    const person = await createNode(expo, { title: "Asha", nodeType: "person" });
    await setTaskAssigneeBulk(expo, [first], person);
    expect(properties(first).assignedPersonId).toBe(person);
    await expect(setTaskAssigneeBulk(expo, [activity], person)).rejects.toThrow(/Only tasks/);
    const changes = db.count("change_log");
    await setCustomField(expo, activity, "Venue", "Library");
    await setCustomField(expo, activity, "__proto__", "safe");
    await setLifecycle(expo, activity, "paused");
    expect(properties(activity).custom.Venue).toBe("Library");
    await setCustomField(expo, activity, "Venue", "");
    expect(properties(activity).custom?.Venue).toBeUndefined();
    expect(properties(activity).lifecycle).toBe("paused");
    expect(db.count("change_log")).toBe(changes + 4);
    await expect(setLifecycle(expo, first, "completed")).rejects.toThrow(/no lifecycle/);
  });

  it("summarises an item with everything under it, and allows dated reminders for people", async () => {
    const { expo, activity, task } = await fixture();
    const child = await task("Outline");
    await addCheckpoint(expo, child, "Three sections");
    const summary = await getResumption(expo, activity);
    expect(summary.tasks.map((item) => item.id)).toEqual([child]);
    expect(summary.checkpoints.map((item) => item.title)).toEqual(["Three sections"]);
    expect(summary.events.some((event) => event.node_id === child)).toBe(true);
    const person = await createNode(expo, { title: "Ravi", nodeType: "person" });
    await expect(createLocalSchedule(expo, {
      nodeId: person, scheduleKind: "deadline", deadlineAt: "2027-01-05T03:30:00.000Z", timezone: "Asia/Kolkata",
    })).resolves.toBeTruthy();
  });
});
