import { describe, expect, it } from "vitest";
import type { TrackingSession } from "@perosna/domain";

import { layoutAxis, stack, ticks, windowFor, ZOOMS, stepAnchor } from "./axis";

const at = (hour: number, minute = 0) => Date.UTC(2026, 0, 10, hour, minute);
const iso = (value: number) => new Date(value).toISOString();
const session = (id: string, mode: "focus" | "background", start: number, end: number | null): TrackingSession => ({
  id, nodeId: id, title: id, status: end ? "completed" : mode, startedAt: iso(start), endedAt: end ? iso(end) : null,
  currentStateSince: end ? null : iso(start), focusGroupId: null, persistentBackground: false,
  segments: [{ id: `${id}-s`, sessionId: id, mode, startedAt: iso(start), endedAt: end ? iso(end) : null }],
} as TrackingSession);

describe("single time axis", () => {
  it("keeps one Focus session primary and everything else secondary", () => {
    const layout = layoutAxis([
      session("write", "focus", at(9), at(12)), session("call", "focus", at(10), at(11)),
      session("music", "background", at(8), at(10)), session("wash", "background", at(9), at(10)),
    ], at(0), at(23), at(14), iso(at(7)));
    expect(layout.primary.map((piece) => [piece.sessionId, piece.start, piece.end])).toEqual([
      ["write", at(9), at(10)], ["call", at(10), at(11)], ["write", at(11), at(12)],
    ]);
    expect(layout.secondary.map((piece) => piece.sessionId).sort()).toEqual(["music", "wash", "write"]);
    for (let index = 1; index < layout.primary.length; index += 1) expect(layout.primary[index]!.start).toBeGreaterThanOrEqual(layout.primary[index - 1]!.end);
    expect(layout.gaps.map((gap) => [gap.start, gap.end])).toEqual([[at(7), at(8)], [at(12), at(14)]]);
  });

  it("runs an open session to now, and scopes sessions without inventing gaps", () => {
    const layout = layoutAxis([session("a", "focus", at(9), null), session("b", "focus", at(7), at(8))],
      at(0), at(23), at(10), iso(at(7)), (item) => item.id === "a");
    expect(layout.primary).toMatchObject([{ start: at(9), end: at(10) }]);
    expect(layout.gaps.map((gap) => [gap.start, gap.end])).toEqual([[at(8), at(9)]]);
    expect(layoutAxis([], at(0), at(23), at(10), null).gaps).toEqual([]);
  });

  it("ends the window soon after the last scheduled item, within the zoom's reach", () => {
    const now = at(12);
    const near = windowFor("day", now, now, [now + 2 * 86_400_000]);
    expect(near.from).toBe(now - ZOOMS.day.past);
    expect(near.to).toBeGreaterThan(now + 2 * 86_400_000);
    expect(near.to).toBeLessThan(now + 3 * 86_400_000);
    expect(windowFor("day", now, now, [now + 30 * 86_400_000]).to).toBe(now + ZOOMS.day.future);
  });

  it("labels local midnights correctly across a clock change", () => {
    const previous = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      const marks = ticks("day", Date.UTC(2026, 2, 28), Date.UTC(2026, 2, 31));
      for (const mark of marks) expect(new Date(mark.at).getHours() % 6).toBe(0);
      const midnights = marks.filter((mark) => new Date(mark.at).getHours() === 0).map((mark) => mark.at);
      expect(midnights.at(-1)! - midnights.at(-2)!).toBe(24 * 3_600_000);
      expect(midnights.some((value, index) => index > 0 && value - midnights[index - 1]! === 23 * 3_600_000)).toBe(true);
    } finally { process.env.TZ = previous; }
  });

  it("stacks overlapping plans", () => {
    expect(stack([{ key: "a", start: 0, end: 10 }, { key: "b", start: 5, end: 6 }, { key: "c", start: 10, end: 11 }]).map((item) => item.row)).toEqual([0, 1, 0]);
  });
});

describe("work across midnight", () => {
  it("stays one unbroken bar in the window and is split only by the window edges", () => {
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const session = {
      id: "night", nodeId: "n", title: "Night shift", status: "completed",
      startedAt: new Date(at(10, 23)).toISOString(), endedAt: new Date(at(11, 2)).toISOString(),
      segments: [{ id: "s", sessionId: "night", mode: "focus", startedAt: new Date(at(10, 23)).toISOString(), endedAt: new Date(at(11, 2)).toISOString() }],
    } as Parameters<typeof layoutAxis>[0][number];
    const spans = (from: number, to: number) => layoutAxis([session], from, to, at(12, 0), null, null).primary.map((piece) => [piece.start, piece.end]);
    expect(spans(at(10, 0), at(12, 0))).toEqual([[at(10, 23), at(11, 2)]]);
    expect(spans(at(11, 0), at(12, 0))).toEqual([[at(11, 0), at(11, 2)]]);
  });
});

describe("background time", () => {
  it("keeps the whole stretch visible, in the main lane wherever no Focus covers it", () => {
    const at = (hour: number) => new Date(2026, 11, 10, hour).getTime();
    const session = (id: string, mode: "focus" | "background", from: number, to: number) => ({
      id, nodeId: id, title: id, status: "completed", startedAt: new Date(at(from)).toISOString(), endedAt: new Date(at(to)).toISOString(),
      segments: [{ id: `s-${id}`, sessionId: id, mode, startedAt: new Date(at(from)).toISOString(), endedAt: new Date(at(to)).toISOString() }],
    }) as Parameters<typeof layoutAxis>[0][number];
    const layout = layoutAxis([session("music", "background", 9, 15), session("work", "focus", 11, 13)], at(0), at(23), at(23), null);
    expect(layout.alone.map((piece) => [piece.start, piece.end])).toEqual([[at(9), at(11)], [at(13), at(15)]]);
    expect(layout.secondary.map((piece) => [piece.start, piece.end])).toEqual([[at(9), at(15)]]);
  });
});

describe("arrow steps", () => {
  const local = (...at: [number, number, number, number?]) => new Date(at[0], at[1], at[2], at[3] ?? 12).getTime();

  it("moves one unit of the chosen view", () => {
    const start = local(2027, 0, 1);
    expect(stepAnchor("hours", start, 1)).toBe(local(2027, 0, 1, 13));
    expect(stepAnchor("day", start, 1)).toBe(local(2027, 0, 2));
    expect(stepAnchor("day", start, -1)).toBe(local(2026, 11, 31));
    expect(stepAnchor("week", start, 1)).toBe(local(2027, 0, 8));
    expect(stepAnchor("month", start, 1)).toBe(local(2027, 1, 1));
    expect(stepAnchor("year", start, -1)).toBe(local(2026, 0, 1));
  });

  it("does not spill past a shorter month", () => {
    expect(stepAnchor("month", local(2027, 0, 31), 1)).toBe(local(2027, 1, 28));
    expect(stepAnchor("year", local(2028, 1, 29), 1)).toBe(local(2029, 1, 28));
  });
});
