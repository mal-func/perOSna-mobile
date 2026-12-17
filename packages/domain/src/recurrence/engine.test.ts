import { describe, expect, it } from "vitest";
import { localWallTime, makeRescheduledOccurrence, markOverdue, materializeOccurrences, occurrenceDates, occurrenceKeyFor, transitionOccurrenceStatus } from "./engine";
import type { RecurrenceRule, TaskOccurrence } from "./types";

const makeRule = (overrides: Partial<RecurrenceRule> = {}): RecurrenceRule => ({
  id: "rule", ownerId: "owner", nodeId: "node", frequency: "daily", interval: 1,
  byWeekday: null, localTime: null, timezone: "UTC", startDate: "2026-01-01",
  endDate: null, maxOccurrences: null, durationSeconds: null, reminderOffsetSeconds: null,
  status: "active", ...overrides,
});

const makeOccurrence = (overrides: Partial<TaskOccurrence> = {}): TaskOccurrence => ({
  id: "old", ownerId: "owner", recurrenceRuleId: "rule", nodeId: "node", scheduleId: null,
  occurrenceKey: "2026-01-01Tdate[UTC]", scheduledDate: "2026-01-01",
  scheduledStartAt: null, scheduledEndAt: null, deadlineAt: null, status: "pending",
  completedAt: null, rescheduledFromOccurrenceId: null, ...overrides,
});

describe("recurrence engine (ported from FastAPI domain service)", () => {
  it("matches daily intervals and maximum occurrence count", () => {
    expect(occurrenceDates(makeRule({ interval: 2, maxOccurrences: 3 }), "2026-01-01", "2026-01-10"))
      .toEqual(["2026-01-01", "2026-01-03", "2026-01-05"]);
  });
  it("matches weekly weekday sets and interval weeks", () => {
    expect(occurrenceDates(makeRule({ frequency: "weekly", interval: 2, startDate: "2026-01-05", byWeekday: [0, 2], maxOccurrences: 4 }), "2026-01-01", "2026-01-31"))
      .toEqual(["2026-01-05", "2026-01-07", "2026-01-19", "2026-01-21"]);
  });
  it("anchors custom recurrence to the start date's Monday week", () => {
    expect(occurrenceDates(makeRule({ frequency: "custom", interval: 2, startDate: "2026-01-05", byWeekday: [1, 3] }), "2026-01-01", "2026-01-25"))
      .toEqual(["2026-01-06", "2026-01-08", "2026-01-20", "2026-01-22"]);
  });
  it("clips the first active week at the rule start date", () => {
    expect(occurrenceDates(makeRule({ frequency: "weekly", interval: 1, startDate: "2026-01-01", byWeekday: [0, 3, 5] }), "2026-01-01", "2026-01-10"))
      .toEqual(["2026-01-01", "2026-01-03", "2026-01-05", "2026-01-08", "2026-01-10"]);
  });
  it("clamps monthly recurrence to month ends and returns to its anchor day", () => {
    expect(occurrenceDates(makeRule({ frequency: "monthly", startDate: "2026-01-31" }), "2026-01-01", "2026-04-30"))
      .toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });
  it("handles leap-day monthly anchors", () => {
    expect(occurrenceDates(makeRule({ frequency: "monthly", startDate: "2024-01-29" }), "2024-02-01", "2025-03-31").slice(0, 3))
      .toEqual(["2024-02-29", "2024-03-29", "2024-04-29"]);
  });
  it("uses inclusive date ranges and end dates", () => {
    expect(occurrenceDates(makeRule({ endDate: "2026-01-03" }), "2026-01-02", "2026-01-09"))
      .toEqual(["2026-01-02", "2026-01-03"]);
  });
  it("resolves Asia/Kolkata wall time to UTC", () => {
    expect(localWallTime("2026-07-01", "09:15", "Asia/Kolkata")).toBe("2026-07-01T03:45:00.000Z");
  });
  it("moves nonexistent DST wall time forward to the first valid minute", () => {
    expect(localWallTime("2026-03-08", "02:30", "America/New_York")).toBe("2026-03-08T07:00:00.000Z");
  });
  it("chooses the earlier offset during a DST fold", () => {
    expect(localWallTime("2026-11-01", "01:30", "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
  });
  it("creates timezone-specific occurrence keys", () => {
    expect(occurrenceKeyFor(makeRule({ timezone: "Asia/Kolkata" }), "2026-01-01"))
      .not.toBe(occurrenceKeyFor(makeRule({ timezone: "UTC" }), "2026-01-01"));
  });
  it("materializes idempotently and computes duration", () => {
    const rule = makeRule({ localTime: "09:00", timezone: "Asia/Kolkata", durationSeconds: 1800 });
    const first = materializeOccurrences(rule, "2026-01-01", "2026-01-03", new Set(), (day) => day);
    const second = materializeOccurrences(rule, "2026-01-01", "2026-01-03", new Set(first.map((item) => item.occurrenceKey)), (day) => day);
    expect(first).toHaveLength(3);
    expect(first[0].scheduledStartAt).toBe("2026-01-01T03:30:00.000Z");
    expect(first[0].scheduledEndAt).toBe("2026-01-01T04:00:00.000Z");
    expect(second).toEqual([]);
  });
  it("marks date-only occurrences overdue after the local calendar day", () => {
    const occurrence = makeOccurrence();
    expect(markOverdue(occurrence, "2026-01-02T00:01:00.000Z", "Asia/Kolkata").status).toBe("overdue");
  });
  it("makes completion terminal", () => {
    const completed = transitionOccurrenceStatus(makeOccurrence(), "completed", "2026-01-01T00:00:00.000Z");
    expect(completed.status).toBe("completed");
    expect(completed.completedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(() => transitionOccurrenceStatus(completed, "in_progress", "2026-01-01T00:01:00.000Z")).toThrow(/closed/);
  });
  it("reschedules by preserving the old row and linking a replacement", () => {
    const result = makeRescheduledOccurrence(makeOccurrence(), { scheduledDate: "2026-01-02" }, "new");
    expect(result.original.status).toBe("rescheduled");
    expect(result.replacement.rescheduledFromOccurrenceId).toBe("old");
    expect(result.replacement.scheduledDate).toBe("2026-01-02");
    expect(result.replacement.status).toBe("pending");
  });
  it("allows explicit nulls when clearing a rescheduled time", () => {
    const result = makeRescheduledOccurrence(
      makeOccurrence({ scheduledStartAt: "2026-01-01T09:00:00.000Z" }),
      { scheduledStartAt: null },
      "new",
    );
    expect(result.replacement.scheduledStartAt).toBeNull();
  });
  it("rejects invalid custom weekdays and time zones", () => {
    expect(() => occurrenceDates(makeRule({ frequency: "custom", byWeekday: null }), "2026-01-01", "2026-01-10")).toThrow(/requires byWeekday/);
    expect(() => occurrenceDates(makeRule({ timezone: "Not/AZone" }), "2026-01-01", "2026-01-10")).toThrow(/IANA/);
  });
  it("rejects rescheduling terminal occurrences", () => {
    expect(() => makeRescheduledOccurrence(makeOccurrence({ status: "completed" }), {}, "new")).toThrow(/no longer/);
  });
});
