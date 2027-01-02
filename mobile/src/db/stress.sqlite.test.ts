/** A large life: 200 domains, 3,000 activities, 10,000 actions, 20,000 sessions. The screens must stay quick. */
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({ randomUUID: () => "10000000-0000-4000-8000-000000000001", getRandomBytes: (size: number) => new Uint8Array(size) }));
vi.mock("../notifications", () => ({
  cancelOccurrenceReminder: vi.fn(), cancelScheduleReminder: vi.fn(), reconcileScheduledReminders: vi.fn(), scheduleLocalScheduleReminder: vi.fn(),
}));

import { areaSummaries, mostActiveAreas, nextSteps, returnCandidates } from "./insights";
import { listCurrentSessions } from "./repository";
import { resourceReport } from "./resources";
import { testDatabase } from "./testDatabase";
import { childrenOf, history, isDormant, sharedRelations, itemTimeline, lastWorkedByNode, loadTree, pathLabel, plannedItems, recentWork, subtree, allSessions } from "./views";

const DOMAINS = 200, ACTIVITIES = 3000, ACTIONS = 10_000, SESSIONS = 20_000;
/** Generous: a test machine with a WebAssembly database is not a phone, but a step that grows with the square of the data takes minutes here. */
const LIMIT_MS = 1500;

async function crowded() {
  const adapter = await testDatabase();
  const raw = adapter.raw;
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000).toISOString();
  raw.exec("BEGIN");
  const node = raw.prepare("INSERT INTO memory_nodes (id, node_type, title, properties_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
  const edge = raw.prepare("INSERT INTO memory_relationships (id, source_id, target_id, relationship_type, properties_json, created_at) VALUES (?, ?, ?, 'contains', '{}', ?)");
  const add = (id: string, type: string, parent: string | null, properties = "{}") => {
    node.run([id, type, `${type} ${id}`, properties, at(0), at(0)]);
    if (parent) edge.run([`e-${id}`, parent, id, at(0)]);
  };
  for (let i = 0; i < DOMAINS; i += 1) add(`d${i}`, "life_area", null);
  for (let i = 0; i < ACTIVITIES; i += 1) add(`v${i}`, "activity", `d${i % DOMAINS}`);
  for (let i = 0; i < ACTIONS; i += 1) add(`a${i}`, "action", `v${i % ACTIVITIES}`, i % 5 === 0 ? '{"nextStep":"carry on"}' : "{}");
  const session = raw.prepare("INSERT INTO tracking_sessions (id, node_id, title, status, started_at, ended_at, created_at, updated_at) VALUES (?, ?, 'work', 'completed', ?, ?, ?, ?)");
  const segment = raw.prepare("INSERT INTO tracking_session_segments (id, session_id, mode, started_at, ended_at, created_at) VALUES (?, ?, 'focus', ?, ?, ?)");
  for (let i = 0; i < SESSIONS; i += 1) {
    const start = at(i * 20), end = at(i * 20 + 15);
    session.run([`s${i}`, `a${(i * 7) % ACTIONS}`, start, end, start, end]);
    segment.run([`g${i}`, `s${i}`, start, end, start]);
  }
  raw.exec("COMMIT");
  [node, edge, session, segment].forEach((statement) => statement.free());
  return adapter.asExpoDatabase();
}

describe("with thousands of items", () => {
  it("keeps every screen's reading and working-out quick", async () => {
    const db = await crowded();
    const slow: string[] = [];
    const time = async <T>(name: string, work: () => T | Promise<T>): Promise<T> => {
      const start = performance.now();
      const result = await work();
      const ms = Math.round(performance.now() - start);
      if (process.env.STRESS_LOG) console.log(`${name}: ${ms}ms`);
      if (ms > LIMIT_MS) slow.push(`${name}: ${ms}ms`);
      return result;
    };
    const tree = await time("tree", () => loadTree(db));
    expect(tree.size).toBeGreaterThanOrEqual(DOMAINS + ACTIVITIES + ACTIONS);
    expect((await time("sessions", () => allSessions(db))).length).toBe(SESSIONS);
    await time("sessions again", () => allSessions(db));
    await time("running", () => listCurrentSessions(db));
    await time("every path", () => [...tree.keys()].map((id) => pathLabel(tree, id)));
    await time("every domain's contents", () => childrenOf(tree, null, "life_area").map((area) => [subtree(tree, area.id), childrenOf(tree, area.id, "activity")]));
    await time("dormant", async () => { const worked = await lastWorkedByNode(db); return childrenOf(tree, null, "activity").map((item) => isDormant(tree, item.id, worked)); });
    await time("planned", () => plannedItems(db, tree, null));
    await time("recent", () => recentWork(db, tree, null, 10));
    await time("next steps", () => nextSteps(db, tree));
    await time("return to", () => returnCandidates(db, tree));
    await time("return to, by use", () => returnCandidates(db, tree, Date.now(), 8, { sort: "most" }));
    await time("everything to return to", () => returnCandidates(db, tree, Date.now(), 1000));
    await time("resources", () => resourceReport(db, tree, null));
    await time("history", () => history(db, tree, subtree(tree, "d0")));
    await time("related", () => sharedRelations(db, tree, "a1"));
    await time("domain lines", () => areaSummaries(db, tree));
    await time("most active", () => mostActiveAreas(db, tree));
    await time("timeline list", () => itemTimeline(db, tree, null));
    expect(slow).toEqual([]);
  }, 600_000);
});
