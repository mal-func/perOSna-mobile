/** Scheduling an item, one-off or repeating, with an optional reminder. */
import type { SQLiteDatabase } from "expo-sqlite";
import type { PlannedItem } from "./views";

import {
  cancelLocalSchedule, createLocalRecurrenceRule, createLocalSchedule, listLocalOccurrences, listLocalRecurrenceRules,
  materializeLocalOccurrences, rescheduleLocalOccurrence, updateLocalOccurrence, updateLocalRecurrenceRuleStatus,
} from "./repository";
import { cancelOccurrenceReminder, cancelScheduleReminder, reconcileScheduledReminders, scheduleLocalScheduleReminder } from "../notifications";

export type Repeat = "none" | "daily" | "weekly" | "monthly";
export interface PlanInput {
  nodeId: string; title: string; start: Date; durationMinutes: number; repeat: Repeat;
  /** Minutes before the start, or null for no reminder. */
  remindMinutes: number | null;
  /** A time block unless the day matters and not the time, or it is a deadline. */
  kind?: "block" | "day" | "deadline";
  /** Weekly repeats: 0 is Monday. Empty means the start's weekday. */
  weekdays?: number[];
  until?: Date | null;
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const two = (value: number) => String(value).padStart(2, "0");
export const localDate = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** Creates upcoming occurrences of every active repeating item. Safe to call often. */
export async function materializeUpcoming(db: SQLiteDatabase): Promise<void> {
  const from = localDate(new Date(Date.now() - 86_400_000));
  const until = localDate(new Date(Date.now() + 60 * 86_400_000));
  for (const rule of await listLocalRecurrenceRules(db)) {
    if (rule.status !== "active") continue;
    await materializeLocalOccurrences(db, rule.id, from, until);
  }
}

export async function planItem(db: SQLiteDatabase, input: PlanInput): Promise<string> {
  const end = new Date(input.start.getTime() + input.durationMinutes * 60_000);
  const kind = input.kind ?? "block";
  if (input.repeat === "none") {
    const id = await createLocalSchedule(db, {
      nodeId: input.nodeId, timezone: zone(),
      ...(kind === "deadline" ? { scheduleKind: "deadline" as const, deadlineAt: input.start.toISOString() }
        : kind === "day" ? { scheduleKind: "period" as const, plannedStartDate: localDate(input.start), plannedEndDate: localDate(input.start) }
        : { scheduleKind: "time_block" as const, plannedStartAt: input.start.toISOString(), plannedEndAt: end.toISOString() }),
    });
    if (input.remindMinutes === null) return "Scheduled.";
    const fireAt = input.start.getTime() - input.remindMinutes * 60_000;
    if (fireAt <= Date.now()) return "Scheduled. The reminder time has already passed.";
    const result = await scheduleLocalScheduleReminder(db, id, input.title, new Date(fireAt).toISOString());
    return result === "scheduled" ? "Scheduled with a reminder." : "Scheduled. Allow notifications to be reminded.";
  }
  await createLocalRecurrenceRule(db, {
    nodeId: input.nodeId, frequency: input.repeat, interval: 1,
    byWeekday: input.repeat === "weekly" && input.weekdays?.length ? input.weekdays : null,
    localTime: `${two(input.start.getHours())}:${two(input.start.getMinutes())}`, timezone: zone(),
    startDate: localDate(input.start), endDate: input.until ? localDate(input.until) : null, maxOccurrences: null,
    durationSeconds: input.durationMinutes * 60,
    reminderOffsetSeconds: input.remindMinutes === null ? null : input.remindMinutes * 60,
  });
  await materializeUpcoming(db);
  await reconcileScheduledReminders(db);
  return `Repeats ${input.repeat}.`;
}

export async function removeSchedule(db: SQLiteDatabase, scheduleId: string): Promise<void> {
  await cancelScheduleReminder(db, scheduleId);
  await cancelLocalSchedule(db, scheduleId);
}

/** Moves one scheduled time or one occurrence, keeping its length. */
export async function reschedule(db: SQLiteDatabase, item: PlannedItem, start: Date): Promise<void> {
  const length = item.end ? Date.parse(item.end) - Date.parse(item.at) : null;
  const end = length === null ? null : new Date(start.getTime() + length).toISOString();
  const changes = item.deadline ? { deadlineAt: start.toISOString() }
    : item.allDay ? { date: localDate(start) } : { startAt: start.toISOString(), endAt: end };
  if (item.source === "occurrence") {
    await cancelOccurrenceReminder(db, item.id);
    await rescheduleLocalOccurrence(db, item.id, {
      scheduledDate: localDate(start),
      scheduledStartAt: "startAt" in changes ? changes.startAt : null,
      scheduledEndAt: "startAt" in changes ? changes.endAt : null,
      deadlineAt: null,
    });
    await reconcileScheduledReminders(db);
    return;
  }
  const id = await createLocalSchedule(db, {
    nodeId: item.nodeId, timezone: zone(),
    ...("deadlineAt" in changes ? { scheduleKind: "deadline" as const, deadlineAt: changes.deadlineAt }
      : "date" in changes ? { scheduleKind: "period" as const, plannedStartDate: changes.date, plannedEndDate: changes.date }
      : { scheduleKind: "time_block" as const, plannedStartAt: changes.startAt, plannedEndAt: changes.endAt }),
  });
  await removeSchedule(db, item.id);
  if (!item.allDay && start.getTime() > Date.now()) await scheduleLocalScheduleReminder(db, id, item.title, start.toISOString());
}

export async function finishOccurrence(db: SQLiteDatabase, id: string, status: "completed" | "skipped"): Promise<void> {
  await cancelOccurrenceReminder(db, id);
  await updateLocalOccurrence(db, id, status);
}

/** Ends a repeating schedule; past occurrences stay as history. */
export async function stopRepeating(db: SQLiteDatabase, nodeId: string): Promise<void> {
  for (const rule of await listLocalRecurrenceRules(db)) {
    if (rule.nodeId !== nodeId || rule.status === "ended") continue;
    await updateLocalRecurrenceRuleStatus(db, rule.id, "ended");
    for (const occurrence of await listLocalOccurrences(db, new Date().toISOString(), undefined, nodeId)) {
      if (occurrence.status === "pending") await finishOccurrence(db, occurrence.id, "skipped");
    }
  }
}
