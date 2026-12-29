/** Editing a session by its start and end. Pure, so it can be tested without a screen. */
import type { HistoricalSegmentInput, TrackingSession } from "@perosna/domain";

export interface Range { start: number; end: number; }
export interface Overlap extends Range { title: string; }

const iso = (at: number) => new Date(at).toISOString();

/**
 * Moves a session to a new start and end. Its pauses and Focus/Background
 * changes are kept where they still fall inside; `mode`, when given, replaces
 * them. The first and last stretches reach out to the new ends.
 */
export function retime(
  session: TrackingSession, start: number, end: number, now: number, mode?: HistoricalSegmentInput["mode"],
): HistoricalSegmentInput[] {
  const current = session.segments
    .map((segment) => ({ mode: segment.mode, start: Date.parse(segment.startedAt), end: segment.endedAt ? Date.parse(segment.endedAt) : now }))
    .sort((a, b) => a.start - b.start);
  const first = current[0]?.start;
  const last = current.at(-1)?.end;
  const inside = current.flatMap((segment) => {
    const from = segment.start === first ? start : Math.max(start, segment.start);
    const to = segment.end === last ? end : Math.min(end, segment.end);
    return to > from && from < end && to > start ? [{ mode: segment.mode, start: Math.max(start, from), end: Math.min(end, to) }] : [];
  });
  const pieces = inside.length ? inside : [{ mode: current.at(-1)?.mode ?? "focus" as const, start, end }];
  return pieces.map((piece) => ({ mode: mode ?? piece.mode, startedAt: iso(piece.start), endedAt: iso(piece.end) }));
}

/** Why these times cannot be saved, or null when they can. */
export function timeProblem(start: number, end: number, now: number, show: (at: number) => string): string | null {
  if (end <= start) return `The end (${show(end)}) must be after the start (${show(start)}). If it ran past midnight, set the end to the next day.`;
  if (start > now || end > now) return `${show(end > now ? end : start)} has not happened yet. Choose a time up to now.`;
  return null;
}

/**
 * Other sessions' Focus time covering the same minutes. Background time is meant
 * to run alongside, so it is never reported.
 */
export function focusOverlaps(
  sessions: readonly TrackingSession[], exceptId: string | null, segments: readonly HistoricalSegmentInput[], now: number,
): Overlap[] {
  const mine = segments.filter((segment) => segment.mode === "focus")
    .map((segment) => ({ start: Date.parse(segment.startedAt), end: Date.parse(segment.endedAt) }));
  const found: Overlap[] = [];
  for (const session of sessions) {
    if (session.id === exceptId) continue;
    for (const other of session.segments) {
      if (other.mode !== "focus") continue;
      const from = Date.parse(other.startedAt);
      const to = other.endedAt ? Date.parse(other.endedAt) : now;
      for (const range of mine) {
        const start = Math.max(from, range.start);
        const end = Math.min(to, range.end);
        // Under a minute is the seconds lost to choosing times by the minute.
        if (end - start >= 60_000) found.push({ title: session.title, start, end });
      }
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Milliseconds covered by `after` but not `before`, and the reverse. */
export function changed(before: readonly HistoricalSegmentInput[], after: readonly HistoricalSegmentInput[]): { added: number; freed: number } {
  const covered = (list: readonly HistoricalSegmentInput[]) => list.map((item) => ({ start: Date.parse(item.startedAt), end: Date.parse(item.endedAt) }));
  const total = (list: Range[]) => list.reduce((sum, item) => sum + item.end - item.start, 0);
  const [a, b] = [covered(before), covered(after)];
  const shared = a.reduce((sum, x) => sum + b.reduce((inner, y) => inner + Math.max(0, Math.min(x.end, y.end) - Math.max(x.start, y.start)), 0), 0);
  return { added: total(b) - shared, freed: total(a) - shared };
}
