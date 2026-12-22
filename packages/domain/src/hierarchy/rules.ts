/**
 * Canonical primary-hierarchy rules. The SQLite triggers in the mobile schema
 * (migration 5) mirror these; a test checks that the two agree.
 *
 * A primary hierarchy edge is "contains" (parent -> child) or "part of"
 * (child -> parent). Every other relationship type is a cross-link.
 */
export const HIERARCHY_EDGE_TYPES = ["contains", "part of"] as const;

export const NODE_TYPES = [
  "life_area", "subject", "pursuit", "project", "activity", "task", "action", "topic", "chapter",
  "resource", "note", "idea", "person", "place", "event", "artifact", "moment", "thing",
] as const;

const GROUPINGS = ["life_area", "subject", "pursuit", "project"];
const CONTAINERS = [...GROUPINGS, "activity", "task", "action", "topic", "chapter"];

export function isHierarchyEdgeType(relationshipType: string): boolean {
  return (HIERARCHY_EDGE_TYPES as readonly string[]).includes(relationshipType.trim().toLowerCase());
}

export function allowedParentTypes(childType: string): readonly string[] {
  switch (childType) {
    case "life_area": return [];
    case "subject":
    case "pursuit":
    case "project":
    case "activity": return GROUPINGS;
    case "task":
    case "action": return ["activity"];
    case "topic": return [...GROUPINGS, "activity", "topic"];
    case "chapter": return ["subject", "pursuit", "project", "topic", "chapter"];
    // Knowledge objects and custom types can live under any container.
    default: return CONTAINERS;
  }
}

export function canContain(parentType: string, childType: string): boolean {
  return allowedParentTypes(childType).includes(parentType);
}

export function requiresParent(childType: string): boolean {
  return childType === "activity";
}
