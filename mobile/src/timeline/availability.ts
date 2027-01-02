/**
 * How much of a period is taken. Instants in, seconds out, so a day with a clock
 * change is its true 23 or 25 hours. Overlaps take a minute of the day once;
 * planned and tracked time are never added together.
 */
export interface Span { start: number; end: number; }
export interface Planned extends Span { title: string; }

const clip = (spans: readonly Span[], from: number, to: number): Span[] =>
  spans.map((span) => ({ start: Math.max(span.start, from), end: Math.min(span.end, to) })).filter((span) => span.end > span.start);

/** Wall-clock seconds covered by the spans inside [from, to). */
export function covered(spans: readonly Span[], from: number, to: number): number {
  let total = 0;
  let edge = from;
  for (const span of clip(spans, from, to).sort((a, b) => a.start - b.start)) {
    if (span.end <= edge) continue;
    total += span.end - Math.max(span.start, edge);
    edge = span.end;
  }
  return Math.round(total / 1000);
}

export interface Conflict { first: string; second: string; start: number; seconds: number; }

export function conflicts(items: readonly Planned[], from: number, to: number): Conflict[] {
  const inside = items.map((item) => ({ ...item, start: Math.max(item.start, from), end: Math.min(item.end, to) }))
    .filter((item) => item.end > item.start).sort((a, b) => a.start - b.start);
  const found: Conflict[] = [];
  inside.forEach((item, index) => {
    for (const other of inside.slice(index + 1)) {
      if (other.start >= item.end) break;
      found.push({ first: item.title, second: other.title, start: other.start, seconds: Math.round((Math.min(item.end, other.end) - other.start) / 1000) });
    }
  });
  return found;
}

export interface Availability {
  total: number;
  planned: { occupied: number; remaining: number; effort: number; conflicts: Conflict[] };
  actual: {
    tracked: number;
    /** Time already gone with nothing recorded. Not known to have been free. */
    unrecorded: number;
    ahead: number; plannedAhead: number; unplannedAhead: number;
  };
}

export function availability(from: number, to: number, now: number, planned: readonly Planned[], tracked: readonly Span[]): Availability {
  const total = Math.round((to - from) / 1000);
  const split = Math.min(Math.max(now, from), to);
  const elapsed = Math.round((split - from) / 1000);
  const occupied = covered(planned, from, to);
  const done = covered(tracked, from, split);
  const plannedAhead = covered(planned, split, to);
  return {
    total,
    planned: {
      occupied, remaining: total - occupied,
      effort: Math.round(clip(planned, from, to).reduce((sum, span) => sum + span.end - span.start, 0) / 1000),
      conflicts: conflicts(planned, from, to),
    },
    actual: { tracked: done, unrecorded: elapsed - done, ahead: total - elapsed, plannedAhead, unplannedAhead: total - elapsed - plannedAhead },
  };
}

export type PeriodKind = "today" | "week" | "month" | "custom";

/** Local midnight to local midnight; weeks start on Monday and custom days are both included. */
export function periodBounds(kind: PeriodKind, now: Date, custom?: { first: Date; last: Date }): { from: Date; to: Date } {
  const day = (date: Date, shift = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift);
  if (kind === "today") return { from: day(now), to: day(now, 1) };
  if (kind === "week") {
    const monday = day(now, -((now.getDay() + 6) % 7));
    return { from: monday, to: day(monday, 7) };
  }
  if (kind === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
  const { first, last } = custom ?? { first: now, last: now };
  return { from: day(first), to: day(last < first ? first : last, 1) };
}

/** The stretches of [from, to) that no span covers. */
export function gaps(spans: readonly Span[], from: number, to: number): Span[] {
  const result: Span[] = [];
  let edge = from;
  for (const span of clip(spans, from, to).sort((a, b) => a.start - b.start)) {
    if (span.start > edge) result.push({ start: edge, end: span.start });
    edge = Math.max(edge, span.end);
  }
  if (to > edge) result.push({ start: edge, end: to });
  return result;
}
