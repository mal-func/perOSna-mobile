/** Each activity has a colour: the owner's choice, or a steady one from this set. Repeats are expected. */
export const ACTIVITY_COLOURS = ["#D6A75C", "#B8704F", "#A3AD74", "#8197A8", "#A77E93", "#6F9C94", "#C98A8A", "#8FA66B", "#9A8BC0", "#C2994A"];

export function defaultColour(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return ACTIVITY_COLOURS[hash % ACTIVITY_COLOURS.length]!;
}

interface Coloured { id: string; type: string; parentId: string | null; accent?: string; }

/** The nearest colour: the item's own, then its activity's, then its life area's if it has one. */
export function colourOf(tree: ReadonlyMap<string, Coloured>, id: string | null | undefined): string | undefined {
  let node = id ? tree.get(id) : undefined;
  for (let depth = 0; node && depth < 8; depth += 1) {
    if (node.accent) return node.accent;
    if (node.type === "activity") return defaultColour(node.id);
    node = node.parentId ? tree.get(node.parentId) : undefined;
  }
  return undefined;
}
