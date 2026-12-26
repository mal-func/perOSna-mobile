export type TimelineMode = "focus" | "background";
export type TimelineSessionStatus = TimelineMode | "paused" | "completed";

export interface TimelineRange {
  from: string;
  to: string;
  asOf: string;
  timezone: string;
}

export interface TimelineSegment {
  id: string;
  sessionId: string;
  mode: TimelineMode;
  startedAt: string;
  endedAt: string | null;
}

export interface TimelineSession {
  id: string;
  nodeId: string | null;
  title: string;
  status: TimelineSessionStatus;
}

export interface TimelineNode {
  id: string;
  nodeType: string;
  title: string;
}

export interface TimelineRelationship {
  sourceId: string;
  targetId: string;
  type: string;
}

export interface TimelineEvent {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  nodeId: string | null;
  sessionId: string | null;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

export interface ActualTimelineInterval {
  id: string;
  sessionId: string;
  nodeId: string;
  nodeTitle: string;
  nodeType: string | null;
  mode: TimelineMode;
  startedAt: string;
  endedAt: string;
  originalStartedAt: string;
  originalEndedAt: string;
  isOpen: boolean;
}

export interface TimelineGap {
  startedAt: string;
  endedAt: string;
}

export interface PausedTimelineInterval extends TimelineGap {
  sessionId: string;
  isOpen?: boolean;
}

export interface ActualTimeline {
  from: string;
  to: string;
  asOf: string;
  timezone: string;
  intervals: ActualTimelineInterval[];
  pausedIntervals: PausedTimelineInterval[];
  unassignedIntervals: TimelineGap[];
  events: TimelineEvent[];
}

export interface ActualTimelineInput {
  range: TimelineRange;
  sessions: readonly TimelineSession[];
  segments: readonly TimelineSegment[];
  nodes: readonly TimelineNode[];
  trackingStartedAt: string | null;
  events?: readonly TimelineEvent[];
}

export interface PlanningTimelineRecord {
  id: string;
  nodeId: string | null;
  itemType: "schedule" | "occurrence";
  title: string;
  status: string;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
  deadlineAt: string | null;
  timezone: string;
}
export interface PlanningTimelineInput {
  range: TimelineRange;
  items: readonly PlanningTimelineRecord[];
  nodes: readonly TimelineNode[];
  scopeNodeId?: string | null;
  relationships?: readonly TimelineRelationship[];
  includeUnscheduled?: boolean;
}
export interface PlanningTimeline {
  from: string;
  to: string;
  items: PlanningTimelineRecord[];
  unscheduled: TimelineNode[];
}
