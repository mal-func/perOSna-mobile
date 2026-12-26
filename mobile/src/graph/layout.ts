/** Places the whole hierarchy as a radial map: areas inside, then activities, then actions. */
export interface MapInput { id: string; parentId: string | null; level: 0 | 1 | 2; }
export interface Placed extends MapInput { x: number; y: number; angle: number; }

const RADII = [150, 300, 450] as const;
/** The least room along a ring for one dot and its name. */
const ROOM = 64;

export function radialLayout(nodes: readonly MapInput[]): { placed: Map<string, Placed>; extent: number } {
  const children = new Map<string | null, MapInput[]>();
  for (const node of nodes) {
    const key = node.level === 0 ? null : node.parentId;
    children.set(key, [...(children.get(key) ?? []), node]);
  }
  const weight = (node: MapInput): number => Math.max(1, (children.get(node.id) ?? []).reduce((sum, child) => sum + weight(child), 0));
  const roots = children.get(null) ?? [];
  const total = roots.reduce((sum, node) => sum + weight(node), 0);
  const deepest = Math.max(0, ...nodes.map((node) => node.level)) as 0 | 1 | 2;
  const scale = Math.max(1, (total * ROOM) / (2 * Math.PI * RADII[deepest]));
  const placed = new Map<string, Placed>();
  const place = (list: readonly MapInput[], from: number, to: number) => {
    const sum = list.reduce((all, node) => all + weight(node), 0);
    let cursor = from;
    for (const node of list) {
      const span = ((to - from) * weight(node)) / sum;
      const angle = cursor + span / 2;
      const radius = RADII[node.level] * scale;
      placed.set(node.id, { ...node, angle, x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
      place(children.get(node.id) ?? [], cursor, cursor + span);
      cursor += span;
    }
  };
  place(roots, -Math.PI / 2, (3 * Math.PI) / 2);
  return { placed, extent: Math.max(RADII[0], ...[...placed.values()].map((node) => Math.hypot(node.x, node.y))) };
}
