import { describe, expect, it } from "vitest";
import {
  acknowledgeInactivityReview,
  applyHistoricalCorrection,
  calculateTrackingMetrics,
  effectiveTrackingSegments,
  isInactivityReviewRecommended,
  startSession,
  transitionSession,
} from "./engine";
import type { TrackingSegment } from "./types";

const start = "2026-12-07T09:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(start) + minutes * 60_000).toISOString();

function makeSession() {
  return startSession({
    id: "session-1",
    nodeId: "node-1",
    title: "Coding",
    mode: "focus",
    at: start,
    segmentId: "segment-1",
    focusGroupId: "group-1",
  });
}

describe("tracking state machine", () => {
  it("starts independent sessions without imposing a user-wide active-session lock", () => {
    const first = makeSession();
    const second = startSession({
      id: "session-2",
      title: "Reading",
      mode: "focus",
      at: start,
      segmentId: "segment-2",
    });
    expect(first.status).toBe("focus");
    expect(second.status).toBe("focus");
  });

  it("closes and reopens segments on pause and resume", () => {
    const paused = transitionSession(makeSession(), { action: "pause", at: at(10) });
    expect(paused.status).toBe("paused");
    expect(paused.segments[0].endedAt).toBe(at(10));

    const resumed = transitionSession(
      paused,
      { action: "resume", mode: "background", at: at(20) },
      "segment-2",
    );
    expect(resumed.status).toBe("background");
    expect(resumed.segments).toHaveLength(2);
    expect(resumed.segments[1].startedAt).toBe(at(20));
    expect(resumed.focusGroupId).toBeNull();
  });

  it("changes modes at a shared transition boundary", () => {
    const background = transitionSession(
      makeSession(),
      { action: "set-mode", mode: "background", at: at(15) },
      "segment-2",
    );
    expect(background.segments[0].endedAt).toBe(at(15));
    expect(background.segments[1].startedAt).toBe(at(15));
    expect(background.status).toBe("background");
  });

  it("completes active and paused sessions without leaving open segments", () => {
    const completed = transitionSession(makeSession(), { action: "complete", at: at(30) });
    expect(completed.status).toBe("completed");
    expect(completed.endedAt).toBe(at(30));
    expect(completed.segments[0].endedAt).toBe(at(30));

    const paused = transitionSession(makeSession(), { action: "pause", at: at(10) });
    const completedPaused = transitionSession(paused, { action: "complete", at: at(30) });
    expect(completedPaused.status).toBe("completed");
    expect(completedPaused.segments[0].endedAt).toBe(at(10));
  });

  it("rejects illegal and non-monotonic transitions", () => {
    const paused = transitionSession(makeSession(), { action: "pause", at: at(10) });
    expect(() =>
      transitionSession(paused, { action: "pause", at: at(11) }),
    ).toThrow(/Cannot pause/);
    expect(() =>
      transitionSession(makeSession(), { action: "set-mode", mode: "focus", at: at(11) }),
    ).toThrow(/already in that mode/);
    expect(() =>
      transitionSession(makeSession(), { action: "pause", at: at(-1) }),
    ).toThrow(/precede/);
  });


  it("flags inactivity for ordinary sessions but exempts persistent background sessions", () => {
    const ordinary = makeSession();
    expect(isInactivityReviewRecommended(ordinary, at(60), 3600)).toBe(true);
    const reviewed = acknowledgeInactivityReview(ordinary, at(60), 3600);
    expect(isInactivityReviewRecommended(reviewed, at(90), 3600)).toBe(false);
    // Confirming restarts the wait; it does not end the checks.
    expect(isInactivityReviewRecommended(reviewed, at(120), 3600)).toBe(true);
    const persistent = startSession({ id: "persistent", title: "Music", mode: "background", at: start, segmentId: "persistent-segment", persistentBackground: true });
    expect(isInactivityReviewRecommended(persistent, at(240), 3600)).toBe(false);
    expect(() => acknowledgeInactivityReview(persistent, at(240), 3600)).toThrow(/exempt/);
  });

  it("applies historical corrections as overlays without rewriting source segments", () => {
    const original = makeSession();
    const first = applyHistoricalCorrection(original, [{ mode: "focus", startedAt: at(0), endedAt: at(12) }], "Timer was left running", at(60), "correction-1");
    expect(first.session.status).toBe("paused");
    expect(first.session.segments[0].endedAt).toBe(at(60));
    expect(effectiveTrackingSegments(first.session, [first.correction])[0].endedAt).toBe(at(12));
    const second = applyHistoricalCorrection(first.session, [{ mode: "focus", startedAt: at(0), endedAt: at(8) }], "Second correction", at(70), "correction-2");
    expect(effectiveTrackingSegments(second.session, [first.correction, second.correction])[0].endedAt).toBe(at(8));
    expect(first.session.segments[0].endedAt).toBe(at(60));
  });

  it("rejects overlapping or future correction segments", () => {
    expect(() => applyHistoricalCorrection(makeSession(), [{ mode: "focus", startedAt: at(0), endedAt: at(20) }, { mode: "background", startedAt: at(15), endedAt: at(25) }], "Invalid overlap", at(30), "bad-1")).toThrow(/non-overlapping/);
    expect(() => applyHistoricalCorrection(makeSession(), [{ mode: "focus", startedAt: at(0), endedAt: at(40) }], "Future segment", at(30), "bad-2")).toThrow(/beyond/);
  });

  it("allows focus-group membership only for Focus sessions", () => {
    expect(() => startSession({
      id: "bad-group",
      title: "Background",
      mode: "background",
      at: start,
      segmentId: "bad-segment",
      focusGroupId: "group-1",
    })).toThrow(/Only Focus sessions/);
  });

  it("requires explicit timezone offsets", () => {
    expect(() =>
      startSession({
        id: "s",
        title: "No offset",
        mode: "focus",
        at: "2026-12-07T09:00:00",
        segmentId: "seg",
      }),
    ).toThrow(/UTC offset/);
  });
});

