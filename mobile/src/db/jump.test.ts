import { describe, expect, it } from "vitest";

import { orderBy } from "./jump";

const items = [
  { id: "busy", seconds: 900, lastWorked: "2026-12-20", openedAt: "" },
  { id: "never", seconds: 0, lastWorked: "", openedAt: "2026-12-25" },
  { id: "some", seconds: 60, lastWorked: "2026-12-24", openedAt: "2026-12-26" },
];

describe("jump back into", () => {
  it("orders by how much was done or when it was last opened", () => {
    const ids = (sort: "most" | "least" | "opened") => orderBy(sort, items).map((item) => item.id);
    expect(ids("most")).toEqual(["busy", "some"]);
    expect(ids("least")).toEqual(["never", "some", "busy"]);
    expect(ids("opened")).toEqual(["some", "never"]);
  });
});
