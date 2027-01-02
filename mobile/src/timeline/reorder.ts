/** Where a dragged tile lands: the slot whose middle is closest to where it was let go. */
export function nearestSlot(slots: ReadonlyArray<{ x: number; y: number; width: number; height: number } | undefined>, x: number, y: number): number {
  let best = 0;
  let closest = Infinity;
  slots.forEach((slot, index) => {
    if (!slot) return;
    const distance = Math.hypot(slot.x + slot.width / 2 - x, slot.y + slot.height / 2 - y);
    if (distance < closest) { closest = distance; best = index; }
  });
  return best;
}

export function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const result = [...list];
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item!);
  return result;
}
