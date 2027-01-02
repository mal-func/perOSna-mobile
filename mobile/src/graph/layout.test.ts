import { describe, expect, it } from "vitest";

import { clusterLayout, pack, visible, type MapInput } from "./layout";

const node = (id: string, level: 0 | 1 | 2, parentId: string | null = null): MapInput => ({ id, level, parentId });
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

function big(domains: number, activities: number, actions: number): MapInput[] {
  const nodes: MapInput[] = [];
  for (let d = 0; d < domains; d += 1) nodes.push(node(`d${d}`, 0));
  for (let a = 0; a < activities; a += 1) nodes.push(node(`a${a}`, 1, `d${a % 7 === 0 ? 0 : a % domains}`));
  for (let t = 0; t < actions; t += 1) nodes.push(node(`t${t}`, 2, `a${t % 11 === 0 ? 0 : t % activities}`));
  return nodes;
}

describe("network map layout", () => {
  it("packs circles of very different sizes without overlap", () => {
    const radii = [200, 20, 20, 60, 5, 90, 33, 33, 33];
    const spots = pack(radii);
    for (let i = 0; i < radii.length; i += 1) {
      for (let j = i + 1; j < radii.length; j += 1) expect(apart(spots[i]!, spots[j]!)).toBeGreaterThanOrEqual(radii[i]! + radii[j]!);
    }
  });

  it("keeps each domain's items together, larger domains taking more room", () => {
    const { placed } = clusterLayout([node("a", 0), node("b", 0), node("a1", 1, "a"), node("b1", 1, "b"),
      ...Array.from({ length: 80 }, (_, index) => node(`x${index}`, 2, "a1"))]);
    expect(placed.get("a")!.r).toBeGreaterThan(2 * placed.get("b")!.r);
    for (const item of ["a1", "x0", "x79"]) expect(apart(placed.get(item)!, placed.get("a")!)).toBeLessThan(placed.get("a")!.r);
    expect(apart(placed.get("a")!, placed.get("b")!)).toBeGreaterThanOrEqual(placed.get("a")!.r + placed.get("b")!.r);
    expect(apart(placed.get("x0")!, placed.get("x1")!)).toBeGreaterThan(20);
  });

  it("stays quick and draws a bounded amount with thousands of items", () => {
    const nodes = big(200, 3000, 10_000);
    const started = performance.now();
    const { placed, extent } = clusterLayout(nodes);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(placed.size).toBe(nodes.length);
    const all = { left: -extent, right: extent, top: -extent, bottom: extent };
    const overview = visible(placed, all, 350 / (2 * extent));
    expect(overview.nodes.length).toBeLessThanOrEqual(700);
    expect(overview.nodes.filter((item) => item.level === 0)).toHaveLength(200);
    // Close in, only what is on screen, down to single actions.
    const one = placed.get("t1")!;
    const near = visible(placed, { left: one.x - 150, right: one.x + 150, top: one.y - 200, bottom: one.y + 200 }, 1);
    expect(near.nodes.length).toBeLessThanOrEqual(700);
    expect(near.nodes.map((item) => item.id)).toContain("t1");
  });
});
