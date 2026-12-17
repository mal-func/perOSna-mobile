import { describe, expect, it } from "vitest";
import { buildActualTimeline, collectTimelineDescendants } from "./engine";
import type { ActualTimelineInput } from "./types";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 9, minute)).toISOString();
const base: ActualTimelineInput = {
  range: { from: at(0), to: at(60), asOf: at(60), timezone: "Asia/Kolkata" },
  sessions: [
    { id: "s1", nodeId: "n1", title: "Research", status: "completed" },
    { id: "s2", nodeId: "n2", title: "Reading", status: "paused" },
    { id: "s3", nodeId: null, title: "Unassigned", status: "completed" },
  ],
  nodes: [{ id: "n1", nodeType: "activity", title: "Research" }, { id: "n2", nodeType: "activity", title: "Reading" }],
  segments: [
    { id: "a", sessionId: "s1", mode: "focus", startedAt: at(0), endedAt: at(20) },
    { id: "b", sessionId: "s2", mode: "background", startedAt: at(10), endedAt: at(30) },
    { id: "c", sessionId: "s2", mode: "background", startedAt: at(40), endedAt: at(45) },
    { id: "d", sessionId: "s3", mode: "focus", startedAt: at(0), endedAt: at(50) },
  ],
  trackingStartedAt: at(0),
};

describe("actual timeline reconstruction", () => {
  it("preserves concurrent intervals and excludes null-node sessions from assigned lanes", () => {
    const result = buildActualTimeline(base);
    expect(result.intervals.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(result.intervals[1].nodeTitle).toBe("Reading");
  });
  it("derives unassigned gaps from the union of assigned intervals, not a competing timer", () => {
    const result = buildActualTimeline(base);
    expect(result.unassignedIntervals).toEqual([{ startedAt: at(30), endedAt: at(40) }, { startedAt: at(45), endedAt: at(60) }]);
  });
  it("reconstructs pauses between segments and ongoing paused state", () => {
    const result = buildActualTimeline(base);
    expect(result.pausedIntervals).toEqual([{ sessionId: "s2", startedAt: at(30), endedAt: at(40) }, { sessionId: "s2", startedAt: at(45), endedAt: at(60), isOpen: true }]);
  });
  it("clips intervals to range and as-of boundary", () => {
    const result = buildActualTimeline({ ...base, range: { ...base.range, from: at(15), to: at(90), asOf: at(35) } });
    expect(result.intervals.map((item) => [item.startedAt, item.endedAt])).toEqual([[at(15), at(20)], [at(15), at(30)]]);
  });
  it("does not infer unassigned time when tracking start is unknown", () => {
    expect(buildActualTimeline({ ...base, trackingStartedAt: null }).unassignedIntervals).toEqual([]);
  });
  it("rejects invalid ranges, offsets and timezones", () => {
    expect(() => buildActualTimeline({ ...base, range: { ...base.range, to: at(0) } })).toThrow(/later/);
    expect(() => buildActualTimeline({ ...base, range: { ...base.range, from: "2026-01-01T09:00:00" } })).toThrow(/UTC offset/);
    expect(() => buildActualTimeline({ ...base, range: { ...base.range, timezone: "Mars/Olympus" } })).toThrow(/IANA/);
  });
});

describe("contextual timeline hierarchy scope", () => {
  it("follows only primary contains and part-of relationships and prevents cycles", () => {
    const result = collectTimelineDescendants("root", new Set(["root", "child", "leaf", "related"]), [
      { sourceId: "root", targetId: "child", type: "contains" },
      { sourceId: "leaf", targetId: "child", type: "part of" },
      { sourceId: "root", targetId: "related", type: "related to" },
      { sourceId: "leaf", targetId: "root", type: "contains" },
    ]);
    expect([...result].sort()).toEqual(["child", "leaf", "root"]);
  });
});

describe("planned timeline projection", () => {
  const range = { from: "2026-01-01T00:00:00Z", to: "2026-01-08T00:00:00Z", asOf: "2026-01-08T00:00:00Z", timezone: "Asia/Kolkata" };
  const nodes = [
    { id: "root", nodeType: "project", title: "Project" },
    { id: "child", nodeType: "task", title: "Task" },
    { id: "other", nodeType: "task", title: "Other" },
  ];
  it("includes date-only and instant records and returns unscheduled nodes", async () => {
    const { buildPlanningTimeline } = await import("./engine");
    const result = buildPlanningTimeline({
      range, nodes, includeUnscheduled: true,
      items: [
        { id: "date", nodeId: "child", itemType: "schedule", title: "Date block", status: "active", startAt: null, endAt: null, startDate: "2026-01-02", endDate: "2026-01-03", deadlineAt: null, timezone: "Asia/Kolkata" },
        { id: "instant", nodeId: "other", itemType: "occurrence", title: "Timed task", status: "pending", startAt: "2026-01-04T10:00:00Z", endAt: "2026-01-04T11:00:00Z", startDate: null, endDate: null, deadlineAt: null, timezone: "UTC" },
      ],
    });
    expect(result.items.map((item) => item.id)).toEqual(["date", "instant"]);
    expect(result.unscheduled.map((item) => item.id)).toEqual(["root"]);
  });
  it("applies hierarchy scope and retains unscoped availability", async () => {
    const { buildPlanningTimeline } = await import("./engine");
    const result = buildPlanningTimeline({
      range, nodes, scopeNodeId: "root",
      relationships: [{ sourceId: "root", targetId: "child", type: "contains" }],
      items: [
        { id: "child", nodeId: "child", itemType: "schedule", title: "Child", status: "active", startAt: "2026-01-02T10:00:00Z", endAt: "2026-01-02T11:00:00Z", startDate: null, endDate: null, deadlineAt: null, timezone: "UTC" },
        { id: "availability", nodeId: null, itemType: "schedule", title: "Availability", status: "active", startAt: "2026-01-02T10:00:00Z", endAt: "2026-01-02T11:00:00Z", startDate: null, endDate: null, deadlineAt: null, timezone: "UTC" },
        { id: "other", nodeId: "other", itemType: "schedule", title: "Other", status: "active", startAt: "2026-01-02T10:00:00Z", endAt: "2026-01-02T11:00:00Z", startDate: null, endDate: null, deadlineAt: null, timezone: "UTC" },
      ],
    });
    expect(result.items.map((item) => item.id)).toEqual(["availability", "child"]);
  });
});

describe("planned timeline date-only boundaries", () => {
  it("does not treat a one-day item as continuing indefinitely", async () => {
    const { buildPlanningTimeline } = await import("./engine");
    const result = buildPlanningTimeline({
      range: { from: "2026-01-05T00:00:00Z", to: "2026-01-08T00:00:00Z", asOf: "2026-01-08T00:00:00Z", timezone: "UTC" },
      nodes: [{ id: "n", nodeType: "task", title: "Task" }],
      items: [
        { id: "past", nodeId: "n", itemType: "schedule", title: "Past date", status: "active", startAt: null, endAt: null, startDate: "2026-01-02", endDate: null, deadlineAt: null, timezone: "UTC" },
        { id: "inside", nodeId: "n", itemType: "schedule", title: "Inside date", status: "active", startAt: null, endAt: null, startDate: "2026-01-06", endDate: null, deadlineAt: null, timezone: "UTC" },
      ],
    });
    expect(result.items.map((item) => item.id)).toEqual(["inside"]);
  });
});
