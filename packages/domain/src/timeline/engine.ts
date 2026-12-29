import type {
  ActualTimeline, ActualTimelineInput, TimelineGap, TimelineRelationship,
} from "./types";

function instant(value: string): number {
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    throw new Error("Timeline instants must include a UTC offset.");
  }
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new Error(`Invalid timeline instant: ${value}`);
  return result;
}
function iso(value: number): string { return new Date(value).toISOString(); }
function clip(start: number, end: number, left: number, right: number): [number, number] | null {
  const clippedStart = Math.max(start, left);
  const clippedEnd = Math.min(end, right);
  return clippedEnd > clippedStart ? [clippedStart, clippedEnd] : null;
}
function union(intervals: readonly [number, number][]): Array<[number, number]> {
  const sorted = intervals.filter(([start, end]) => end > start).map(([start, end]) => [start, end] as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const result: Array<[number, number]> = [];
  for (const current of sorted) {
    const previous = result.at(-1);
    if (!previous || current[0] > previous[1]) result.push([...current]);
    else previous[1] = Math.max(previous[1], current[1]);
  }
  return result;
}
function complement(intervals: readonly [number, number][], start: number, end: number): TimelineGap[] {
  const gaps: TimelineGap[] = [];
  let cursor = start;
  for (const [left, right] of union(intervals)) {
    if (left > cursor) gaps.push({ startedAt: iso(cursor), endedAt: iso(left) });
    cursor = Math.max(cursor, right);
  }
  if (cursor < end) gaps.push({ startedAt: iso(cursor), endedAt: iso(end) });
  return gaps;
}

export function buildActualTimeline(input: ActualTimelineInput): ActualTimeline {
  const left = instant(input.range.from);
  const right = instant(input.range.to);
  const asOf = instant(input.range.asOf);
  if (right <= left) throw new Error("Timeline range end must be later than its start.");
  if (!input.range.timezone.trim()) throw new Error("Timeline timezone is required.");
  try { new Intl.DateTimeFormat("en", { timeZone: input.range.timezone }); }
  catch { throw new Error("Timeline timezone must be a valid IANA timezone."); }
  const effectiveRight = Math.max(left, Math.min(right, asOf));
  const sessionMap = new Map(input.sessions.map((session) => [session.id, session]));
  const nodeMap = new Map(input.nodes.map((node) => [node.id, node]));
  const relevant = input.segments.filter((segment) => {
    const start = instant(segment.startedAt);
    const end = segment.endedAt ? instant(segment.endedAt) : asOf;
    return start < effectiveRight && end > left;
  });
  const intervals: ActualTimeline["intervals"] = [];
  const assigned: Array<[number, number]> = [];
  for (const segment of relevant) {
    const session = sessionMap.get(segment.sessionId);
    if (!session?.nodeId) continue;
    const clipped = clip(instant(segment.startedAt), segment.endedAt ? instant(segment.endedAt) : asOf, left, effectiveRight);
    if (!clipped) continue;
    const node = nodeMap.get(session.nodeId);
    intervals.push({
      id: segment.id, sessionId: session.id, nodeId: session.nodeId,
      nodeTitle: node?.title ?? session.title, nodeType: node?.nodeType ?? null,
      mode: segment.mode, startedAt: iso(clipped[0]), endedAt: iso(clipped[1]),
      originalStartedAt: iso(instant(segment.startedAt)),
      originalEndedAt: iso(segment.endedAt ? instant(segment.endedAt) : asOf),
      isOpen: segment.endedAt === null,
    });
    assigned.push(clipped);
  }

  const bySession = new Map<string, typeof relevant>();
  for (const segment of relevant) {
    const list = bySession.get(segment.sessionId) ?? [];
    list.push(segment);
    bySession.set(segment.sessionId, list);
  }
  const pausedIntervals: ActualTimeline["pausedIntervals"] = [];
  for (const [sessionId, history] of bySession) {
    history.sort((a, b) => instant(a.startedAt) - instant(b.startedAt) || a.id.localeCompare(b.id));
    for (let index = 1; index < history.length; index += 1) {
      const previousEnd = history[index - 1].endedAt;
      const nextStart = history[index].startedAt;
      if (!previousEnd) continue;
      const gap = clip(instant(previousEnd), instant(nextStart), left, effectiveRight);
      if (gap) pausedIntervals.push({ sessionId, startedAt: iso(gap[0]), endedAt: iso(gap[1]) });
    }
    const session = sessionMap.get(sessionId);
    const last = history.at(-1);
    if (session?.status === "paused" && last?.endedAt) {
      const gap = clip(instant(last.endedAt), asOf, left, effectiveRight);
      if (gap) pausedIntervals.push({ sessionId, startedAt: iso(gap[0]), endedAt: iso(gap[1]), isOpen: true });
    }
  }

  const boundary = input.trackingStartedAt ? Math.max(left, instant(input.trackingStartedAt)) : null;
  const unassignedIntervals = boundary !== null && effectiveRight > boundary
    ? complement(assigned.map(([a, b]) => [Math.max(a, boundary), b] as [number, number]).filter(([a, b]) => b > a), boundary, effectiveRight)
    : [];
  const events = (input.events ?? []).filter((event) => {
    const at = instant(event.occurredAt);
    return at >= left && at < right;
  }).slice().sort((a, b) => instant(a.occurredAt) - instant(b.occurredAt) || a.id.localeCompare(b.id));
  return {
    from: iso(left), to: iso(right), asOf: iso(asOf), timezone: input.range.timezone,
    intervals: intervals.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)),
    pausedIntervals: pausedIntervals.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.sessionId.localeCompare(b.sessionId)),
    unassignedIntervals, events,
  };
}

