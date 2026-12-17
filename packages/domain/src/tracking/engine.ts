import type {
  TrackingMetrics,
  TrackingMode,
  TrackingRange,
  TrackingSegment,
  TrackingSession,
  TrackingStatus,
  TrackingTransition,
} from "./types";

const ACTIVE = new Set<TrackingStatus>(["focus", "background"]);

function instantMs(value: string): number {
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    throw new Error("Tracking timestamps must include a UTC offset.");
  }
  const result = Date.parse(value);
  if (!Number.isFinite(result)) {
    throw new Error(`Invalid tracking timestamp: ${value}`);
  }
  return result;
}

function iso(value: number): string {
  return new Date(value).toISOString();
}

function assertTransitionTime(session: TrackingSession, at: string): number {
  const time = instantMs(at);
  const lastSegment = session.segments.at(-1);
  const lowerBound = lastSegment?.endedAt
    ? instantMs(lastSegment.endedAt)
    : lastSegment
      ? instantMs(lastSegment.startedAt)
      : instantMs(session.startedAt);

  if (time < lowerBound) {
    throw new Error("A transition cannot precede the session's latest history.");
  }
  return time;
}

function assertProjectionConsistent(session: TrackingSession): void {
  const open = session.segments.filter((segment) => segment.endedAt === null);
  if (ACTIVE.has(session.status)) {
    if (open.length !== 1 || open[0].mode !== session.status) {
      throw new Error("An active session must have exactly one matching open segment.");
    }
    if (!session.currentStateSince) {
      throw new Error("An active session must have currentStateSince.");
    }
  } else if (open.length !== 0) {
    throw new Error("A paused or completed session cannot have an open segment.");
  }
  if (session.status === "completed" && session.endedAt === null) {
    throw new Error("A completed session must have endedAt.");
  }
}

export function startSession(input: {
  id: string;
  nodeId?: string | null;
  title: string;
  mode: TrackingMode;
  at: string;
  focusGroupId?: string | null;
  persistentBackground?: boolean;
  segmentId: string;
}): TrackingSession {
  const at = iso(instantMs(input.at));
  const title = input.title.trim();
  if (!title) throw new Error("A session title cannot be blank.");
  if (input.focusGroupId && input.mode !== "focus") {
    throw new Error("Only Focus sessions can belong to a focus group.");
  }
  if (input.persistentBackground && input.mode !== "background") {
    throw new Error("Persistent tracking is only valid for Background sessions.");
  }

  return {
    id: input.id,
    nodeId: input.nodeId ?? null,
    title,
    status: input.mode,
    startedAt: at,
    endedAt: null,
    currentStateSince: at,
    focusGroupId: input.focusGroupId ?? null,
    persistentBackground: input.persistentBackground ?? false,
    segments: [{
      id: input.segmentId,
      sessionId: input.id,
      mode: input.mode,
      startedAt: at,
      endedAt: null,
    }],
  };
}

export function transitionSession(
  session: TrackingSession,
  transition: TrackingTransition,
  nextSegmentId?: string,
): TrackingSession {
  assertProjectionConsistent(session);
  const time = assertTransitionTime(session, transition.at);
  const at = iso(time);
  const next = {
    ...session,
    segments: session.segments.map((segment) => ({ ...segment })),
  };

  if (transition.action === "pause") {
    if (!ACTIVE.has(session.status)) {
      throw new Error(`Cannot pause a ${session.status} session.`);
    }
    closeOpenSegment(next, at);
    next.status = "paused";
    next.currentStateSince = null;
    next.focusGroupId = null;
  } else if (transition.action === "resume") {
    if (session.status !== "paused") {
      throw new Error(`Cannot resume a ${session.status} session.`);
    }
    openSegment(next, transition.mode, at, nextSegmentId);
    next.status = transition.mode;
    next.currentStateSince = at;
  } else if (transition.action === "set-mode") {
    if (!ACTIVE.has(session.status)) {
      throw new Error(`Cannot change the mode of a ${session.status} session.`);
    }
    if (transition.mode === session.status) {
      throw new Error("Session is already in that mode.");
    }
    closeOpenSegment(next, at);
    openSegment(next, transition.mode, at, nextSegmentId);
    next.status = transition.mode;
    next.currentStateSince = at;
    if (transition.mode !== "focus") next.focusGroupId = null;
  } else {
    if (!ACTIVE.has(session.status) && session.status !== "paused") {
      throw new Error(`Cannot complete a ${session.status} session.`);
    }
    if (ACTIVE.has(session.status)) closeOpenSegment(next, at);
    next.status = "completed";
    next.currentStateSince = null;
    next.endedAt = at;
    next.focusGroupId = null;
  }

  assertProjectionConsistent(next);
  return next;
}

