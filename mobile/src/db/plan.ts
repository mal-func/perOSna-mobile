/** Scheduling an item, one-off or repeating, with an optional reminder. */
import type { SQLiteDatabase } from "expo-sqlite";
import type { PlannedItem } from "./views";

import {
  cancelLocalSchedule, createLocalRecurrenceRule, createLocalSchedule, listLocalOccurrences, listLocalRecurrenceRules,
  materializeLocalOccurrences, rescheduleLocalOccurrence, updateLocalOccurrence, updateLocalRecurrenceRuleStatus,
} from "./repository";
import { askToNotify, cancelOccurrenceReminder, cancelScheduleReminder, reconcileScheduledReminders, scheduleLocalScheduleReminder, scheduleOccurrenceReminder } from "../notifications";

export type Repeat = "none" | "daily" | "weekly" | "monthly";

export type ReminderChoice = number | null | "custom";

/** Maps a persisted recurrence reminder offset back to the editor's choices. */
export function reminderChoiceFromOffset(offsetSeconds: number | null | undefined): ReminderChoice {
  if (offsetSeconds === undefined) return 0;
  if (offsetSeconds === null) return null;
  const minutes = offsetSeconds / 60;
  return [0, 5, 10, 15, 30, 60, 1440].includes(minutes) ? minutes : "custom";
}
export interface PlanInput {
  nodeId: string; title: string; start: Date; durationMinutes: number; repeat: Repeat;
  /** Minutes before the start, or null for no reminder. */
  remindMinutes: number | null;
  /** A time block unless the day matters and not the time, or it is a deadline. */
  kind?: "block" | "day" | "deadline" | "period";
  /** Every N days, weeks or months. */
  interval?: number;
  /** For a period: its last day and how much time it should take. */
  periodEnd?: Date;
  targetHours?: number | null;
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
  const count = async () => (await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM reminders"))?.count ?? 0;
  const before = await count();
  for (const rule of await listLocalRecurrenceRules(db)) {
    if (rule.status !== "active") continue;
    await materializeLocalOccurrences(db, rule.id, from, until);
  }
  // Reminders written just now are handed to the phone at once, not at the next launch.
  if (await count() > before) await reconcileScheduledReminders(db);
}

export async function planItem(db: SQLiteDatabase, input: PlanInput): Promise<string> {
  const end = new Date(input.start.getTime() + input.durationMinutes * 60_000);
  const kind = input.kind ?? "block";
  if (input.repeat === "none") {
    const id = await createLocalSchedule(db, {
      nodeId: input.nodeId, timezone: zone(),
      ...(kind === "deadline" ? { scheduleKind: "deadline" as const, deadlineAt: input.start.toISOString() }
        : kind === "period" ? {
          scheduleKind: "period" as const, plannedStartDate: localDate(input.start), plannedEndDate: localDate(input.periodEnd ?? input.start),
          targetDurationSeconds: input.targetHours ? Math.round(input.targetHours * 3600) : null,
        }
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
    nodeId: input.nodeId, frequency: input.repeat, interval: input.interval ?? 1,
    byWeekday: input.repeat === "weekly" && input.weekdays?.length ? input.weekdays : null,
    localTime: `${two(input.start.getHours())}:${two(input.start.getMinutes())}`, timezone: zone(),
    startDate: localDate(input.start), endDate: input.until ? localDate(input.until) : null, maxOccurrences: null,
    durationSeconds: input.durationMinutes * 60,
    reminderOffsetSeconds: input.remindMinutes === null ? null : input.remindMinutes * 60,
  });
  const allowed = input.remindMinutes === null || await askToNotify();
  await materializeUpcoming(db);
  await reconcileScheduledReminders(db);
  const message = (input.interval ?? 1) > 1 ? `Repeats every ${input.interval} ${{ daily: "days", weekly: "weeks", monthly: "months" }[input.repeat]}.` : `Repeats ${input.repeat}.`;
  return allowed ? message : `${message} Allow notifications to be reminded.`;
}

export async function removeSchedule(db: SQLiteDatabase, scheduleId: string): Promise<void> {
  await cancelScheduleReminder(db, scheduleId);
  await cancelLocalSchedule(db, scheduleId);
}

/** How long before its time the reminder of this entry is set for, or null without one. */
async function reminderLead(db: SQLiteDatabase, item: PlannedItem): Promise<number | null> {
  const row = await db.getFirstAsync<{ fire_at: string }>(
    `SELECT fire_at FROM reminders WHERE ${item.source === "occurrence" ? "occurrence_id" : "schedule_id"} = ? AND status <> 'cancelled' AND status <> 'dismissed'`,
    item.id,
  );
  return row ? Math.max(0, Date.parse(item.at) - Date.parse(row.fire_at)) : null;
}

/** Sets, moves or (with null) removes the reminder of one planned time. */
export async function setReminder(db: SQLiteDatabase, item: PlannedItem, minutes: number | null): Promise<string> {
  const occurrence = item.source === "occurrence";
  if (minutes === null) {
    await (occurrence ? cancelOccurrenceReminder : cancelScheduleReminder)(db, item.id);
    return "Reminder removed.";
  }
  const fireAt = Date.parse(item.at) - minutes * 60_000;
  if (fireAt <= Date.now()) throw new Error("That reminder time has already passed.");
  const at = new Date(fireAt).toISOString();
  let result;
  if (occurrence) {
    await cancelOccurrenceReminder(db, item.id);
    const row = await db.getFirstAsync<Parameters<typeof scheduleOccurrenceReminder>[1]>("SELECT id, node_id AS nodeId FROM task_occurrences WHERE id = ?", item.id);
    result = await scheduleOccurrenceReminder(db, row!, item.title, at);
  } else result = await scheduleLocalScheduleReminder(db, item.id, item.title, at);
  return result === "scheduled" ? "Reminder set." : "Saved. Allow notifications to be reminded.";
}

/** Moves one scheduled time or one occurrence, keeping its length. */
export async function reschedule(db: SQLiteDatabase, item: PlannedItem, start: Date): Promise<void> {
  const length = item.end ? Date.parse(item.end) - Date.parse(item.at) : null;
  const end = length === null ? null : new Date(start.getTime() + length).toISOString();
  const changes = item.deadline ? { deadlineAt: start.toISOString() }
    : item.allDay ? { date: localDate(start) } : { startAt: start.toISOString(), endAt: end };
  // The reminder keeps the same lead time, and one that was never wanted is not added.
  const lead = item.allDay ? null : await reminderLead(db, item);
  const fireAt = lead === null || start.getTime() - lead <= Date.now() ? null : new Date(start.getTime() - lead).toISOString();
  if (item.source === "occurrence") {
    await cancelOccurrenceReminder(db, item.id);
    const moved = await rescheduleLocalOccurrence(db, item.id, {
      scheduledDate: localDate(start),
      scheduledStartAt: "startAt" in changes ? changes.startAt : null,
      scheduledEndAt: "startAt" in changes ? changes.endAt : null,
      deadlineAt: null,
    });
    if (fireAt) await scheduleOccurrenceReminder(db, { id: moved, nodeId: item.nodeId } as Parameters<typeof scheduleOccurrenceReminder>[1], item.title, fireAt);
    await reconcileScheduledReminders(db);
    return;
  }
  // A period keeps its length in days and its target.
  const days = item.period && item.end ? Math.round((Date.parse(item.end) - Date.parse(item.at)) / 86_400_000) - 1 : 0;
  const last = new Date(start);
  last.setDate(last.getDate() + Math.max(0, days));
  const id = await createLocalSchedule(db, {
    nodeId: item.nodeId, timezone: zone(), targetDurationSeconds: item.targetSeconds,
    ...("deadlineAt" in changes ? { scheduleKind: "deadline" as const, deadlineAt: changes.deadlineAt }
      : "date" in changes ? { scheduleKind: "period" as const, plannedStartDate: changes.date, plannedEndDate: localDate(last) }
      : { scheduleKind: "time_block" as const, plannedStartAt: changes.startAt, plannedEndAt: changes.endAt }),
  });
  await removeSchedule(db, item.id);
  if (fireAt) await scheduleLocalScheduleReminder(db, id, item.title, fireAt);
}

/**
 * Changes a repeating plan from one occurrence onwards: the old rule ends, its
 * pending occurrences from that day are withdrawn and the new plan replaces them.
 * Earlier occurrences and finished ones are left alone.
 */
export async function changeFromHere(db: SQLiteDatabase, occurrenceId: string, input: PlanInput): Promise<string> {
  const from = await db.getFirstAsync<{ recurrence_rule_id: string; scheduled_date: string | null; scheduled_start_at: string | null }>(
    "SELECT recurrence_rule_id, scheduled_date, scheduled_start_at FROM task_occurrences WHERE id = ?", occurrenceId,
  );
  if (!from) throw new Error("That occurrence no longer exists.");
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM task_occurrences WHERE recurrence_rule_id = ? AND status IN ('pending', 'overdue')
       AND COALESCE(scheduled_date, substr(scheduled_start_at, 1, 10)) >= ?`,
    from.recurrence_rule_id, from.scheduled_date ?? from.scheduled_start_at!.slice(0, 10),
  );
  // Save the new plan first, so a rejected one leaves the old plan untouched.
  const message = await planItem(db, input);
  await updateLocalRecurrenceRuleStatus(db, from.recurrence_rule_id, "ended");
  for (const row of rows) await finishOccurrence(db, row.id, "dismissed");
  return message;
}

export async function finishOccurrence(db: SQLiteDatabase, id: string, status: "completed" | "skipped" | "dismissed"): Promise<void> {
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
