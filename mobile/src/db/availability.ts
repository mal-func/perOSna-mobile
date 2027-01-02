/** What a period holds, read from the schedule and the tracking history. Nothing is stored. */
import type { SQLiteDatabase } from "expo-sqlite";
import { localWallTime, occurrenceDates, occurrenceKeyFor } from "@perosna/domain";

import { availability, gaps, type Availability, type Planned, type Span } from "../timeline/availability";
import { dayKey } from "../timeline/month";
import { listLocalOccurrences, listLocalRecurrenceRules, listLocalSchedules } from "./repository";
import { allSessions, type Tree } from "./views";

const DAY = 86_400_000;

/**
 * Timed plans that touch [from, to). Repeats are worked out for any period, not
 * only the weeks already written down, and nothing is saved by looking.
 */
export async function plannedSpans(db: SQLiteDatabase, tree: Tree, from: number, to: number): Promise<{ timed: Planned[]; untimed: number }> {
  const live = (nodeId: string | null) => nodeId ? tree.get(nodeId)?.status === "active" ? tree.get(nodeId)! : null : null;
  const timed: Planned[] = [];
  let untimed = 0;
  const add = (title: string, start: string, end: string) => {
    const span = { title, start: Date.parse(start), end: Date.parse(end) };
    if (span.end > from && span.start < to) timed.push(span);
  };
  const first = dayKey(from - 2 * DAY);
  const last = dayKey(to + DAY);
  const inDays = (date: string | null, until = date) => Boolean(date && date <= dayKey(to - 1) && (until ?? date) >= dayKey(from));

  for (const item of await listLocalSchedules(db)) {
    const node = live(item.nodeId);
    if (!node) continue;
    if (item.scheduleKind === "time_block" && item.plannedStartAt && item.plannedEndAt) add(node.title, item.plannedStartAt, item.plannedEndAt);
    else if (item.scheduleKind === "period" && inDays(item.plannedStartDate, item.plannedEndDate)) untimed += 1;
  }

  const occurrences = await listLocalOccurrences(db);
  for (const item of occurrences) {
    const node = live(item.nodeId);
    if (!node || ["skipped", "dismissed", "rescheduled"].includes(item.status)) continue;
    if (item.scheduledStartAt && item.scheduledEndAt) add(node.title, item.scheduledStartAt, item.scheduledEndAt);
    else if (inDays(item.scheduledDate)) untimed += 1;
  }

  const written = new Set(occurrences.map((item) => `${item.recurrenceRuleId}|${item.occurrenceKey}`));
  for (const rule of await listLocalRecurrenceRules(db)) {
    const node = live(rule.nodeId);
    if (!node || rule.status !== "active") continue;
    for (const date of occurrenceDates(rule, first, last)) {
      if (written.has(`${rule.id}|${occurrenceKeyFor(rule, date)}`)) continue;
      if (rule.localTime && rule.durationSeconds) {
        const start = localWallTime(date, rule.localTime, rule.timezone);
        add(node.title, start, new Date(Date.parse(start) + rule.durationSeconds * 1000).toISOString());
      } else if (inDays(date)) untimed += 1;
    }
  }
  return { timed, untimed };
}

/** What each part of the period is made of, for looking into one of them. */
export interface PeriodParts { scheduled: Planned[]; left: Span[]; gone: Span[]; }

export async function periodAvailability(db: SQLiteDatabase, tree: Tree, from: Date, to: Date, now = Date.now()): Promise<Availability & { untimed: number; parts: PeriodParts }> {
  const { timed, untimed } = await plannedSpans(db, tree, from.getTime(), to.getTime());
  const tracked: Span[] = (await allSessions(db)).flatMap((session) => session.segments)
    .map((segment) => ({ start: Date.parse(segment.startedAt), end: segment.endedAt ? Date.parse(segment.endedAt) : now }));
  const split = Math.min(Math.max(now, from.getTime()), to.getTime());
  const parts = {
    scheduled: timed.filter((item) => item.end > split).sort((a, b) => a.start - b.start),
    left: gaps(timed, split, to.getTime()),
    gone: gaps(tracked, from.getTime(), split),
  };
  return { ...availability(from.getTime(), to.getTime(), now, timed, tracked), untimed, parts };
}
