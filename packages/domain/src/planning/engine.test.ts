import { describe, expect, it } from "vitest";
import { assertSchedulableNode, mergeSchedulePatch, primaryDescendantIds, validateSchedule } from "./engine";

const node = "12345678-1234-5678-1234-567812345678";

describe("planning engine (ported from FastAPI domain service and schemas)", () => {
  it("preserves date-only periods without inventing midnight UTC", () => {
    const schedule = validateSchedule({ nodeId: node, scheduleKind: "period", plannedStartDate: "2026-01-01", plannedEndDate: "2026-03-31", timezone: "Asia/Kolkata" });
    expect(schedule.plannedStartDate).toBe("2026-01-01");
    expect(schedule.plannedStartAt).toBeNull();
    expect(schedule.plannedEndAt).toBeNull();
  });
  it("normalizes deadline independently of planned end", () => {
    const schedule = validateSchedule({ nodeId: node, scheduleKind: "deadline", deadlineAt: "2026-04-01T12:00:00+05:30", timezone: "Asia/Kolkata", targetDurationSeconds: 3600 });
    expect(schedule.deadlineAt).toBe("2026-04-01T06:30:00.000Z");
    expect(schedule.plannedEndAt).toBeNull();
  });
  it("requires both instant boundaries for a time block", () => {
    expect(() => validateSchedule({ nodeId: node, scheduleKind: "time_block", plannedStartAt: "2026-04-01T09:00:00Z" })).toThrow(/plannedStartAt and plannedEndAt/);
  });
  it("rejects invalid zones and naive datetimes", () => {
    expect(() => validateSchedule({ nodeId: node, scheduleKind: "deadline", deadlineAt: "2026-04-01T09:00:00", timezone: "Not/AZone" })).toThrow();
  });
  it("rejects end before start", () => {
    expect(() => validateSchedule({ nodeId: node, scheduleKind: "time_block", plannedStartAt: "2026-04-02T09:00:00Z", plannedEndAt: "2026-04-01T09:00:00Z" })).toThrow(/precede/);
  });
  it("allows bounded user-level availability windows", () => {
    const value = validateSchedule({ nodeId: null, scheduleKind: "availability", plannedStartDate: "2026-12-08", plannedEndDate: "2026-12-12", timezone: "Asia/Kolkata" });
    expect(value.nodeId).toBeNull();
    expect(value.plannedStartDate).toBe("2026-12-08");
  });
  it("rejects incomplete or node-bound availability", () => {
    expect(() => validateSchedule({ nodeId: null, scheduleKind: "availability", plannedStartDate: "2026-12-08" })).toThrow(/both/);
    expect(() => validateSchedule({ nodeId: node, scheduleKind: "availability", plannedStartDate: "2026-12-08", plannedEndDate: "2026-12-12" })).toThrow(/user-level/);
  });
  it("rejects mixing date-only and instant windows", () => {
    expect(() => validateSchedule({ nodeId: node, scheduleKind: "period", plannedStartDate: "2026-01-01", plannedEndAt: "2026-01-02T00:00:00Z" })).toThrow(/either/);
  });
  it("validates schedulable node types", () => {
    expect(() => assertSchedulableNode("resource")).toThrow(/cannot be scheduled/);
    expect(() => assertSchedulableNode("task")).not.toThrow();
  });
  it("merges patches against the complete current schedule", () => {
    const current = validateSchedule({ nodeId: node, scheduleKind: "time_block", plannedStartAt: "2026-04-01T09:00:00Z", plannedEndAt: "2026-04-01T10:00:00Z", timezone: "UTC" });
    expect(() => mergeSchedulePatch(current, { plannedEndAt: "2026-04-01T08:00:00Z" })).toThrow(/precede/);
  });
  it("scopes to primary descendants and excludes cross-links", () => {
    const result = primaryDescendantIds("root", [
      { sourceNodeId: "child", targetNodeId: "root", relationshipType: "part of" },
      { sourceNodeId: "root", targetNodeId: "grandchild", relationshipType: "contains" },
      { sourceNodeId: "cross", targetNodeId: "root", relationshipType: "related to" },
    ]);
    expect(result).toEqual(new Set(["root", "child", "grandchild"]));
  });
});
