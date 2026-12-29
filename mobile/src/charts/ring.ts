/** Geometry of a ring chart. Pure, so it can be tested without a screen. */
export interface Arc { id: string; start: number; end: number; }

/** Angles in turns (0 to 1) for every slice with something in it. Small slices stay tappable. */
export function arcs(slices: ReadonlyArray<{ id: string; value: number }>, smallest = 0.025): Arc[] {
  const shown = slices.filter((slice) => slice.value > 0);
  const total = shown.reduce((sum, slice) => sum + slice.value, 0);
  if (!total) return [];
  const floor = Math.min(smallest, 1 / shown.length);
  const small = shown.filter((slice) => slice.value / total < floor);
  const rest = shown.reduce((sum, slice) => sum + (small.includes(slice) ? 0 : slice.value), 0);
  const left = 1 - small.length * floor;
  let cursor = 0;
  return shown.map((slice) => {
    const share = small.includes(slice) ? floor : (slice.value / rest) * left;
    const arc = { id: slice.id, start: cursor, end: cursor + share };
    cursor = arc.end;
    return arc;
  });
}

/** An SVG stroke path from one turn to another, clockwise from the top. */
export function arcPath(centre: number, radius: number, start: number, end: number): string {
  const span = Math.min(end - start, 0.9999);
  const point = (turn: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${(centre + radius * Math.cos(angle)).toFixed(2)} ${(centre + radius * Math.sin(angle)).toFixed(2)}`;
  };
  return `M ${point(start)} A ${radius} ${radius} 0 ${span > 0.5 ? 1 : 0} 1 ${point(start + span)}`;
}
