/** Each activity has a colour: the owner's choice, or a steady one from this set. Repeats are expected. */
export const ACTIVITY_COLOURS = ["#6C8EF5", "#3FBF9F", "#E5788F", "#B58CF0", "#5FB6E8", "#8DBF6A", "#E8845C", "#4DB6C6", "#C77DD1", "#8A9BB8"];

/** Colours a domain can take. */
export const AREA_ACCENTS = ["#7C9CFF", "#3FBF9F", "#E5788F", "#B58CF0", "#5FB6E8", "#8DBF6A"];

/** Swatches of the earlier, mostly golden, palette: a stored choice shows as its present counterpart. */
const RETIRED: Record<string, string> = {
  "#D47A48": "#E8845C", "#668C82": "#3FBF9F", "#D5A45E": "#7C9CFF", "#B9A1C9": "#B58CF0", "#86A88B": "#8DBF6A", "#8197A8": "#5FB6E8",
  "#D6A75C": "#6C8EF5", "#B8704F": "#E8845C", "#A3AD74": "#8DBF6A", "#A77E93": "#C77DD1", "#6F9C94": "#4DB6C6",
  "#C98A8A": "#E5788F", "#8FA66B": "#8DBF6A", "#9A8BC0": "#B58CF0", "#C2994A": "#3FBF9F",
};
export const presentColour = (stored: string | undefined): string | undefined => stored && (RETIRED[stored.toUpperCase()] ?? stored);

export function defaultColour(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return ACTIVITY_COLOURS[hash % ACTIVITY_COLOURS.length]!;
}

interface Coloured { id: string; type: string; parentId: string | null; accent?: string; }

/** The nearest colour: the item's own, then its activity's, then its domain's if it has one. */
export function colourOf(tree: ReadonlyMap<string, Coloured>, id: string | null | undefined): string | undefined {
  let node = id ? tree.get(id) : undefined;
  for (let depth = 0; node && depth < 8; depth += 1) {
    if (node.accent) return node.accent;
    if (node.type === "activity") return defaultColour(node.id);
    node = node.parentId ? tree.get(node.parentId) : undefined;
  }
  return undefined;
}
