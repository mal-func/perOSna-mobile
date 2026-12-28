/** Which part of the hierarchy the map shows once something is chosen, and where each dot goes. */
import type { MapInput, Placed } from "./layout";

export interface ScopeLink { source_id: string; target_id: string; }

/** A life area or activity opens itself; an action opens the activity it sits in. */
export function scopeOf(nodes: ReadonlyMap<string, MapInput>, selected: string | null): string | null {
  const node = selected ? nodes.get(selected) : undefined;
  if (!node) return null;
  return node.level < 2 ? node.id : node.parentId && nodes.has(node.parentId) ? node.parentId : null;
}

/**
 * The scope in the middle, what it contains around it, and anything outside that
 * is linked to either on a ring further out, so no connection goes missing.
 */
export function scopedLayout(nodes: ReadonlyMap<string, MapInput>, links: readonly ScopeLink[], scopeId: string): {
  placed: Map<string, Placed>; extent: number; outside: Set<string>;
} {
  const children = [...nodes.values()].filter((node) => node.parentId === scopeId);
  const inside = new Set([scopeId, ...children.map((node) => node.id)]);
  const outside = new Set<string>();
  for (const link of links) {
    for (const [from, to] of [[link.source_id, link.target_id], [link.target_id, link.source_id]] as const) {
      if (inside.has(from) && !inside.has(to) && nodes.has(to)) outside.add(to);
    }
  }
  const placed = new Map<string, Placed>();
  let extent = 0;
  const ring = (list: readonly MapInput[], radius: number, turn: number) => {
    list.forEach((node, index) => {
      const angle = -Math.PI / 2 + turn + (2 * Math.PI * index) / list.length;
      placed.set(node.id, { ...node, angle, x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
    });
    if (list.length) extent = Math.max(extent, radius);
  };
  const inner = Math.max(150, (children.length * 70) / (2 * Math.PI));
  placed.set(scopeId, { ...nodes.get(scopeId)!, angle: 0, x: 0, y: 0 });
  ring(children, inner, 0);
  ring([...outside].map((id) => nodes.get(id)!), Math.max(inner + 130, (outside.size * 70) / (2 * Math.PI)), Math.PI / 7);
  return { placed, extent: Math.max(150, extent), outside };
}
