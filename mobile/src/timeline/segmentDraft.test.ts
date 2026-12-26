import { describe, expect, it } from "vitest";

import { fromDraft, toDraft } from "./segmentDraft";

describe("correction segment drafts", () => {
  it("keeps untouched instants exact", () => {
    const draft = toDraft("focus", "2026-03-10T08:15:42.500Z", "2026-03-10T09:00:07.000Z");
    expect(fromDraft(draft)).toEqual({ mode: "focus", startedAt: "2026-03-10T08:15:42.500Z", endedAt: "2026-03-10T09:00:07.000Z" });
  });

  it("reads edited text as local time", () => {
    expect(fromDraft({ mode: "background", start: "2026-03-10 9:05", end: "2026-03-10 10:00" }).startedAt)
      .toBe(new Date(2026, 2, 10, 9, 5).toISOString());
  });

  it("rejects impossible or malformed times", () => {
    for (const start of ["2026-02-30 10:00", "2026-03-10 25:00", "tomorrow", ""]) {
      expect(() => fromDraft({ mode: "focus", start, end: "2026-03-10 10:00" })).toThrow(/YYYY-MM-DD/);
    }
  });
});
