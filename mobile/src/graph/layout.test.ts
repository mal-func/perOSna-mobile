import { describe, expect, it } from "vitest";

import { radialLayout, type MapInput } from "./layout";

const node = (id: string, level: 0 | 1 | 2, parentId: string | null = null): MapInput => ({ id, level, parentId });

describe("network map layout", () => {
  it("shows every life area even with nothing linked", () => {
    const { placed } = radialLayout([node("a", 0), node("b", 0), node("c", 0)]);
    expect(placed.size).toBe(3);
    expect(new Set([...placed.values()].map((item) => `${Math.round(item.x)},${Math.round(item.y)}`)).size).toBe(3);
  });

  it("keeps children beyond their parent and spreads a crowded map", () => {
    const many = [node("a", 0), node("a1", 1, "a"), ...Array.from({ length: 80 }, (_, index) => node(`x${index}`, 2, "a1"))];
    const { placed, extent } = radialLayout(many);
    const distance = (id: string) => Math.hypot(placed.get(id)!.x, placed.get(id)!.y);
    expect(distance("a1")).toBeGreaterThan(distance("a"));
    expect(distance("x0")).toBeGreaterThan(distance("a1"));
    expect(Math.hypot(placed.get("x0")!.x - placed.get("x1")!.x, placed.get("x0")!.y - placed.get("x1")!.y)).toBeGreaterThan(55);
    expect(extent).toBeGreaterThan(450);
  });
});
