/** Only the time something was worked on, grouped by day: no empty stretches. */
import type { TrackingSession } from "@perosna/domain";

export interface Block { key: string; sessionId: string; nodeId: string | null; mode: "focus" | "background"; start: number; end: number; }
export interface DayUse { date: number; seconds: number; blocks: Block[]; }

export const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const nextMidnight = (at: number) => { const date = new Date(at); date.setHours(24, 0, 0, 0); return date.getTime(); };

/** Oldest first. Work across midnight counts on both days; overlapping sessions each count. */
export function dayHistory(sessions: readonly TrackingSession[], now = Date.now()): DayUse[] {
  const days = new Map<number, Block[]>();
  for (const session of sessions) {
    for (const segment of session.segments) {
      const end = segment.endedAt ? Date.parse(segment.endedAt) : now;
      for (let cursor = Date.parse(segment.startedAt); cursor < end; cursor = nextMidnight(cursor)) {
        const day = midnight(cursor);
        days.set(day, [...(days.get(day) ?? []), {
          key: `${session.id}:${cursor}`, sessionId: session.id, nodeId: session.nodeId,
          mode: segment.mode, start: cursor, end: Math.min(end, nextMidnight(cursor)),
        }]);
      }
    }
  }
  return [...days].sort(([a], [b]) => a - b).map(([date, blocks]) => ({
    date, blocks: blocks.sort((a, b) => a.start - b.start),
    seconds: blocks.reduce((sum, block) => sum + (block.end - block.start) / 1000, 0),
  }));
}

/** The last `count` calendar days, oldest first, each with the seconds worked: how often, at a glance. */
export function recentDays(days: readonly DayUse[], count: number, now = Date.now()): Array<{ date: number; seconds: number }> {
  const worked = new Map(days.map((day) => [day.date, day.seconds]));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (count - 1 - index));
    return { date: date.getTime(), seconds: worked.get(date.getTime()) ?? 0 };
  });
}
