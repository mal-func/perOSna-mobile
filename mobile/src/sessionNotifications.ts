/**
 * The notifications that follow running sessions: an ongoing one, "Still
 * working?" check-ins and a note when sleep is recorded. Everything is worked
 * out from the sessions each time, so asking twice changes nothing.
 */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import type { TrackingSession } from "@perosna/domain";
import type { SQLiteDatabase } from "expo-sqlite";

import { getInactivityThreshold, listCurrentSessions, reviewLocalSession, transitionLocalSession } from "./db/repository";
import { sleepState } from "./db/sleep";
import { allSessions } from "./db/views";
import { cancelObsoleteReminders } from "./notifications";
import { readSetting, writeSetting } from "./settings";

const ONGOING = "perosna-ongoing";
const CHECKIN = "perosna-checkin-";
/** How many check-ins are queued ahead, so an unanswered one is asked again. */
const AHEAD = 3;
export const SNOOZE_MINUTES = 30;

export interface SessionPlan {
  checkins: Array<{ identifier: string; at: number; body: string; category: string; sessionId: string; nodeId: string | null }>;
  ongoing: { title: string; body: string; category: string; sessionId: string; nodeId: string | null } | null;
}

const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const since = (session: TrackingSession) => session.currentStateSince ?? session.startedAt;
const names = (list: readonly TrackingSession[]) => list.length > 2
  ? `${list[0]!.title} and ${list.length - 1} others` : list.map((item) => item.title).join(" and ");

export function planSessionNotifications(input: {
  sessions: readonly TrackingSession[]; sleepNodeId: string | null; thresholdSeconds: number;
  checkins: boolean; ongoing: boolean; snoozedUntil: number; now: number;
  /** When "Still working" was last answered; it covered everything then running. */
  confirmedAt?: number;
}): SessionPlan {
  const { sessions, sleepNodeId, now } = input;
  const running = sessions.filter((session) => session.status === "focus" || session.status === "background")
    .sort((a, b) => Number(b.status === "focus") - Number(a.status === "focus") || since(b).localeCompare(since(a)));
  // Long-running background work and sleep are never asked about.
  const asked = running.filter((session) => !session.persistentBackground && session.nodeId !== sleepNodeId);
  const checkins: SessionPlan["checkins"] = [];
  if (input.checkins && asked.length) {
    const step = input.thresholdSeconds * 1000;
    const base = (session: TrackingSession) => Math.max(Date.parse(since(session)), Date.parse(session.inactivityReviewedAt ?? "") || 0, input.confirmedAt ?? 0);
    const first = asked.reduce((earliest, session) => base(session) < base(earliest) ? session : earliest);
    let at = base(first) + step;
    if (at <= now) at += (Math.floor((now - at) / step) + 1) * step;
    if (input.snoozedUntil > now) at = input.snoozedUntil;
    for (let index = 0; index < AHEAD; index += 1) {
      checkins.push({ identifier: `${CHECKIN}${index}`, at: at + index * step, body: names(asked),
        // With several, one Pause button could not say which, so the app is opened to choose.
        category: asked.length > 1 ? "perosna-checkin-several" : "perosna-checkin", sessionId: first.id, nodeId: first.nodeId });
    }
  }
  const main = running[0];
  let ongoing: SessionPlan["ongoing"] = null;
  if (input.ongoing && main) {
    const sleeping = running.length === 1 && main.nodeId === sleepNodeId;
    ongoing = {
      title: sleeping ? "Sleeping" : running.length === 1 ? main.title : `${running.length} sessions running`,
      body: sleeping ? `Since ${clock(main.startedAt)}. Tap "I'm awake" when you wake.`
        : running.length === 1 ? `${main.status === "focus" ? "In focus" : "In background"} since ${clock(since(main))}` : names(running),
      category: sleeping ? "perosna-sleeping" : running.length === 1 ? "perosna-running" : "perosna-several",
      sessionId: main.id, nodeId: running.length === 1 ? main.nodeId : null,
    };
  }
  return { checkins, ongoing };
}

async function prepare(): Promise<void> {
  const button = (identifier: string, buttonTitle: string) => ({ identifier, buttonTitle, options: { opensAppToForeground: true } });
  for (const [category, buttons] of [
    ["perosna-running", [button("pause", "Pause")]],
    ["perosna-sleeping", [button("awake", "I'm awake")]],
    ["perosna-checkin", [button("still", "Still working"), button("pause", "Pause"), button("later", `Ask in ${SNOOZE_MINUTES} min`)]],
    ["perosna-checkin-several", [button("still", "Still working"), button("later", `Ask in ${SNOOZE_MINUTES} min`)]],
  ] as const) {
    await Notifications.setNotificationCategoryAsync(category, [...buttons]).catch(() => undefined);
  }
  if (Platform.OS !== "android") return;
  const hidden = Notifications.AndroidNotificationVisibility?.PRIVATE;
  await Notifications.setNotificationChannelAsync("perosna-running", { name: "Running now", importance: Notifications.AndroidImportance.LOW, lockscreenVisibility: hidden });
  await Notifications.setNotificationChannelAsync("perosna-checkins", { name: "Still working? check-ins", importance: Notifications.AndroidImportance.HIGH, lockscreenVisibility: hidden });
  await Notifications.setNotificationChannelAsync("perosna-sleep", { name: "Sleep", importance: Notifications.AndroidImportance.DEFAULT, lockscreenVisibility: hidden });
}

