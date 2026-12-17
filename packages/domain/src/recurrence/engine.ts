import type { RecurrenceRule, TaskOccurrence, OccurrenceStatus } from "./types";

const DAY_MS = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");

function dateMs(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Dates must use YYYY-MM-DD.");
  const ms = Date.parse(value + "T00:00:00.000Z");
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid calendar date.");
  }
  return ms;
}

function dateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function weekdayMondayZero(ms: number): number {
  return (new Date(ms).getUTCDay() + 6) % 7;
}

function daysInMonth(year: number, monthZero: number): number {
  return new Date(Date.UTC(year, monthZero + 1, 0)).getUTCDate();
}

function validateRule(rule: RecurrenceRule): void {
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 365) {
    throw new Error("Recurrence interval must be an integer from 1 to 365.");
  }
  if (!Number.isFinite(Date.parse(rule.startDate + "T00:00:00Z"))) throw new Error("Invalid recurrence start date.");
  if (rule.endDate && dateMs(rule.endDate) < dateMs(rule.startDate)) throw new Error("endDate cannot precede startDate.");
  if (!isValidTimeZone(rule.timezone)) throw new Error("timezone must be a valid IANA timezone.");
  if (rule.byWeekday !== null) {
    if (!rule.byWeekday.length || rule.byWeekday.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
      throw new Error("byWeekday must contain weekday numbers from 0 (Monday) to 6 (Sunday).");
    }
    if (new Set(rule.byWeekday).size !== rule.byWeekday.length) throw new Error("byWeekday cannot contain duplicates.");
  }
  if (rule.frequency === "custom" && !rule.byWeekday?.length) throw new Error("custom recurrence requires byWeekday.");
  if (rule.localTime !== null && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(rule.localTime)) {
    throw new Error("localTime must be a wall-clock time without a timezone and with whole-second precision.");
  }
  for (const [name, value] of [["maxOccurrences", rule.maxOccurrences], ["durationSeconds", rule.durationSeconds], ["reminderOffsetSeconds", rule.reminderOffsetSeconds]] as const) {
    if (value !== null && (!Number.isInteger(value) || value < (name === "maxOccurrences" ? 1 : 0))) {
      throw new Error(name + " is outside its allowed range.");
    }
  }
}

