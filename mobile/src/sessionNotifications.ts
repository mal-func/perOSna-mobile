/**
 * The notifications that follow running sessions: an ongoing one, a "Still
 * working?" question for whatever is in Focus and a note when sleep is recorded.
 * A question left unanswered moves the work to Background at its deadline. The
 * app may be closed at that moment, so the move is written at the next sync,
 * dated to the deadline.
 */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import type { TrackingSession } from "@perosna/domain";
import type { SQLiteDatabase } from "expo-sqlite";

import { getInactivityThreshold, listCurrentSessions, transitionLocalSession } from "./db/repository";
import { sleepState } from "./db/sleep";
import { allSessions } from "./db/views";
import { cancelObsoleteReminders } from "./notifications";
import { readSetting, writeSetting } from "./settings";
import { notifyChanged } from "./changes";

const ONGOING = "perosna-ongoing";
const CHECKIN = "perosna-checkin-";
const ASK = `${CHECKIN}ask`;
const MOVED = `${CHECKIN}moved`;
const CHECKIN_CHANNEL = "perosna-checkins-v2";
/** How long the question waits for a "yes". */
export const ANSWER_MINUTES = 15;

export interface Question {
  /** Changes whenever the thing asked about does, which withdraws the question. */
  key: string; sessionId: string; nodeId: string | null; title: string; askAt: number; deadline: number;
}
export interface SessionPlan {
  question: Question | null;
  notices: Array<{ identifier: string; at: number; title: string; body: string; category: string | null; sessionId: string; nodeId: string | null }>;
  ongoing: { title: string; body: string; category: string; sessionId: string; nodeId: string | null } | null;
}