export function collectTimelineDescendants(
  rootId: string,
  validNodeIds: ReadonlySet<string>,
  relationships: readonly TimelineRelationship[],
): Set<string> {
  if (!validNodeIds.has(rootId)) throw new Error("Timeline scope node not found.");
  const children = new Map<string, Set<string>>();
  for (const relationship of relationships) {
    if (relationship.type !== "part of" && relationship.type !== "contains") continue;
    const child = relationship.type === "part of" ? relationship.sourceId : relationship.targetId;
    const parent = relationship.type === "part of" ? relationship.targetId : relationship.sourceId;
    if (!validNodeIds.has(child) || !validNodeIds.has(parent)) continue;
    const set = children.get(parent) ?? new Set<string>();
    set.add(child);
    children.set(parent, set);
  }
  const found = new Set([rootId]);
  const pending = [rootId];
  while (pending.length) {
    for (const child of children.get(pending.pop()!) ?? []) {
      if (!found.has(child)) { found.add(child); pending.push(child); }
    }
  }
  return found;
}

function dateKeyInZone(timestamp: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

export function buildPlanningTimeline(input: import("./types").PlanningTimelineInput): import("./types").PlanningTimeline {
  const left = instant(input.range.from);
  const right = instant(input.range.to);
  if (right <= left) throw new Error("Timeline range end must be later than its start.");
  const nodes = new Map(input.nodes.map((node) => [node.id, node]));
  const scope = input.scopeNodeId
    ? collectTimelineDescendants(input.scopeNodeId, new Set(nodes.keys()), input.relationships ?? [])
    : null;
  const items = input.items.filter((item) => {
    if (scope && item.nodeId !== null && !scope.has(item.nodeId)) return false;
    if (item.nodeId && !nodes.has(item.nodeId)) return false;
    const timezone = item.timezone || input.range.timezone;
    let dateMatch = false;
    if (item.startDate || item.endDate) {
      const fromDate = dateKeyInZone(left, timezone);
      const toDate = dateKeyInZone(right - 1, timezone);
      const dateStart = item.startDate ?? item.endDate!;
      const dateEnd = item.endDate ?? item.startDate!;
      dateMatch = dateStart <= toDate && dateEnd >= fromDate;
    }
    const start = item.startAt ? instant(item.startAt) : null;
    const end = item.endAt ? instant(item.endAt) : null;
    const deadline = item.deadlineAt ? instant(item.deadlineAt) : null;
    const intervalMatch = (start !== null || end !== null)
      && (start === null || start < right)
      && (end === null || end > left);
    const deadlineMatch = deadline !== null && deadline >= left && deadline < right;
    return dateMatch || intervalMatch || deadlineMatch;
  }).slice().sort((a, b) => {
    const key = (item: typeof a) => item.startAt ? instant(item.startAt)
      : item.deadlineAt ? instant(item.deadlineAt)
      : item.startDate ? Date.parse(item.startDate + "T00:00:00Z")
      : Number.MAX_SAFE_INTEGER;
    return key(a) - key(b) || a.id.localeCompare(b.id);
  });
  const scheduledIds = new Set(input.items.map((item) => item.nodeId).filter((id): id is string => id !== null));
  const unscheduled = input.includeUnscheduled
    ? input.nodes.filter((node) => (!scope || scope.has(node.id)) && !scheduledIds.has(node.id))
      .slice().sort((a, b) => a.title.localeCompare(b.title))
    : [];
  return { from: iso(left), to: iso(right), items, unscheduled };
}
