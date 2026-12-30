import { describe, expect, it, vi } from "vitest";
import type { TrackingSession } from "@perosna/domain";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "x", getRandomBytes: (size: number) => new Uint8Array(size) }));
vi.mock("expo-notifications", () => ({}));
vi.mock("expo-secure-store", () => ({ getItem: () => null, setItem: () => undefined }));

import { planSessionNotifications } from "./sessionNotifications";

const hour = 3_600_000;
const start = Date.parse("2026-12-30T09:00:00Z");
const session = (id: string, over: Partial<TrackingSession> = {}): TrackingSession => ({
  id, nodeId: id, title: id, status: "focus", startedAt: new Date(start).toISOString(), endedAt: null,
  currentStateSince: new Date(start).toISOString(), focusGroupId: null, persistentBackground: false, segments: [], ...over,
});
const plan = (sessions: TrackingSession[], over: Partial<Parameters<typeof planSessionNotifications>[0]> = {}) =>
  planSessionNotifications({ sessions, sleepNodeId: "sleep", thresholdSeconds: 3600, checkins: true, ongoing: true, snoozedUntil: 0, now: start + 10_000, ...over });

describe("session notifications", () => {
  it("asks every interval, with fixed identifiers so nothing is duplicated", () => {
    expect(plan([session("Draft")]).checkins.map((item) => [item.identifier, item.at])).toEqual(
      [1, 2, 3].map((n) => [`perosna-checkin-${n - 1}`, start + n * hour]));
    // A missed one is not sent late in a burst: the next slot is used.
    expect(plan([session("Draft")], { now: start + 2.5 * hour }).checkins[0]!.at).toBe(start + 3 * hour);
  });

  it("restarts the wait after a confirmation and honours a snooze", () => {
    const confirmed = session("Draft", { inactivityReviewedAt: new Date(start + 1.2 * hour).toISOString() });
    expect(plan([confirmed], { now: start + 1.3 * hour }).checkins[0]!.at).toBe(start + 2.2 * hour);
    expect(plan([session("Draft")], { snoozedUntil: start + 0.5 * hour }).checkins[0]!.at).toBe(start + 0.5 * hour);
  });

  it("stops with nothing eligible: paused, long-running, sleep or turned off", () => {
    expect(plan([session("a", { status: "paused" })])).toEqual({ checkins: [], ongoing: null });
    expect(plan([session("a", { status: "background", persistentBackground: true })]).checkins).toEqual([]);
    expect(plan([session("sleep", { status: "background" })]).checkins).toEqual([]);
    expect(plan([session("a")], { checkins: false, ongoing: false })).toEqual({ checkins: [], ongoing: null });
  });

  it("summarises several sessions in one ongoing notification", () => {
    const several = plan([session("Music", { status: "background" }), session("Draft")]);
    expect(several.ongoing).toMatchObject({ title: "2 sessions running", body: "Draft and Music", category: "perosna-several" });
    expect(several.checkins).toHaveLength(3);
    expect(plan([session("sleep", { status: "background" })]).ongoing).toMatchObject({ title: "Sleeping", category: "perosna-sleeping" });
  });
});
