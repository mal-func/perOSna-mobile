import { describe, expect, it } from "vitest";

import { reminderInstant } from "./reminderDate";

const now = new Date(2026, 11, 23, 20, 0);

describe("reminder dates", () => {
  it("uses 09:00 local on a future date", () => {
    expect(reminderInstant("2027-01-05", false, now)).toBe(new Date(2027, 0, 5, 9).toISOString());
  });
  it("rolls to the next anniversary, including leap days", () => {
    expect(reminderInstant("1990-03-10", true, now)).toBe(new Date(2027, 2, 10, 9).toISOString());
    expect(reminderInstant("2024-02-29", true, now)).toBe(new Date(2027, 1, 28, 9).toISOString());
  });
  it("rejects past, impossible and missing dates", () => {
    expect(() => reminderInstant("2026-12-23", false, now)).toThrow(/passed/);
    expect(() => reminderInstant("2027-02-30", false, now)).toThrow(/exist/);
    expect(() => reminderInstant("", true, now)).toThrow(/YYYY/);
  });
});
