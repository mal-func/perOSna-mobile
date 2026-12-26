import { describe, expect, it } from "vitest";

import { arcPath, arcs } from "./ring";

describe("ring chart", () => {
  it("fills exactly one turn, keeping a tiny slice wide enough to tap", () => {
    const result = arcs([{ id: "a", value: 999 }, { id: "b", value: 1 }, { id: "none", value: 0 }]);
    expect(result.map((arc) => arc.id)).toEqual(["a", "b"]);
    expect(result[1]!.end - result[1]!.start).toBeCloseTo(0.025);
    expect(result[1]!.end).toBeCloseTo(1);
  });

  it("draws nothing without data, and a single slice as an almost closed ring", () => {
    expect(arcs([{ id: "a", value: 0 }])).toEqual([]);
    expect(arcPath(100, 80, 0, 1)).toContain("A 80 80 0 1 1");
  });
});
