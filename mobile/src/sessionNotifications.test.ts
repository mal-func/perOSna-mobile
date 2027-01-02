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
  planSessionNotifications({ sessions, sleepNodeId: "sleep", thresholdSeconds: 3600, checkins: true, ongoing: true, now: start + 10_000, ...over });

describe("session notifications", () => {
  it("asks about Focus once and says what silence does", () => {
    const first = plan([session("Draft")]);
    expect(first.question).toMatchObject({ askAt: start + hour, deadline: start + hour + 15 * 60_000 });
    expect(first.notices.map((item) => [item.identifier, item.at])).toEqual(
      [["perosna-checkin-ask", start + hour], ["perosna-checkin-moved", start + hour + 15 * 60_000]]);
    expect(first.notices[0]!.body).toContain("moves it to Background");
  });

  it("keeps the deadline while a question waits, and restarts after a yes", () => {
    const first = plan([session("Draft")]);
    const waiting = plan([session("Draft")], { now: start + 1.1 * hour, pending: first.question });
    expect(waiting.question).toEqual(first.question);
    // Already asked: it is not asked twice.
    expect(waiting.notices.map((item) => item.identifier)).toEqual(["perosna-checkin-moved"]);
    expect(plan([session("Draft")], { now: start + 1.2 * hour, confirmedAt: start + 1.2 * hour, pending: first.question }).question!.askAt)
      .toBe(start + 2.2 * hour);
    // With nothing queued, an overdue question is asked now, never settled unseen.
    expect(plan([session("Draft")], { now: start + 5 * hour }).question!.askAt).toBe(start + 5 * hour + 5000);
  });

  it("asks nothing about background work, sleep, pauses or when turned off", () => {
    for (const over of [{ status: "paused" }, { status: "background" }] as const) expect(plan([session("a", over)]).question).toBeNull();
    expect(plan([session("sleep")]).question).toBeNull();
    expect(plan([session("a")], { checkins: false, ongoing: false })).toEqual({ question: null, notices: [], ongoing: null });
  });

  it("summarises several sessions in one ongoing notification", () => {
    const several = plan([session("Music", { status: "background" }), session("Draft")]);
    expect(several.ongoing).toMatchObject({ title: "2 sessions running", body: "Draft and Music", category: "perosna-several" });
    expect(plan([session("sleep", { status: "background" })]).ongoing).toMatchObject({ title: "Sleeping", category: "perosna-sleeping" });
  });
});
