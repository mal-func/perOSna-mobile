/**
 * Canonical primary-hierarchy rules. The SQLite triggers in the mobile schema
 * (migration 5) mirror these; a test checks that the two agree.
 *
 * A primary hierarchy edge is "contains" (parent -> child) or "part of"
 * (child -> parent). Every other relationship type is a cross-link.
 */
export const HIERARCHY_EDGE_TYPES = ["contains", "part of"] as const;

/** The three levels, plus the content (notes, ideas) that is filed under an action. */
export const LEVEL_TYPES = ["life_area", "activity", "action"] as const;
export const NODE_TYPES = [...LEVEL_TYPES, "note", "idea"] as const;

export function isHierarchyEdgeType(relationshipType: string): boolean {
  return (HIERARCHY_EDGE_TYPES as readonly string[]).includes(relationshipType.trim().toLowerCase());
}

export function allowedParentTypes(childType: string): readonly string[] {
  switch (childType) {
    case "life_area": return [];
    case "activity": return ["life_area"];
    // "task" is the older name for an action.
    case "task":
    case "action": return ["activity"];
    default: return ["action", "task"];
  }
}

export function canContain(parentType: string, childType: string): boolean {
  return allowedParentTypes(childType).includes(parentType);
}

/** Everything except a life area lives inside something. */
export function requiresParent(childType: string): boolean {
  return childType !== "life_area";
}