const clock = (at: string | number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const since = (session: TrackingSession) => session.currentStateSince ?? session.startedAt;
const names = (list: readonly TrackingSession[]) => list.length > 2
  ? `${list[0]!.title} and ${list.length - 1} others` : list.map((item) => item.title).join(" and ");

export function planSessionNotifications(input: {
  sessions: readonly TrackingSession[]; sleepNodeId: string | null; thresholdSeconds: number;
  checkins: boolean; ongoing: boolean; now: number;
  /** When "Yes" was last answered. */
  confirmedAt?: number;
  /** The question already asked or queued, so asking again never moves its deadline. */
  pending?: Question | null;
}): SessionPlan {
  const { sessions, sleepNodeId, now } = input;
  const running = sessions.filter((session) => session.status === "focus" || session.status === "background")
    .sort((a, b) => Number(b.status === "focus") - Number(a.status === "focus") || since(b).localeCompare(since(a)));
  // Only Focus is asked about: background work and sleep have nothing to move to.
  const focus = running.find((session) => session.status === "focus" && session.nodeId !== sleepNodeId);
  let question: Question | null = null;
  const notices: SessionPlan["notices"] = [];
  if (input.checkins && focus) {
    const step = input.thresholdSeconds * 1000;
    const base = Math.max(Date.parse(since(focus)), Date.parse(focus.inactivityReviewedAt ?? "") || 0, input.confirmedAt ?? 0);
    const key = `${focus.id}:${base}:${step}`;
    const askAt = input.pending?.key === key ? input.pending.askAt : Math.max(base + step, now + 5000);
    question = { key, sessionId: focus.id, nodeId: focus.nodeId, title: focus.title, askAt, deadline: askAt + ANSWER_MINUTES * 60_000 };
    const about = { sessionId: focus.id, nodeId: focus.nodeId };
    if (askAt > now) notices.push({ ...about, identifier: ASK, at: askAt, category: "perosna-question",
      title: `Still working on ${focus.title}?`, body: `Tap Yes to stay in Focus. No answer by ${clock(question.deadline)} moves it to Background.` });
    if (question.deadline > now) notices.push({ ...about, identifier: MOVED, at: question.deadline, category: null,
      title: `${focus.title} moved to Background`, body: `Nobody answered, so Focus ended at ${clock(question.deadline)}.` });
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
  return { question, notices, ongoing };
}

export function readQuestion(): Question | null {
  try { return JSON.parse(readSetting("checkin_pending") || "null") as Question | null; } catch { return null; }
}
const writeQuestion = (question: Question | null) => writeSetting("checkin_pending", question ? JSON.stringify(question) : "");

/** Moves unanswered Focus to Background, dated to the deadline. True when it did. */
export async function settleQuestion(db: SQLiteDatabase, now = Date.now()): Promise<boolean> {
  const question = readQuestion();
  if (!question || now < question.deadline) return false;
  writeQuestion(null);
  const session = (await listCurrentSessions(db)).find((item) => item.id === question.sessionId);
  // Anything done to it since it was asked counts as an answer.
  if (!session || session.status !== "focus" || Date.parse(since(session)) > question.askAt
    || (Number(readSetting("checkin_confirmed")) || 0) >= question.askAt) return false;
  await transitionLocalSession(db, session.id, { action: "set-mode", mode: "background", at: new Date(question.deadline).toISOString() });
  return true;
}

async function prepare(): Promise<void> {
  const button = (identifier: string, buttonTitle: string) => ({ identifier, buttonTitle, options: { opensAppToForeground: true } });
  for (const [category, buttons] of [
    ["perosna-running", [button("pause", "Pause")]],
    ["perosna-sleeping", [button("awake", "I'm awake")]],
    ["perosna-question", [button("still", "Yes, keep in Focus"), button("background", "Move to Background")]],
  ] as const) {
    await Notifications.setNotificationCategoryAsync(category, [...buttons]).catch(() => undefined);
  }
  if (Platform.OS !== "android") return;
  const hidden = Notifications.AndroidNotificationVisibility?.PRIVATE;
  await Notifications.setNotificationChannelAsync("perosna-running", { name: "Running now", importance: Notifications.AndroidImportance.LOW, lockscreenVisibility: hidden });
  await Notifications.setNotificationChannelAsync(CHECKIN_CHANNEL, { name: "Still working? questions", importance: Notifications.AndroidImportance.MAX, lockscreenVisibility: hidden });
  await Notifications.deleteNotificationChannelAsync?.("perosna-checkins")?.catch(() => undefined);
  await Notifications.setNotificationChannelAsync("perosna-sleep", { name: "Sleep", importance: Notifications.AndroidImportance.DEFAULT, lockscreenVisibility: hidden });
}

const channel = (id: string) => Platform.OS === "android" ? id : undefined;

async function apply(db: SQLiteDatabase): Promise<void> {
  // A delete or completion made just now must not leave its reminder behind.
  await cancelObsoleteReminders(db);
  const readable = (await Notifications.getPermissionsAsync()).granted
    && (Platform.OS !== "android" || (await Notifications.getNotificationChannelAsync(CHECKIN_CHANNEL))?.importance !== Notifications.AndroidImportance.NONE);
  // A question that could not have been seen never moves anything.
  if (!readable || readSetting("checkins") === "off") writeQuestion(null);
  else if (await settleQuestion(db)) notifyChanged();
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
    checkins: readable && readSetting("checkins") !== "off", ongoing: readSetting("ongoing") !== "off",
    confirmedAt: Number(readSetting("checkin_confirmed")) || 0, pending: readQuestion(), now: Date.now(),
  });
  const changed = plan.question?.key !== readQuestion()?.key;
  writeQuestion(plan.question);
  const wanted = new Set(plan.notices.map((item) => item.identifier));
  for (const held of await Notifications.getAllScheduledNotificationsAsync()) {
    if (held.identifier.startsWith(CHECKIN) && !wanted.has(held.identifier)) await Notifications.cancelScheduledNotificationAsync(held.identifier);
  }
  // A question on screen is withdrawn once it no longer applies. The "moved" note stays to be read.
  if (changed) await Notifications.dismissNotificationAsync(ASK).catch(() => undefined);
  for (const item of plan.notices) {
    await Notifications.scheduleNotificationAsync({
      identifier: item.identifier,
      content: { title: item.title, body: item.body, sound: "default", ...(item.category ? { categoryIdentifier: item.category } : null),
        data: { kind: "checkin", sessionId: item.sessionId, nodeId: item.nodeId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(item.at), channelId: channel(CHECKIN_CHANNEL) },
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

/** Carries out a button on the question, ongoing or sleep notification. */
export async function answerSessionNotification(db: SQLiteDatabase, action: string, sessionId: string, now = Date.now()): Promise<void> {
  const open = await listCurrentSessions(db);
  const session = open.find((item) => item.id === sessionId);
  const at = new Date(now).toISOString();
  if (action === "still") {
    writeSetting("checkin_confirmed", String(now));
    writeQuestion(null);
    // A late yes brings it back, unless something else has taken Focus meanwhile.
    if (session?.status === "background" && !open.some((item) => item.status === "focus")) {
      await transitionLocalSession(db, session.id, { action: "set-mode", mode: "focus", at });
    }
  } else if (session && action === "background" && session.status === "focus") {
    writeQuestion(null);
    await transitionLocalSession(db, session.id, { action: "set-mode", mode: "background", at });
  } else if (session && action === "pause" && session.status !== "paused") {
    await transitionLocalSession(db, session.id, { action: "pause", at });
  } else if (session && action === "awake") {
    await transitionLocalSession(db, session.id, { action: "complete", at });
  }
  await syncSessionNotifications(db);
}
