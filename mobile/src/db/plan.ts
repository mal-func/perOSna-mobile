/** Scheduling an item, one-off or repeating, with an optional reminder. */
import type { SQLiteDatabase } from "expo-sqlite";

import {
  cancelLocalSchedule, createLocalRecurrenceRule, createLocalSchedule, listLocalOccurrences, listLocalRecurrenceRules,
  materializeLocalOccurrences, updateLocalOccurrence, updateLocalRecurrenceRuleStatus,
} from "./repository";
import { cancelOccurrenceReminder, cancelScheduleReminder, reconcileScheduledReminders, scheduleLocalScheduleReminder } from "../notifications";

export type Repeat = "none" | "daily" | "weekly" | "monthly";
export interface PlanInput {
  nodeId: string; title: string; start: Date; durationMinutes: number; repeat: Repeat;
  /** Minutes before the start, or null for no reminder. */
  remindMinutes: number | null;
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
  if (input.repeat === "none") {
    const id = await createLocalSchedule(db, {
      nodeId: input.nodeId, scheduleKind: "time_block", timezone: zone(),
      plannedStartAt: input.start.toISOString(), plannedEndAt: end.toISOString(),
    });
    if (input.remindMinutes === null) return "Scheduled.";
    const fireAt = input.start.getTime() - input.remindMinutes * 60_000;
    if (fireAt <= Date.now()) return "Scheduled. The reminder time has already passed.";
    const result = await scheduleLocalScheduleReminder(db, id, input.title, new Date(fireAt).toISOString());
    return result === "scheduled" ? "Scheduled with a reminder." : "Scheduled. Allow notifications to be reminded.";
  }
  await createLocalRecurrenceRule(db, {
    nodeId: input.nodeId, frequency: input.repeat, interval: 1, byWeekday: null,
    localTime: `${two(input.start.getHours())}:${two(input.start.getMinutes())}`, timezone: zone(),
    startDate: localDate(input.start), endDate: null, maxOccurrences: null,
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
