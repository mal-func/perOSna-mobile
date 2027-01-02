/**
 * Places the hierarchy as clusters: each domain is a blob sized by what it holds,
 * its activities sit inside it and their actions crowd around them. Large
 * domains take more room than small ones; nothing is forced to be symmetric.
 */
export interface MapInput { id: string; parentId: string | null; level: 0 | 1 | 2; }
/** `r` is the room the item takes together with everything inside it. */
export interface Placed extends MapInput { x: number; y: number; r: number; }

const TURN = Math.PI * (3 - Math.sqrt(5));
/** Distance between neighbouring action dots. */
const SPACING = 24;

/**
 * Puts circles close together without overlap, largest first, along a spiral.
 * A grid of cells keeps the overlap test local, so thousands stay quick.
 * `keep` is a circle at the centre that is already taken.
 */
export function pack(radii: readonly number[], keep = 0): Array<{ x: number; y: number }> {
  const result: Array<{ x: number; y: number }> = radii.map(() => ({ x: 0, y: 0 }));
  if (!radii.length) return result;
  const order = radii.map((_, index) => index).sort((a, b) => radii[b]! - radii[a]! || a - b);
  const largest = Math.max(keep, radii[order[0]!]!);
  const cell = Math.max(1, (2 * radii.reduce((sum, r) => sum + r, 0)) / radii.length);
  const cells = new Map<string, Array<{ x: number; y: number; r: number }>>();
  const add = (circle: { x: number; y: number; r: number }) => {
    const key = `${Math.floor(circle.x / cell)},${Math.floor(circle.y / cell)}`;
    const list = cells.get(key);
    if (list) list.push(circle); else cells.set(key, [circle]);
  };
  const free = (x: number, y: number, r: number) => {
    const reach = Math.ceil((r + largest) / cell);
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let i = cx - reach; i <= cx + reach; i += 1) {
      for (let j = cy - reach; j <= cy + reach; j += 1) {
        for (const other of cells.get(`${i},${j}`) ?? []) {
          if ((other.x - x) ** 2 + (other.y - y) ** 2 < (other.r + r) ** 2) return false;
        }
      }
    }
    return true;
  };
  if (keep) add({ x: 0, y: 0, r: keep });
  let distance = 0;
  let angle = 0;
  for (const index of order) {
    const r = radii[index]!;
    // Start a little inside the last success, where gaps may remain.
    distance = Math.max(0, distance - 2 * r);
    for (;;) {
      const x = distance * Math.cos(angle);
      const y = distance * Math.sin(angle);
      if (free(x, y, r)) { result[index] = { x, y }; add({ x, y, r }); break; }
      const step = (r * 0.7) / Math.max(distance, r);
      angle += step;
      distance += (r * 0.7 * step) / (2 * Math.PI);
    }
  }
  return result;
}

export function clusterLayout(nodes: readonly MapInput[]): { placed: Map<string, Placed>; extent: number } {
  const known = new Set(nodes.map((node) => node.id));
  const children = new Map<string | null, MapInput[]>();
  for (const node of nodes) {
    const key = node.level > 0 && node.parentId && known.has(node.parentId) ? node.parentId : null;
    const list = children.get(key);
    if (list) list.push(node); else children.set(key, [node]);
  }
  const room = new Map<string, number>();
  const offsets = new Map<string, { x: number; y: number }>();
  const measure = (node: MapInput): number => {
    const inside = children.get(node.id) ?? [];
    let r: number;
    if (node.level === 2) r = SPACING / 2;
    else if (inside.every((child) => child.level === 2)) {
      // A sunflower head of dots around the parent.
      inside.forEach((child, index) => {
        const distance = SPACING * Math.sqrt(index + 2);
        offsets.set(child.id, { x: distance * Math.cos(index * TURN), y: distance * Math.sin(index * TURN) });
        room.set(child.id, SPACING / 2);
      });
      r = inside.length ? SPACING * Math.sqrt(inside.length + 1) + SPACING : node.level === 0 ? 55 : 34;
    } else {
      const radii = inside.map(measure);
      const spots = pack(radii, 40);
      inside.forEach((child, index) => offsets.set(child.id, spots[index]!));
      r = inside.reduce((far, child, index) => Math.max(far, Math.hypot(spots[index]!.x, spots[index]!.y) + radii[index]!), 40) + 12;
    }
    room.set(node.id, r);
    return r;
  };
  const roots = children.get(null) ?? [];
  const spots = pack(roots.map(measure));
  const placed = new Map<string, Placed>();
  const place = (node: MapInput, x: number, y: number) => {
    placed.set(node.id, { ...node, x, y, r: room.get(node.id)! });
    for (const child of children.get(node.id) ?? []) place(child, x + offsets.get(child.id)!.x, y + offsets.get(child.id)!.y);
  };
  roots.forEach((node, index) => place(node, spots[index]!.x, spots[index]!.y));
  let extent = 150;
  for (const node of placed.values()) extent = Math.max(extent, Math.hypot(node.x, node.y) + node.r);
  return { placed, extent };
}

export interface Window { left: number; right: number; top: number; bottom: number; }

/**
 * What is worth drawing at this zoom: anything off screen is left out, and a
 * cluster too small to read is drawn as one blob instead of all that is in it.
 * `scale` turns map units into points on screen.
 */
export function visible(placed: ReadonlyMap<string, Placed>, window: Window, scale: number, limit = 700): {
  nodes: Placed[]; folded: Set<string>;
} {
  const children = new Map<string, Placed[]>();
  const roots: Placed[] = [];
  for (const node of placed.values()) {
    if (node.parentId && node.level > 0 && placed.has(node.parentId)) {
      const list = children.get(node.parentId);
      if (list) list.push(node); else children.set(node.parentId, [node]);
    } else roots.push(node);
  }
  const inside = (node: Placed) => node.x + node.r >= window.left && node.x - node.r <= window.right
    && node.y + node.r >= window.top && node.y - node.r <= window.bottom;
  const nodes: Placed[] = [];
  const folded = new Set<string>();
  // Widest first, so when the limit is reached the overview is what remains.
  const queue = roots.filter(inside).sort((a, b) => b.r - a.r);
  for (let index = 0; index < queue.length && nodes.length < limit; index += 1) {
    const node = queue[index]!;
    nodes.push(node);
    const within = children.get(node.id);
    if (!within) continue;
    const shown = within.filter(inside);
    if (node.r * scale < 28 || queue.length + shown.length > limit) folded.add(node.id);
    else queue.push(...shown);
  }
  return { nodes, folded };
}
