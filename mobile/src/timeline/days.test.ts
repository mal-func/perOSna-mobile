import { describe, expect, it } from "vitest";

import { dayHistory, recentDays } from "./days";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
const session = (id: string, nodeId: string, from: string, to: string | null, mode = "focus") =>
  ({ id, nodeId, segments: [{ startedAt: from, endedAt: to, mode }] }) as Parameters<typeof dayHistory>[0][number];
const shape = (days: ReturnType<typeof dayHistory>) =>
  days.map((day) => [new Date(day.date).getDate(), day.seconds / 3600, day.blocks.map((block) => block.sessionId)]);

describe("days worked", () => {
  it("lists only days with work, in order, and splits a night at midnight", () => {
    const days = dayHistory([session("b", "y", at(9, 10), at(9, 11)), session("a", "x", at(3, 23), at(4, 2))]);
    expect(shape(days)).toEqual([[3, 1, ["a"]], [4, 2, ["a"]], [9, 1, ["b"]]]);
  });

  it("keeps background work and counts an open session up to now", () => {
    const [day] = dayHistory([session("a", "x", at(5, 9), null, "background")], Date.parse(at(5, 12)));
    expect([day!.seconds, day!.blocks[0]!.mode]).toEqual([3 * 3600, "background"]);
  });

  it("marks which of the recent days had work", () => {
    const days = dayHistory([session("a", "x", at(8, 9), at(8, 10))]);
    expect(recentDays(days, 3, Date.parse(at(9, 12))).map((day) => day.seconds)).toEqual([0, 3600, 0]);
  });
});
