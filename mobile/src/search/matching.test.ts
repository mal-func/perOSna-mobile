import { describe, expect, it } from "vitest";

import { matching } from "./matching";

describe("picker search", () => {
  const options = Array.from({ length: 500 }, (_, index) => ({ id: String(index), title: `Item ${index}` }));
  it("keeps every match, however many", () => {
    expect(matching(options, "")).toHaveLength(500);
    expect(matching(options, "item")).toHaveLength(500);
  });
  it("puts names that start with the words first", () => {
    expect(matching([{ id: "a", title: "Old guitar" }, { id: "b", title: "Guitar" }], " guitar ").map((item) => item.id)).toEqual(["b", "a"]);
  });
});
