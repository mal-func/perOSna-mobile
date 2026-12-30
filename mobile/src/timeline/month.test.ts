import { describe, expect, it } from "vitest";
import type { TrackingSession } from "@perosna/domain";

import { dayHistory } from "./days";
import { dateTitle, dayKey, monthGrid, monthTitle } from "./month";

describe("calendar month", () => {
  it("lays out weeks from Monday and crosses years", () => {
    const january = monthGrid(2027, 0);
    expect(january[0]).toEqual([null, null, null, null, "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(january.flat().filter(Boolean)).toHaveLength(31);
    expect(monthGrid(2027, -1).flat()).toContain("2026-12-31");
    expect(monthTitle(2027, -1)).toBe("December 2026");
    expect(monthGrid(2028, 1).flat()).toContain("2028-02-29");
    expect(dateTitle("2026-12-30")).toBe("30 December 2026");
  });

  it("marks both local days for work across midnight", () => {
    const start = new Date(2026, 11, 31, 23, 30);
    const end = new Date(2027, 0, 1, 0, 45);
    const session = { id: "s", nodeId: "n", segments: [{ mode: "focus", startedAt: start.toISOString(), endedAt: end.toISOString() }] } as unknown as TrackingSession;
    expect(dayHistory([session]).map((day) => [dayKey(day.date), day.seconds])).toEqual([["2026-12-31", 1800], ["2027-01-01", 2700]]);
  });
});
