/** The orders the "jump back into" feed can be read in. */
import type { TrackingSession } from "@perosna/domain";

export type JumpSort = "recent" | "most" | "least" | "opened";
export const JUMP_LABEL: Record<JumpSort, string> = { recent: "recent activity", most: "most active", least: "least active", opened: "last opened" };

export interface Usage { id: string; seconds: number; lastWorked: string; openedAt: string; }

/** Seconds worked since `from`, for the nodes of the given sessions. */
export function secondsSince(sessions: readonly TrackingSession[], from: number, now: number): number {
  return sessions.flatMap((session) => session.segments).reduce((sum, segment) =>
    sum + Math.max(0, (segment.endedAt ? Date.parse(segment.endedAt) : now) - Math.max(from, Date.parse(segment.startedAt))) / 1000, 0);
}

export function orderBy(sort: Exclude<JumpSort, "recent">, items: readonly Usage[]): Usage[] {
  const quiet = (a: Usage, b: Usage) => a.seconds - b.seconds || a.lastWorked.localeCompare(b.lastWorked);
  if (sort === "least") return [...items].sort(quiet);
  if (sort === "most") return items.filter((item) => item.seconds > 0).sort((a, b) => quiet(b, a));
  return items.filter((item) => item.openedAt).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}