describe("tracking metrics", () => {
  const segments: TrackingSegment[] = [
    { id: "a", sessionId: "a", mode: "focus", startedAt: at(0), endedAt: at(30) },
    { id: "b", sessionId: "b", mode: "focus", startedAt: at(10), endedAt: at(40) },
    { id: "c", sessionId: "c", mode: "background", startedAt: at(20), endedAt: at(50) },
  ];

  it("separates gross concurrent duration from unique elapsed time", () => {
    const metrics = calculateTrackingMetrics(segments, {
      from: at(0),
      to: at(60),
      trackingStartedAt: at(0),
    });
    expect(metrics.focusSeconds).toBe(60 * 60);
    expect(metrics.backgroundSeconds).toBe(30 * 60);
    expect(metrics.grossTrackedSeconds).toBe(90 * 60);
    expect(metrics.uniqueElapsedSeconds).toBe(50 * 60);
    expect(metrics.unassignedSeconds).toBe(10 * 60);
  });

  it("calculates unassigned time as uncovered elapsed time after tracking begins", () => {
    const metrics = calculateTrackingMetrics(segments, {
      from: at(-10),
      to: at(60),
      trackingStartedAt: at(0),
    });
    expect(metrics.unassignedIntervals).toEqual([
      { start: at(50), end: at(60) },
    ]);
    expect(metrics.unassignedSeconds).toBe(10 * 60);
  });

  it("does not invent unassigned time before tracking has begun", () => {
    const metrics = calculateTrackingMetrics(segments, {
      from: at(-10),
      to: at(60),
      trackingStartedAt: null,
    });
    expect(metrics.unassignedSeconds).toBe(0);
  });

  it("clips open segments at the requested range end", () => {
    const metrics = calculateTrackingMetrics(
      [{ id: "open", sessionId: "open", mode: "focus", startedAt: at(5), endedAt: null }],
      { from: at(0), to: at(25), trackingStartedAt: at(0) },
    );
    expect(metrics.focusSeconds).toBe(20 * 60);
    expect(metrics.unassignedSeconds).toBe(5 * 60);
  });
});
