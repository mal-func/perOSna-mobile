import { describe, expect, it } from "vitest";

import type { MapInput } from "./layout";
import { scopedLayout, scopeOf } from "./scope";

const node = (id: string, parentId: string | null, level: 0 | 1 | 2): [string, MapInput] => [id, { id, parentId, level }];
const nodes = new Map([
  node("work", null, 0), node("writing", "work", 1), node("admin", "work", 1), node("draft", "writing", 2),
  node("music", null, 0), node("guitar", "music", 1),
]);

describe("map scope", () => {
  it("opens an area or activity, and an action's activity", () => {
    expect([scopeOf(nodes, "work"), scopeOf(nodes, "writing"), scopeOf(nodes, "draft"), scopeOf(nodes, null)])
      .toEqual(["work", "writing", "writing", null]);
  });

  it("shows what is inside, plus anything outside that is linked", () => {
    const { placed, outside } = scopedLayout(nodes, [{ source_id: "admin", target_id: "guitar" }, { source_id: "music", target_id: "work" }], "work");
    expect([...placed.keys()].sort()).toEqual(["admin", "draft", "guitar", "music", "work", "writing"]);
    expect([...outside].sort()).toEqual(["guitar", "music"]);
    expect(placed.get("work")).toMatchObject({ x: 0, y: 0 });
  });
});