function closeOpenSegment(session: TrackingSession, at: string): void {
  const open = session.segments.filter((segment) => segment.endedAt === null);
  if (open.length !== 1) {
    throw new Error("An active session must have exactly one open segment.");
  }
  if (instantMs(at) < instantMs(open[0].startedAt)) {
    throw new Error("A transition cannot precede the open segment.");
  }
  open[0].endedAt = at;
}

function openSegment(
  session: TrackingSession,
  mode: TrackingMode,
  at: string,
  segmentId?: string,
): void {
  if (!segmentId) {
    throw new Error("A segment ID is required when opening a tracking segment.");
  }
  if (session.segments.some((segment) => segment.endedAt === null)) {
    throw new Error("A session cannot have more than one open segment.");
  }
  session.segments.push({
    id: segmentId,
    sessionId: session.id,
    mode,
    startedAt: at,
    endedAt: null,
  });
}

type Interval = { start: number; end: number };

function mergeIntervals(intervals: Interval[]): Interval[] {
  const ordered = intervals
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Interval[] = [];
  for (const interval of ordered) {
    const previous = merged.at(-1);
    if (!previous || interval.start > previous.end) {
      merged.push({ ...interval });
    } else {
      previous.end = Math.max(previous.end, interval.end);
    }
  }
  return merged;
}

function intervalSeconds(intervals: Interval[]): number {
  return mergeIntervals(intervals).reduce(
    (total, interval) => total + Math.floor((interval.end - interval.start) / 1000),
    0,
  );
}

export function calculateTrackingMetrics(
  segments: readonly TrackingSegment[],
  range: TrackingRange,
): TrackingMetrics {
  const from = instantMs(range.from);
  const to = instantMs(range.to);
  if (to < from) throw new Error("Tracking range end cannot precede its start.");

  const focus: Interval[] = [];
  const background: Interval[] = [];
  const all: Interval[] = [];

  for (const segment of segments) {
    const start = Math.max(from, instantMs(segment.startedAt));
    const end = Math.min(to, segment.endedAt ? instantMs(segment.endedAt) : to);
    if (end <= start) continue;
    const interval = { start, end };
    all.push(interval);
    (segment.mode === "focus" ? focus : background).push(interval);
  }

  const boundary = range.trackingStartedAt
    ? Math.max(from, instantMs(range.trackingStartedAt))
    : to;
  const assignedAfterBoundary = mergeIntervals(all)
    .map((interval) => ({
      start: Math.max(boundary, interval.start),
      end: interval.end,
    }))
    .filter((interval) => interval.end > interval.start);

  const unassigned: Interval[] = [];
  if (to > boundary) {
    let cursor = boundary;
    for (const interval of assignedAfterBoundary) {
      if (interval.start > cursor) {
        unassigned.push({ start: cursor, end: interval.start });
      }
      cursor = Math.max(cursor, interval.end);
    }
    if (cursor < to) unassigned.push({ start: cursor, end: to });
  }

  return {
    focusSeconds: focus.reduce(
      (total, interval) => total + Math.floor((interval.end - interval.start) / 1000),
      0,
    ),
    backgroundSeconds: background.reduce(
      (total, interval) => total + Math.floor((interval.end - interval.start) / 1000),
      0,
    ),
    grossTrackedSeconds: all.reduce(
      (total, interval) => total + Math.floor((interval.end - interval.start) / 1000),
      0,
    ),
    uniqueElapsedSeconds: intervalSeconds(all),
    unassignedSeconds: intervalSeconds(unassigned),
    unassignedIntervals: unassigned.map((interval) => ({
      start: iso(interval.start),
      end: iso(interval.end),
    })),
  };
}
