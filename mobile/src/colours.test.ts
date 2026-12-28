import { describe, expect, it } from "vitest";

import { ACTIVITY_COLOURS, colourOf, defaultColour } from "./colours";

describe("activity colours", () => {
  const tree = new Map([
    { id: "area", type: "life_area", parentId: null, accent: "#111111" },
    { id: "writing", type: "activity", parentId: "area" },
    { id: "draft", type: "action", parentId: "writing" },
    { id: "own", type: "action", parentId: "writing", accent: "#222222" },
  ].map((node) => [node.id, node]));
  it("is steady, comes from a fixed set, and passes to actions", () => {
    expect(ACTIVITY_COLOURS).toContain(defaultColour("writing"));
    expect(colourOf(tree, "draft")).toBe(defaultColour("writing"));
    expect(colourOf(tree, "writing")).toBe(colourOf(tree, "writing"));
    expect(colourOf(tree, "own")).toBe("#222222");
    expect(colourOf(tree, "area")).toBe("#111111");
  });
});
