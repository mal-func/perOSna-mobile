export const ACTIVE_MODES = ["focus", "background"] as const;

export type TrackingMode = (typeof ACTIVE_MODES)[number];
export type TrackingStatus = TrackingMode | "paused" | "completed";

export interface TrackingSegment {
  id: string;
  sessionId: string;
  mode: TrackingMode;
  startedAt: string;
  endedAt: string | null;
}

export interface TrackingSession {
  id: string;
  nodeId: string | null;
  title: string;
  status: TrackingStatus;
  startedAt: string;
  endedAt: string | null;
  currentStateSince: string | null;
  focusGroupId: string | null;
  persistentBackground: boolean;
  inactivityReviewedAt?: string | null;
  inactivityReviewRecommended?: boolean;
  segments: TrackingSegment[];
}

export type TrackingTransition =
  | { action: "pause"; at: string }
  | { action: "resume"; at: string; mode: TrackingMode }
  | { action: "set-mode"; at: string; mode: TrackingMode }
  | { action: "complete" | "stop"; at: string };

export interface TrackingMetrics {
  focusSeconds: number;
  backgroundSeconds: number;
  grossTrackedSeconds: number;
  uniqueElapsedSeconds: number;
  unassignedSeconds: number;
  unassignedIntervals: Array<{ start: string; end: string }>;
}

export interface TrackingRange {
  from: string;
  to: string;
  trackingStartedAt: string | null;
}

export interface HistoricalSegmentInput {
  mode: TrackingMode;
  startedAt: string;
  endedAt: string;
}

export interface TrackingCorrection {
  id: string;
  sessionId: string;
  reason: string;
  segments: HistoricalSegmentInput[];
  correctedAt: string;
}
export interface TrackingFocusGroup {
  id: string;
  title: string | null;
  status: 'open' | 'closed';
  startedAt: string;
  endedAt: string | null;
  sessionIds: string[];
}