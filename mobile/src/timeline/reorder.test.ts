import { describe, expect, it } from "vitest";

import { moveTo, nearestSlot } from "./reorder";

describe("rearranging tiles", () => {
  it("drops on the nearest place and shifts the others along", () => {
    const slots = [0, 1, 2, 3].map((index) => ({ x: (index % 2) * 110, y: Math.floor(index / 2) * 110, width: 100, height: 100 }));
    expect(nearestSlot(slots, 60, 55)).toBe(0);
    expect(nearestSlot(slots, 150, 170)).toBe(3);
    expect(moveTo(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
  });
});