const channel = (id: string) => Platform.OS === "android" ? id : undefined;

async function apply(db: SQLiteDatabase): Promise<void> {
  // A delete or completion made just now must not leave its reminder behind.
  await cancelObsoleteReminders(db);
  const sessions = await listCurrentSessions(db);
  const sleep = await sleepState(db);
  const granted = (await Notifications.getPermissionsAsync()).granted;
  if (granted) await prepare();

  // One note per sleep, however it was ended: in the app, from the notification or by correction.
  const slept = readSetting("sleeping");
  if (sleep.active) writeSetting("sleeping", sleep.active.id);
  else if (slept) {
    const done = (await allSessions(db)).find((session) => session.id === slept && session.status === "completed");
    if (granted && done?.endedAt) {
      const minutes = Math.round(done.segments.reduce((sum, item) => sum + (Date.parse(item.endedAt ?? done.endedAt!) - Date.parse(item.startedAt)), 0) / 60_000);
      await Notifications.scheduleNotificationAsync({
        identifier: "perosna-sleep",
        content: { title: "Sleep recorded", body: `${Math.floor(minutes / 60)}h ${minutes % 60}m, ${clock(done.startedAt)} to ${clock(done.endedAt)}`, data: { kind: "sleep", nodeId: done.nodeId } },
        trigger: channel("perosna-sleep") ? { channelId: "perosna-sleep" } : null,
      });
    }
    writeSetting("sleeping", "");
  }
  if (!granted) return;

  const plan = planSessionNotifications({
    sessions, sleepNodeId: sleep.active?.nodeId ?? sleep.last?.nodeId ?? null,
    thresholdSeconds: await getInactivityThreshold(db),
    checkins: readSetting("checkins") !== "off", ongoing: readSetting("ongoing") !== "off",
    snoozedUntil: Number(readSetting("checkin_snooze")) || 0, confirmedAt: Number(readSetting("checkin_confirmed")) || 0, now: Date.now(),
  });
  const wanted = new Set(plan.checkins.map((item) => item.identifier));
  for (const held of await Notifications.getAllScheduledNotificationsAsync()) {
    if (held.identifier.startsWith(CHECKIN) && !wanted.has(held.identifier)) await Notifications.cancelScheduledNotificationAsync(held.identifier);
  }
  // A question already on screen is withdrawn once there is nothing left to ask about.
  if (!plan.checkins.length) {
    for (const shown of await Notifications.getPresentedNotificationsAsync().catch(() => [])) {
      if (shown.request.identifier.startsWith(CHECKIN)) await Notifications.dismissNotificationAsync(shown.request.identifier).catch(() => undefined);
    }
  }
  for (const item of plan.checkins) {
    await Notifications.scheduleNotificationAsync({
      identifier: item.identifier,
      content: { title: "Still working?", body: item.body, sound: "default", categoryIdentifier: item.category,
        data: { kind: "checkin", sessionId: item.sessionId, nodeId: item.nodeId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(item.at), channelId: channel("perosna-checkins") },
    });
  }
  if (!plan.ongoing) {
    await Notifications.dismissNotificationAsync(ONGOING).catch(() => undefined);
    return;
  }
  await Notifications.scheduleNotificationAsync({
    identifier: ONGOING,
    content: { title: plan.ongoing.title, body: plan.ongoing.body, sticky: true, autoDismiss: false, categoryIdentifier: plan.ongoing.category,
      data: { kind: "ongoing", sessionId: plan.ongoing.sessionId, nodeId: plan.ongoing.nodeId } },
    trigger: channel("perosna-running") ? { channelId: "perosna-running" } : null,
  });
}

let queue: Promise<void> = Promise.resolve();
/** Brings the phone's notifications in line with what is running. Never fails the app. */
export function syncSessionNotifications(db: SQLiteDatabase): Promise<void> {
  queue = queue.then(() => apply(db)).catch(() => undefined);
  return queue;
}

/** Carries out a button on a check-in, ongoing or sleep notification. */
export async function answerSessionNotification(db: SQLiteDatabase, action: string, sessionId: string, now = Date.now()): Promise<void> {
  const session = (await listCurrentSessions(db)).find((item) => item.id === sessionId);
  const at = new Date(now).toISOString();
  if (action === "later") {
    writeSetting("checkin_snooze", String(now + SNOOZE_MINUTES * 60_000));
  } else if (action === "still") {
    writeSetting("checkin_snooze", "0");
    writeSetting("checkin_confirmed", String(now));
    const threshold = await getInactivityThreshold(db);
    // Every session the question covered is confirmed; one not yet due needs no record.
    for (const item of await listCurrentSessions(db)) {
      if (item.inactivityReviewRecommended) await reviewLocalSession(db, item.id, at, threshold).catch(() => undefined);
    }
  } else if (session && action === "pause" && session.status !== "paused") {
    await transitionLocalSession(db, session.id, { action: "pause", at });
  } else if (session && action === "awake") {
    await transitionLocalSession(db, session.id, { action: "complete", at });
  }
  await syncSessionNotifications(db);
}
