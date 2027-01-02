/** Every mounted view hears about a change made by any other, so none goes stale. */
const changed = new Set<() => void>();
export const notifyChanged = () => changed.forEach((listener) => listener());
/** Returns the way to stop listening. */
export const onChanged = (listener: () => void) => { changed.add(listener); return () => { changed.delete(listener); }; };
