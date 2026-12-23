import type { NormalizedSchedule, ScheduleInput } from "./types";

const SCHEDULABLE_NODE_TYPES = new Set(["life_area", "activity", "subject", "pursuit", "action", "task", "person", "event", "moment"]);
const OFFSET_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string): boolean {
  if (!DATE_ONLY.test(value)) return false;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function validTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

function normalizeInstant(value: string | null | undefined, name: string): string | null {
  if (value == null) return null;
  if (!OFFSET_DATETIME.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(name + " must include an explicit UTC offset.");
  }
  return new Date(value).toISOString();
}

export function validateSchedule(input: ScheduleInput): NormalizedSchedule {
  const timezone = input.timezone ?? "UTC";
  if (!validTimeZone(timezone)) throw new Error("timezone must be a valid IANA timezone.");
  const startAt = normalizeInstant(input.plannedStartAt, "plannedStartAt");
  const endAt = normalizeInstant(input.plannedEndAt, "plannedEndAt");
  const deadlineAt = normalizeInstant(input.deadlineAt, "deadlineAt");
  const startDate = input.plannedStartDate ?? null;
  const endDate = input.plannedEndDate ?? null;
  const target = input.targetDurationSeconds ?? null;
  if (target !== null && (!Number.isInteger(target) || target < 0)) throw new Error("targetDurationSeconds must be a non-negative integer.");
  if (startDate && !validDate(startDate)) throw new Error("plannedStartDate must be a valid YYYY-MM-DD date.");
  if (endDate && !validDate(endDate)) throw new Error("plannedEndDate must be a valid YYYY-MM-DD date.");
  const hasDates = startDate !== null || endDate !== null;
  const hasInstants = startAt !== null || endAt !== null;
  if (hasDates && hasInstants) throw new Error("Use either date-only boundaries or UTC instants, not both.");
  if (startAt && endAt && Date.parse(endAt) < Date.parse(startAt)) throw new Error("plannedEndAt cannot precede plannedStartAt.");
  if (startDate && endDate && endDate < startDate) throw new Error("plannedEndDate cannot precede plannedStartDate.");

  if (input.scheduleKind === "availability") {
    if (input.nodeId !== null) throw new Error("availability is user-level and must not reference nodeId.");
    if (deadlineAt !== null || target !== null) throw new Error("availability cannot have a deadline or target duration.");
    if (hasDates) {
      if (!startDate || !endDate) throw new Error("availability requires both date-only boundaries.");
    } else if (hasInstants) {
      if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) throw new Error("availability requires a strictly ordered complete time window.");
    } else {
      throw new Error("availability requires a bounded date-only or timed window.");
    }
  } else {
    if (!input.nodeId) throw new Error("non-availability schedules require nodeId.");
    if (input.scheduleKind === "deadline") {
      if (!deadlineAt) throw new Error("deadline schedules require deadlineAt.");
      if (hasDates || hasInstants) throw new Error("deadline schedules cannot also have planned boundaries.");
    } else if (deadlineAt !== null) {
      throw new Error("Only deadline schedules may set deadlineAt.");
    }
    if (input.scheduleKind === "time_block" && (!startAt || !endAt)) throw new Error("time_block schedules require plannedStartAt and plannedEndAt.");
    if (input.scheduleKind === "period" && !hasDates && !hasInstants) throw new Error("period schedules require at least one planned boundary.");
  }

  return {
    nodeId: input.nodeId,
    scheduleKind: input.scheduleKind,
    plannedStartAt: startAt,
    plannedEndAt: endAt,
    plannedStartDate: startDate,
    plannedEndDate: endDate,
    deadlineAt,
    targetDurationSeconds: target,
    timezone,
  };
}

export function assertSchedulableNode(nodeType: string): void {
  if (!SCHEDULABLE_NODE_TYPES.has(nodeType)) throw new Error("This node type cannot be scheduled.");
}

export function mergeSchedulePatch(
  current: NormalizedSchedule,
  patch: Partial<ScheduleInput>,
): NormalizedSchedule {
  return validateSchedule({ ...current, ...patch, nodeId: current.nodeId });
}

export interface PrimaryHierarchyEdge {
  sourceNodeId: string;
  targetNodeId: string;
  relationshipType: string;
}

export function primaryDescendantIds(
  rootId: string,
  edges: readonly PrimaryHierarchyEdge[],
): Set<string> {
  const childrenByParent = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.relationshipType !== "part of" && edge.relationshipType !== "contains") continue;
    const parent = edge.relationshipType === "part of" ? edge.targetNodeId : edge.sourceNodeId;
    const child = edge.relationshipType === "part of" ? edge.sourceNodeId : edge.targetNodeId;
    const children = childrenByParent.get(parent) ?? new Set<string>();
    children.add(child);
    childrenByParent.set(parent, children);
  }
  const descendants = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    const parent = stack.pop()!;
    for (const child of childrenByParent.get(parent) ?? []) {
      if (!descendants.has(child)) {
        descendants.add(child);
        stack.push(child);
      }
    }
  }
  return descendants;
}
