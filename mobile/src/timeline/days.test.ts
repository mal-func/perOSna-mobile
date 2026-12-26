import { describe, expect, it } from "vitest";

import { dayHistory } from "./days";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
const session = (id: string, nodeId: string, from: string, to: string | null) =>
  ({ id, nodeId, segments: [{ startedAt: from, endedAt: to }] }) as Parameters<typeof dayHistory>[0][number];

describe("days worked", () => {
  it("lists only days with work and splits a night at midnight", () => {
    const days = dayHistory([session("a", "x", at(3, 23), at(4, 2)), session("b", "y", at(9, 10), at(9, 11))]);
    expect(days.map((day) => [new Date(day.date).getDate(), day.seconds / 3600, day.sessionIds])).toEqual([[3, 1, ["a"]], [4, 2, ["a"]], [9, 1, ["b"]]]);
  });

  it("counts an open session up to now", () => {
    expect(dayHistory([session("a", "x", at(5, 9), null)], Date.parse(at(5, 12)))[0]!.seconds).toBe(3 * 3600);
  });
});
