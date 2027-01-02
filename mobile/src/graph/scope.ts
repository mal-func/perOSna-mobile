/** Which part of the hierarchy the map shows once something is chosen, and where each dot goes. */
import { clusterLayout, type MapInput, type Placed } from "./layout";

export interface ScopeLink { source_id: string; target_id: string; }

/** A domain or activity opens itself; an action opens the activity it sits in. */
export function scopeOf(nodes: ReadonlyMap<string, MapInput>, selected: string | null): string | null {
  const node = selected ? nodes.get(selected) : undefined;
  if (!node) return null;
  return node.level < 2 ? node.id : node.parentId && nodes.has(node.parentId) ? node.parentId : null;
}

/**
 * The scope and everything inside it, and anything outside that is linked to
 * any of it on a ring further out, so no connection goes missing.
 */
export function scopedLayout(nodes: ReadonlyMap<string, MapInput>, links: readonly ScopeLink[], scopeId: string): {
  placed: Map<string, Placed>; extent: number; outside: Set<string>;
} {
  const children = new Map<string, MapInput[]>();
  for (const node of nodes.values()) {
    if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node]);
  }
  const held: MapInput[] = [nodes.get(scopeId)!];
  for (let index = 0; index < held.length; index += 1) held.push(...(children.get(held[index]!.id) ?? []));
  const inside = new Set(held.map((node) => node.id));
  const outside = new Set<string>();
  for (const link of links) {
    for (const [from, to] of [[link.source_id, link.target_id], [link.target_id, link.source_id]] as const) {
      if (inside.has(from) && !inside.has(to) && nodes.has(to)) outside.add(to);
    }
  }
  const { placed, extent } = clusterLayout(held);
  // The scope itself sits in the middle.
  const middle = placed.get(scopeId)!;
  const { x: dx, y: dy } = middle;
  for (const node of placed.values()) { node.x -= dx; node.y -= dy; }
  const radius = Math.max(middle.r + 110, (outside.size * 70) / (2 * Math.PI));
  [...outside].forEach((id, index) => {
    const angle = -Math.PI / 2 + Math.PI / 7 + (2 * Math.PI * index) / outside.size;
    placed.set(id, { ...nodes.get(id)!, x: radius * Math.cos(angle), y: radius * Math.sin(angle), r: 20 });
  });
  return { placed, extent: outside.size ? radius : Math.max(150, middle.r, extent - Math.hypot(dx, dy)), outside };
}
