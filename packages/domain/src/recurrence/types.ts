export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "custom";
export type RecurrenceStatus = "active" | "paused" | "ended";
export type OccurrenceStatus =
  | "pending" | "in_progress" | "completed" | "skipped" | "dismissed" | "overdue" | "rescheduled";

export interface RecurrenceRule {
  id: string;
  ownerId: string;
  nodeId: string;
  frequency: RecurrenceFrequency;
  interval: number;
  byWeekday: number[] | null;
  localTime: string | null;
  timezone: string;
  startDate: string;
  endDate: string | null;
  maxOccurrences: number | null;
  durationSeconds: number | null;
  reminderOffsetSeconds: number | null;
  status: RecurrenceStatus;
}

export interface TaskOccurrence {
  id: string;
  ownerId: string;
  recurrenceRuleId: string | null;
  nodeId: string;
  scheduleId: string | null;
  occurrenceKey: string;
  scheduledDate: string | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  deadlineAt: string | null;
  status: OccurrenceStatus;
  completedAt: string | null;
  rescheduledFromOccurrenceId: string | null;
  updatedAt?: string | null;
}