export function isValidTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function sequenceIndex(rule: RecurrenceRule, candidate: string): number {
  const start = dateMs(rule.startDate);
  const current = dateMs(candidate);
  if (current <= start) return 0;
  if (rule.frequency === "daily") return Math.floor((current - start) / DAY_MS / rule.interval);
  const startDate = new Date(start);
  const currentDate = new Date(current);
  if (rule.frequency === "monthly") {
    const months = (currentDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12
      + currentDate.getUTCMonth() - startDate.getUTCMonth();
    return Math.max(0, Math.floor(months / rule.interval));
  }
  const weekdays = new Set(rule.byWeekday?.length ? rule.byWeekday : [weekdayMondayZero(start)]);
  const weekStart = start - weekdayMondayZero(start) * DAY_MS;
  const weekIndex = Math.floor((current - weekStart) / (7 * DAY_MS));
  const completedActiveWeeks = Math.ceil(weekIndex / rule.interval);
  let count = 0;
  if (completedActiveWeeks) {
    const firstWeekCount = [...weekdays].filter((day) => day >= weekdayMondayZero(start)).length;
    count = firstWeekCount + (completedActiveWeeks - 1) * weekdays.size;
  }
  if (weekIndex % rule.interval === 0) {
    const lowerBound = weekIndex === 0 ? weekdayMondayZero(start) : 0;
    count += [...weekdays].filter((day) => day >= lowerBound && day < weekdayMondayZero(current)).length;
  }
  return count;
}

export function occurrenceDates(rule: RecurrenceRule, rangeStart: string, rangeEnd: string): string[] {
  validateRule(rule);
  const first = Math.max(dateMs(rangeStart), dateMs(rule.startDate));
  const last = Math.min(dateMs(rangeEnd), rule.endDate ? dateMs(rule.endDate) : dateMs(rangeEnd));
  if (last < first) return [];
  const weekdays = new Set(rule.byWeekday?.length ? rule.byWeekday : [weekdayMondayZero(dateMs(rule.startDate))]);
  const startDate = new Date(dateMs(rule.startDate));
  const weekStart = dateMs(rule.startDate) - weekdayMondayZero(dateMs(rule.startDate)) * DAY_MS;
  const matches: string[] = [];
  for (let cursor = first; cursor <= last; cursor += DAY_MS) {
    const dayDelta = Math.floor((cursor - dateMs(rule.startDate)) / DAY_MS);
    let match = false;
    if (rule.frequency === "daily") {
      match = dayDelta >= 0 && dayDelta % rule.interval === 0;
    } else if (rule.frequency === "weekly" || rule.frequency === "custom") {
      const weekDelta = Math.floor((cursor - weekStart) / (7 * DAY_MS));
      match = dayDelta >= 0 && weekDelta % rule.interval === 0 && weekdays.has(weekdayMondayZero(cursor));
    } else if (rule.frequency === "monthly") {
      const current = new Date(cursor);
      const monthDelta = (current.getUTCFullYear() - startDate.getUTCFullYear()) * 12
        + current.getUTCMonth() - startDate.getUTCMonth();
      const monthDay = Math.min(startDate.getUTCDate(), daysInMonth(current.getUTCFullYear(), current.getUTCMonth()));
      match = monthDelta >= 0 && monthDelta % rule.interval === 0 && current.getUTCDate() === monthDay;
    }
    const candidate = dateString(cursor);
    if (match && (rule.maxOccurrences === null || sequenceIndex(rule, candidate) < rule.maxOccurrences)) {
      matches.push(candidate);
    }
  }
  return matches;
}

function localParts(instantMs: number, timezone: string): number[] {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return [get("year"), get("month"), get("day"), get("hour"), get("minute"), get("second")];
}

function wallTimeCandidates(day: string, wallTime: string, timezone: string): number[] {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute, second = 0] = wallTime.split(":").map(Number);
  const wallAsUtc = Date.UTC(year, month - 1, date, hour, minute, second);
  const offsets = new Set<number>();
  for (let delta = -36; delta <= 36; delta += 6) {
    const sample = wallAsUtc + delta * 3_600_000;
    const parts = localParts(sample, timezone);
    const represented = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
    offsets.add(represented - Math.floor(sample / 1000) * 1000);
  }
  return [...offsets]
    .map((offset) => wallAsUtc - offset)
    .filter((candidate) => {
      const parts = localParts(candidate, timezone);
      return parts[0] === year && parts[1] === month && parts[2] === date
        && parts[3] === hour && parts[4] === minute && parts[5] === second;
    })
    .sort((a, b) => a - b);
}

export function localWallTime(day: string, wallTime: string, timezone: string): string {
  dateMs(day);
  if (!isValidTimeZone(timezone)) throw new Error("timezone must be a valid IANA timezone.");
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(wallTime)) throw new Error("Invalid local wall time.");
  const exact = wallTimeCandidates(day, wallTime, timezone);
  if (exact.length) return new Date(exact[0]).toISOString(); // earlier UTC instant for DST folds
  const [hour, minute, second = 0] = wallTime.split(":").map(Number);
  const wallMs = dateMs(day) + ((hour * 60 + minute) * 60 + second) * 1000;
  for (let shift = 1; shift <= 180; shift += 1) {
    const shifted = new Date(wallMs + shift * 60_000);
    const shiftedDay = dateString(shifted.getTime());
    const shiftedTime = pad(shifted.getUTCHours()) + ":" + pad(shifted.getUTCMinutes()) + ":" + pad(shifted.getUTCSeconds());
    const candidates = wallTimeCandidates(shiftedDay, shiftedTime, timezone);
    if (candidates.length) return new Date(candidates[0]).toISOString();
  }
  throw new Error("Could not resolve local time " + day + " " + wallTime + " in " + timezone);
}

