/** Geometry of the single time axis. Pure, so it can be tested without a screen. */
import { calculateTrackingMetrics, type TrackingSession } from "@perosna/domain";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const ZOOMS = {
  hours: { label: "Hours", hour: 160, past: 36 * HOUR, future: 36 * HOUR },
  day: { label: "Day", hour: 44, past: 7 * DAY, future: 7 * DAY },
  week: { label: "Week", hour: 7, past: 45 * DAY, future: 45 * DAY },
  month: { label: "Month", hour: 1.5, past: 180 * DAY, future: 180 * DAY },
  year: { label: "Year", hour: 0.2, past: 730 * DAY, future: 365 * DAY },
} as const;
export type Zoom = keyof typeof ZOOMS;

export interface Span { key: string; start: number; end: number; }
export interface Piece extends Span { sessionId: string; mode: "focus" | "background"; }

/**
 * One primary lane: at any instant at most one Focus session (the one whose
 * stretch began last). Background and other concurrent Focus sessions are
 * secondary. Unaccounted time is what no session at all covers.
 */
export function layoutAxis(
  sessions: readonly TrackingSession[], from: number, to: number, now: number, trackingStartedAt: string | null,
  scope: ((session: TrackingSession) => boolean) | null = null,
): { primary: Piece[]; secondary: Piece[]; gaps: Span[]; alone: Piece[] } {
  const shown = scope ? sessions.filter(scope) : sessions;
  const all: Piece[] = [];
  for (const session of shown) {
    for (const segment of session.segments) {
      const start = Math.max(from, Date.parse(segment.startedAt));
      const end = Math.min(to, segment.endedAt ? Date.parse(segment.endedAt) : now);
      if (end > start) all.push({ key: segment.id, sessionId: session.id, mode: segment.mode, start, end });
    }
  }
  all.sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
  const primary: Piece[] = [];
  const secondary = all.filter((piece) => piece.mode === "background");
  const focus = all.filter((piece) => piece.mode === "focus");
  const cuts = [...new Set(focus.flatMap((piece) => [piece.start, piece.end]))].sort((a, b) => a - b);
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const [start, end] = [cuts[index]!, cuts[index + 1]!];
    const active = focus.filter((piece) => piece.start <= start && piece.end >= end);
    const top = active.at(-1);
    for (const piece of active) {
      const list = piece === top ? primary : secondary;
      const previous = list.find((item) => item.sessionId === piece.sessionId && item.mode === "focus" && item.end === start);
      if (previous) previous.end = end;
      else list.push({ ...piece, key: `${piece.key}:${start}`, start, end });
    }
  }
  const last = Math.min(to, now);
  const gaps = !trackingStartedAt || last <= from ? [] : calculateTrackingMetrics(
    sessions.flatMap((session) => session.segments),
    { from: new Date(from).toISOString(), to: new Date(last).toISOString(), trackingStartedAt },
  ).unassignedIntervals.map((gap) => ({ key: `gap:${gap.start}`, start: Date.parse(gap.start), end: Date.parse(gap.end) }));
  // Background time with no Focus over it has the main lane to itself, drawn quietly.
  const alone: Piece[] = [];
  for (const piece of all.filter((item) => item.mode === "background")) {
    let cursor = piece.start;
    const add = (end: number) => { if (end > cursor) alone.push({ ...piece, key: `${piece.key}:alone:${cursor}`, start: cursor, end }); };
    for (const top of primary) {
      if (top.end <= cursor || top.start >= piece.end) continue;
      add(top.start);
      cursor = Math.max(cursor, top.end);
    }
    add(piece.end);
  }
  return { primary, secondary, gaps, alone };
}

/** Places overlapping spans on separate rows. */
export function stack<T extends Span>(spans: readonly T[]): Array<T & { row: number }> {
  const ends: number[] = [];
  return [...spans].sort((a, b) => a.start - b.start).map((span) => {
    let row = ends.findIndex((end) => end <= span.start);
    if (row < 0) row = ends.length;
    ends[row] = span.end;
    return { ...span, row };
  });
}

/** One press of an arrow: one hour, day, week, month or year, by the calendar. */
export function stepAnchor(zoom: Zoom, anchor: number, direction: 1 | -1): number {
  if (zoom === "hours") return anchor + direction * HOUR;
  const date = new Date(anchor);
  if (zoom === "day" || zoom === "week") date.setDate(date.getDate() + direction * (zoom === "week" ? 7 : 1));
  else {
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + direction * (zoom === "month" ? 1 : 12));
    // 31 January plus a month is the end of February, not early March.
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  }
  return date.getTime();
}

/**
 * The drawn window around `anchor`. The future stops a little after the last
 * scheduled item, so unscheduled actions follow straight on from the schedule.
 */
export function windowFor(zoom: Zoom, anchor: number, now: number, plannedEnds: readonly number[]): { from: number; to: number } {
  const { past, future, hour } = ZOOMS[zoom];
  const pad = (200 / hour) * HOUR;
  const limit = anchor + future;
  const last = Math.max(anchor, now, ...plannedEnds.filter((end) => end <= limit));
  return { from: anchor - past, to: plannedEnds.some((end) => end > limit) ? limit : Math.min(limit, last + pad) };
}

/** Axis labels at local calendar boundaries, so clock changes do not drift them. */
export function ticks(zoom: Zoom, from: number, to: number): Array<{ at: number; label: string }> {
  const result: Array<{ at: number; label: string }> = [];
  const cursor = new Date(from);
  cursor.setMinutes(0, 0, 0);
  if (zoom !== "hours") cursor.setHours(zoom === "day" ? Math.floor(cursor.getHours() / 6) * 6 : 0, 0, 0, 0);
  if (zoom === "week") cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
  if (zoom === "month" || zoom === "year") cursor.setDate(1);
  const date = (value: Date) => value.toLocaleDateString([], { day: "numeric", month: "short" });
  while (cursor.getTime() <= to) {
    const at = cursor.getTime();
    const hour = cursor.getHours();
    if (at >= from) {
      result.push({ at, label:
        zoom === "hours" || (zoom === "day" && hour !== 0) ? (hour === 0 ? date(cursor) : `${hour % 12 || 12}${hour < 12 ? "am" : "pm"}`)
        : zoom === "year" ? cursor.toLocaleDateString([], { month: "short", year: "2-digit" })
        : zoom === "day" ? cursor.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })
        : date(cursor) });
    }
    if (zoom === "hours") cursor.setTime(at + HOUR);
    else if (zoom === "day") cursor.setHours(hour + 6, 0, 0, 0);
    else if (zoom === "week") cursor.setDate(cursor.getDate() + 7);
    else if (zoom === "month") cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setMonth(cursor.getMonth() + 3);
  }
  return result;
}
