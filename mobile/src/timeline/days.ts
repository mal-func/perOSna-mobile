/** Only the days something was worked on, with how long: no empty stretches. */
import type { TrackingSession } from "@perosna/domain";

export interface DayUse { date: number; seconds: number; sessionIds: string[]; byNode: Array<{ nodeId: string; seconds: number }>; }

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const nextMidnight = (at: number) => { const date = new Date(at); date.setHours(24, 0, 0, 0); return date.getTime(); };

/** Oldest first. Work across midnight counts on both days; overlapping sessions each count. */
export function dayHistory(sessions: readonly TrackingSession[], now = Date.now()): DayUse[] {
  const days = new Map<number, { seconds: number; ids: Set<string>; nodes: Map<string, number> }>();
  for (const session of sessions) {
    for (const segment of session.segments) {
      const end = segment.endedAt ? Date.parse(segment.endedAt) : now;
      for (let cursor = Date.parse(segment.startedAt); cursor < end; cursor = nextMidnight(cursor)) {
        const seconds = (Math.min(end, nextMidnight(cursor)) - cursor) / 1000;
        const day = days.get(midnight(cursor)) ?? { seconds: 0, ids: new Set<string>(), nodes: new Map<string, number>() };
        day.seconds += seconds;
        day.ids.add(session.id);
        if (session.nodeId) day.nodes.set(session.nodeId, (day.nodes.get(session.nodeId) ?? 0) + seconds);
        days.set(midnight(cursor), day);
      }
    }
  }
  return [...days].sort(([a], [b]) => a - b).map(([date, day]) => ({
    date, seconds: day.seconds, sessionIds: [...day.ids], byNode: [...day.nodes].map(([nodeId, seconds]) => ({ nodeId, seconds })),
  }));
}