export function occurrenceKeyFor(rule: RecurrenceRule, day: string): string {
  const localTime = rule.localTime ? (rule.localTime.length === 5 ? rule.localTime + ":00" : rule.localTime) : "date";
  return day + "T" + localTime + "[" + rule.timezone + "]";
}

export function markOverdue<T extends { status: OccurrenceStatus; scheduledStartAt: string | null; scheduledDate: string | null }>(
  occurrence: T,
  now: string,
  timezone: string,
): T {
  if (occurrence.status !== "pending") return occurrence;
  let due = false;
  if (occurrence.scheduledStartAt) {
    due = Date.parse(occurrence.scheduledStartAt) <= Date.parse(now);
  } else if (occurrence.scheduledDate) {
    const localToday = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
    due = localToday > occurrence.scheduledDate;
  }
  return due ? { ...occurrence, status: "overdue" } : occurrence;
}

export function transitionOccurrenceStatus<T extends { status: OccurrenceStatus; completedAt: string | null; updatedAt?: string | null }>(
  occurrence: T,
  status: "in_progress" | "completed" | "skipped" | "dismissed",
  now: string,
): T {
  if (["completed", "skipped", "dismissed", "rescheduled"].includes(occurrence.status)) {
    if (status !== occurrence.status) throw new Error("A closed occurrence cannot change state.");
    return occurrence;
  }
  const nextStatus = status as OccurrenceStatus;
  return {
    ...occurrence,
    status: nextStatus,
    completedAt: status === "completed" ? now : null,
    updatedAt: now,
  };
}

export function makeRescheduledOccurrence<T extends TaskOccurrence>(
  occurrence: T,
  changes: Partial<Pick<T, "scheduledDate" | "scheduledStartAt" | "scheduledEndAt" | "deadlineAt">>,
  newId: string,
): {
  original: Omit<T, "status"> & { status: "rescheduled" };
  replacement: Omit<T, "status"> & { status: "pending" };
} {
  if (["completed", "skipped", "dismissed", "rescheduled"].includes(occurrence.status)) {
    throw new Error("This occurrence can no longer be rescheduled.");
  }
  const original = { ...occurrence, status: "rescheduled" as const };
  const replacement = {
    ...occurrence,
    id: newId,
    occurrenceKey: "rescheduled:" + occurrence.id,
    scheduledDate: changes.scheduledDate !== undefined ? changes.scheduledDate : occurrence.scheduledDate,
    scheduledStartAt: changes.scheduledStartAt !== undefined ? changes.scheduledStartAt : occurrence.scheduledStartAt,
    scheduledEndAt: changes.scheduledEndAt !== undefined ? changes.scheduledEndAt : occurrence.scheduledEndAt,
    deadlineAt: changes.deadlineAt !== undefined ? changes.deadlineAt : occurrence.deadlineAt,
    status: "pending" as const,
    completedAt: null,
    rescheduledFromOccurrenceId: occurrence.id,
  };
  return { original, replacement };
}

export function materializeOccurrences(
  rule: RecurrenceRule,
  rangeStart: string,
  rangeEnd: string,
  existingKeys: ReadonlySet<string>,
  makeId: (day: string) => string,
): TaskOccurrence[] {
  return occurrenceDates(rule, rangeStart, rangeEnd)
    .map((day) => ({ day, key: occurrenceKeyFor(rule, day) }))
    .filter(({ key }) => !existingKeys.has(key))
    .map(({ day, key }) => {
      const startAt = rule.localTime ? localWallTime(day, rule.localTime, rule.timezone) : null;
      const endAt = startAt && rule.durationSeconds ? new Date(Date.parse(startAt) + rule.durationSeconds * 1000).toISOString() : null;
      return {
        id: makeId(day), ownerId: rule.ownerId, recurrenceRuleId: rule.id, nodeId: rule.nodeId,
        scheduleId: null, occurrenceKey: key, scheduledDate: day, scheduledStartAt: startAt,
        scheduledEndAt: endAt, deadlineAt: null, status: "pending", completedAt: null,
        rescheduledFromOccurrenceId: null,
      };
    });
}
