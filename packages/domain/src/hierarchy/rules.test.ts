import { describe, expect, it } from "vitest";
import { allowedParentTypes, canContain, isHierarchyEdgeType, requiresParent } from "./rules";

describe("hierarchy rules", () => {
  it("supports area -> subject -> activity -> task and activity directly under an area", () => {
    expect(canContain("life_area", "subject")).toBe(true);
    expect(canContain("subject", "subject")).toBe(true);
    expect(canContain("subject", "activity")).toBe(true);
    expect(canContain("life_area", "activity")).toBe(true);
    expect(canContain("activity", "task")).toBe(true);
  });

  it("rejects inverted and skipped levels", () => {
    expect(canContain("task", "activity")).toBe(false);
    expect(canContain("subject", "task")).toBe(false);
    expect(canContain("life_area", "task")).toBe(false);
    expect(allowedParentTypes("life_area")).toEqual([]);
  });

  it("separates hierarchy edges from cross-links", () => {
    expect(isHierarchyEdgeType("contains")).toBe(true);
    expect(isHierarchyEdgeType(" Part Of ")).toBe(true);
    expect(isHierarchyEdgeType("related to")).toBe(false);
  });

  it("requires a parent only for activities", () => {
    expect(requiresParent("activity")).toBe(true);
    expect(requiresParent("task")).toBe(false);
  });
});
