export type ScheduleKind = "period" | "time_block" | "deadline" | "availability";
export type ScheduleStatus = "active" | "cancelled" | "superseded";

export interface ScheduleInput {
  nodeId: string | null;
  scheduleKind: ScheduleKind;
  plannedStartAt?: string | null;
  plannedEndAt?: string | null;
  plannedStartDate?: string | null;
  plannedEndDate?: string | null;
  deadlineAt?: string | null;
  targetDurationSeconds?: number | null;
  timezone?: string;
}

export interface NormalizedSchedule extends Required<Omit<ScheduleInput, "timezone">> {
  timezone: string;
}
