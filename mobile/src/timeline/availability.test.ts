import { describe, expect, it } from "vitest";

import { availability, covered, periodBounds } from "./availability";

const at = (hour: number) => Date.UTC(2026, 11, 30, 0, 0) + hour * 3_600_000;
const HOUR = 3600;

describe("period availability", () => {
  it("takes an overlapping minute once, and lists the clash", () => {
    const plans = [{ title: "Write", start: at(9), end: at(11) }, { title: "Call", start: at(10), end: at(12) }];
    const found = availability(at(0), at(24), at(0), plans, []);
    expect(found.planned).toMatchObject({ occupied: 3 * HOUR, effort: 4 * HOUR, remaining: 21 * HOUR });
    expect(found.planned.conflicts).toEqual([{ first: "Write", second: "Call", start: at(10), seconds: HOUR }]);
  });

  it("counts only the part of a night inside the period", () => {
    expect(covered([{ start: at(-2), end: at(6) }, { start: at(23), end: at(31) }], at(0), at(24))).toBe(7 * HOUR);
  });

  it("keeps planned and tracked apart and never calls unrecorded time free", () => {
    const sleep = { title: "Sleep", start: at(0), end: at(8) };
    const later = { title: "Gym", start: at(18), end: at(19) };
    const found = availability(at(0), at(24), at(12), [sleep, later], [{ start: at(0), end: at(7) }, { start: at(11), end: at(30) }]);
    expect(found.planned.occupied).toBe(9 * HOUR);
    expect(found.actual).toEqual({ tracked: 8 * HOUR, unrecorded: 4 * HOUR, ahead: 12 * HOUR, plannedAhead: HOUR, unplannedAhead: 11 * HOUR });
  });

  it("has nothing ahead for a past period and nothing gone for a future one", () => {
    expect(availability(at(0), at(24), at(48), [], []).actual).toMatchObject({ unrecorded: 24 * HOUR, ahead: 0 });
    expect(availability(at(0), at(24), at(-5), [], []).actual).toMatchObject({ unrecorded: 0, ahead: 24 * HOUR });
  });

  it("bounds today, a Monday week, a month and custom days", () => {
    const now = new Date(2026, 11, 31, 2, 45);
    const days = (kind: "today" | "week" | "month" | "custom", custom?: { first: Date; last: Date }) => {
      const { from, to } = periodBounds(kind, now, custom);
      return [from.getDate(), from.getDay(), to.getDate()];
    };
    expect(days("today")).toEqual([31, 4, 1]);
    expect(days("week")).toEqual([28, 1, 4]);
    expect(days("month")).toEqual([1, 2, 1]);
    expect(days("custom", { first: new Date(2026, 11, 2), last: new Date(2026, 11, 4) })).toEqual([2, 3, 5]);
  });

  it("uses the real length of a day with a clock change", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/London";
    const { from, to } = periodBounds("today", new Date(2026, 9, 25, 12));
    expect(availability(from.getTime(), to.getTime(), 0, [], []).total).toBe(25 * HOUR);
    process.env.TZ = zone;
  });
});
