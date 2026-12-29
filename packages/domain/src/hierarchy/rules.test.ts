import { describe, expect, it } from "vitest";
import { allowedParentTypes, canContain, isHierarchyEdgeType, requiresParent } from "./rules";

describe("hierarchy rules", () => {
  it("has exactly three levels, with content under actions", () => {
    expect(canContain("life_area", "activity")).toBe(true);
    expect(canContain("activity", "action")).toBe(true);
    expect(canContain("action", "note")).toBe(true);
    expect(canContain("action", "idea")).toBe(true);
  });

  it("rejects skipped, repeated and inverted levels", () => {
    expect(canContain("life_area", "action")).toBe(false);
    expect(canContain("activity", "activity")).toBe(false);
    expect(canContain("action", "action")).toBe(false);
    expect(canContain("activity", "note")).toBe(false);
    expect(allowedParentTypes("life_area")).toEqual([]);
  });

  it("separates hierarchy edges from cross-links", () => {
    expect(isHierarchyEdgeType("contains")).toBe(true);
    expect(isHierarchyEdgeType(" Part Of ")).toBe(true);
    expect(isHierarchyEdgeType("related to")).toBe(false);
  });

  it("requires a parent for everything except a life area", () => {
    expect(requiresParent("life_area")).toBe(false);
    for (const type of ["activity", "action", "note"]) expect(requiresParent(type)).toBe(true);
  });
});
