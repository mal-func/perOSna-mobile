import { Platform } from "react-native";
import { randomUUID } from "expo-crypto";
import * as Notifications from "expo-notifications";
import type { SQLiteDatabase } from "expo-sqlite";
import type { TaskOccurrence } from "@perosna/domain";

import { withLocalTransaction } from "./db/repository";

function uuid(): string {
  return randomUUID();
}

export const REMINDER_CATEGORY = "perosna-reminder";

// Scheduling is one at a time, so a permission dialog or a resume cannot schedule or cancel halfway through another.
let turn: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = turn.then(work, work);
  turn = next.catch(() => undefined);
  return next;
}

/** Asks for permission if needed. True when notifications may be shown. */
export async function askToNotify(): Promise<boolean> {
  try {
    await ensureReminderChannel();
    return (await Notifications.getPermissionsAsync()).granted || (await Notifications.requestPermissionsAsync()).granted;
  } catch { return false; }
}

async function ensureReminderChannel(): Promise<void> {
  // Buttons on the notification itself. Both open the app, which carries them out.
  // Without them the reminder is still worth delivering.
  try {
    await Notifications.setNotificationCategoryAsync(REMINDER_CATEGORY, [
      { identifier: "start", buttonTitle: "Start", options: { opensAppToForeground: true } },
      { identifier: "snooze", buttonTitle: "Snooze 10 min", options: { opensAppToForeground: true } },
      { identifier: "reschedule", buttonTitle: "Reschedule", options: { opensAppToForeground: true } },
    ]);
  } catch { /* no buttons */ }
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("perosna-reminders", {
    name: "PerOSna reminders",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility?.PRIVATE,
  });
}

async function scheduledNotificationIds(): Promise<Set<string>> {
  const notifications = await Notifications.getAllScheduledNotificationsAsync();
  return new Set(notifications.map((notification) => notification.identifier));
}

async function cancelIfScheduled(identifier: string): Promise<void> {
  const scheduled = await scheduledNotificationIds();
  if (scheduled.has(identifier)) {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  }
}

async function recordReminderEvent(
  db: SQLiteDatabase,
  input: { reminderId: string; occurrenceId: string | null; eventType: string; status: string; metadata?: Record<string, unknown> },
): Promise<void> {
  const timestamp = new Date().toISOString();
  const payload = { reminderId: input.reminderId, occurrenceId: input.occurrenceId, status: input.status, ...input.metadata };
  await withLocalTransaction(db, async () => {
    await db.runAsync(
      "INSERT INTO domain_events (id, event_type, entity_type, entity_id, occurrence_id, occurred_at, recorded_at, metadata_json) VALUES (?, ?, 'reminder', ?, ?, ?, ?, ?)",
      uuid(), input.eventType, input.reminderId, input.occurrenceId, timestamp, timestamp, JSON.stringify(payload),
    );
    await db.runAsync(
      "INSERT INTO change_log (id, entity_type, entity_id, operation, payload_json, created_at, sync_status) VALUES (?, 'reminder', ?, 'transition', ?, ?, 'pending')",
      uuid(), input.reminderId, JSON.stringify(payload), timestamp,
    );
  });
}

export const scheduleOccurrenceReminder = (...args: Parameters<typeof scheduleOccurrenceReminderNow>) => exclusive(() => scheduleOccurrenceReminderNow(...args));
async function scheduleOccurrenceReminderNow(
  db: SQLiteDatabase,
  occurrence: TaskOccurrence,
  title: string,
  fireAt: string,
): Promise<"scheduled" | "permission_denied" | "failed"> {
  const fireDate = new Date(fireAt);
  if (!Number.isFinite(fireDate.getTime()) || fireDate.getTime() <= Date.now()) {
    throw new Error("Reminder time must be in the future.");
  }

  const key = `occurrence:${occurrence.id}`;
  const previous = await db.getFirstAsync<{ id: string; delivery_channel: string }>(
    "SELECT id, delivery_channel FROM reminders WHERE idempotency_key = ?",
    key,
  );
  if (previous?.delivery_channel.startsWith("expo:")) {
    await cancelIfScheduled(previous.delivery_channel.slice(5));
  }

  // Persist reminder intent before asking the OS to deliver it. Permission
  // denial or a native scheduler error must not erase the user's local plan.
  const reminderId = previous?.id ?? uuid();
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (previous) {
      await db.runAsync(
        "UPDATE reminders SET fire_at = ?, snoozed_until = NULL, status = 'scheduled', delivery_channel = 'local_notification', delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?",
        fireAt, timestamp, reminderId,
      );
    } else {
      await db.runAsync(
        `INSERT INTO reminders (id, occurrence_id, fire_at, status, delivery_channel, idempotency_key, delivery_revision, created_at, updated_at)
         VALUES (?, ?, ?, 'scheduled', 'local_notification', ?, 1, ?, ?)`,
        reminderId, occurrence.id, fireAt, key, timestamp, timestamp,
      );
    }
    const eventType = previous ? "reminder_updated" : "reminder_scheduled";
    await db.runAsync(
      "INSERT INTO domain_events (id, event_type, entity_type, entity_id, occurrence_id, occurred_at, recorded_at, metadata_json) VALUES (?, ?, 'reminder', ?, ?, ?, ?, ?)",
      uuid(), eventType, reminderId, occurrence.id, timestamp, timestamp,
      JSON.stringify({ reminderId, occurrenceId: occurrence.id, fireAt }),
    );
    await db.runAsync(
      "INSERT INTO change_log (id, entity_type, entity_id, operation, payload_json, created_at, sync_status) VALUES (?, 'reminder', ?, ?, ?, ?, 'pending')",
      uuid(), reminderId, previous ? "update" : "create",
      JSON.stringify({ reminderId, occurrenceId: occurrence.id, fireAt }), timestamp,
    );
  });

  try {
    await ensureReminderChannel();
    const permission = await Notifications.getPermissionsAsync();
    const granted = permission.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return "permission_denied";

    const notificationId = await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body: "Your planned activity is coming up.",
        sound: "default", categoryIdentifier: REMINDER_CATEGORY,
        data: { occurrenceId: occurrence.id, nodeId: occurrence.nodeId, reminderId },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireDate,
        channelId: Platform.OS === "android" ? "perosna-reminders" : undefined,
      },
    });
    try {
      await withLocalTransaction(db, async () => {
        await db.runAsync(
          "UPDATE reminders SET delivery_channel = ?, delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?",
          `expo:${notificationId}`, new Date().toISOString(), reminderId,
        );
      });
    } catch (error) {
      await Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => undefined);
      throw error;
    }
    return "scheduled";
  } catch {
    // Keep the reminder intent local and retry it on a later app launch.
    return "failed";
  }
}
export const scheduleLocalScheduleReminder = (...args: Parameters<typeof scheduleLocalScheduleReminderNow>) => exclusive(() => scheduleLocalScheduleReminderNow(...args));
async function scheduleLocalScheduleReminderNow(
  db: SQLiteDatabase, scheduleId: string, title: string, fireAt: string,
): Promise<"scheduled" | "permission_denied" | "failed"> {
  const fireDate = new Date(fireAt);
  if (!Number.isFinite(fireDate.getTime()) || fireDate.getTime() <= Date.now()) throw new Error("Reminder time must be in the future.");
  const key = "schedule:" + scheduleId;
  const previous = await db.getFirstAsync<{ id: string; delivery_channel: string }>("SELECT id, delivery_channel FROM reminders WHERE idempotency_key = ?", key);
  if (previous?.delivery_channel.startsWith("expo:")) await cancelIfScheduled(previous.delivery_channel.slice(5));
  const reminderId = previous?.id ?? uuid();
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (previous) {
      await db.runAsync("UPDATE reminders SET fire_at = ?, status = 'scheduled', delivery_channel = 'local_notification', delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?", fireAt, timestamp, reminderId);
    } else {
      await db.runAsync("INSERT INTO reminders (id, schedule_id, fire_at, status, delivery_channel, idempotency_key, delivery_revision, created_at, updated_at) VALUES (?, ?, ?, 'scheduled', 'local_notification', ?, 1, ?, ?)", reminderId, scheduleId, fireAt, key, timestamp, timestamp);
    }
  });
  await recordReminderEvent(db, { reminderId, occurrenceId: null, eventType: previous ? "reminder_updated" : "reminder_scheduled", status: "scheduled", metadata: { scheduleId, fireAt } });
  try {
    await ensureReminderChannel();
    const permission = await Notifications.getPermissionsAsync();
    const granted = permission.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return "permission_denied";
    const notificationId = await Notifications.scheduleNotificationAsync({
      content: { title, body: "Your planned activity is coming up.", sound: "default", categoryIdentifier: REMINDER_CATEGORY, data: { scheduleId, reminderId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireDate, channelId: Platform.OS === "android" ? "perosna-reminders" : undefined },
    });
    try {
      await withLocalTransaction(db, async () => {
        await db.runAsync("UPDATE reminders SET delivery_channel = ?, delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?", "expo:" + notificationId, new Date().toISOString(), reminderId);
      });
    } catch (error) {
      await Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => undefined);
      throw error;
    }
    return "scheduled";
  } catch {
    await db.runAsync("UPDATE reminders SET status = 'failed', updated_at = ? WHERE id = ?", new Date().toISOString(), reminderId).catch(() => undefined);
    return "failed";
  }
}

export const cancelScheduleReminder = (...args: Parameters<typeof cancelScheduleReminderNow>) => exclusive(() => cancelScheduleReminderNow(...args));
async function cancelScheduleReminderNow(db: SQLiteDatabase, scheduleId: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string; delivery_channel: string }>("SELECT id, delivery_channel FROM reminders WHERE idempotency_key = ?", "schedule:" + scheduleId);
  if (!row) return;
  if (row.delivery_channel.startsWith("expo:")) await cancelIfScheduled(row.delivery_channel.slice(5));
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?", timestamp, row.id);
  });
  await recordReminderEvent(db, { reminderId: row.id, occurrenceId: null, eventType: "reminder_cancelled", status: "cancelled", metadata: { scheduleId } });
}
export const cancelOccurrenceReminder = (...args: Parameters<typeof cancelOccurrenceReminderNow>) => exclusive(() => cancelOccurrenceReminderNow(...args));
async function cancelOccurrenceReminderNow(db: SQLiteDatabase, occurrenceId: string): Promise<void> {
  // By occurrence, not idempotency key: reminders of repeating items have none.
  const rows = await db.getAllAsync<{ id: string; delivery_channel: string | null }>(
    "SELECT id, delivery_channel FROM reminders WHERE occurrence_id = ? AND status IN ('scheduled', 'failed', 'due')",
    occurrenceId,
  );
  for (const row of rows) {
    if (row.delivery_channel?.startsWith("expo:")) await cancelIfScheduled(row.delivery_channel.slice(5));
    const timestamp = new Date().toISOString();
    await withLocalTransaction(db, async () => {
      await db.runAsync("UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?", timestamp, row.id);
    });
    await recordReminderEvent(db, { reminderId: row.id, occurrenceId, eventType: "reminder_cancelled", status: "cancelled" });
  }
}

export const snoozeReminder = (...args: Parameters<typeof snoozeReminderNow>) => exclusive(() => snoozeReminderNow(...args));
async function snoozeReminderNow(db: SQLiteDatabase, reminderId: string, snoozedUntil: string): Promise<void> {
  const until = new Date(snoozedUntil);
  if (!Number.isFinite(until.getTime()) || until.getTime() <= Date.now()) throw new Error("Snooze time must be in the future.");
  const row = await db.getFirstAsync<{ occurrence_id: string | null; delivery_channel: string; status: string }>(
    "SELECT occurrence_id, delivery_channel, status FROM reminders WHERE id = ?", reminderId,
  );
  if (!row || ["cancelled", "dismissed", "delivered"].includes(row.status)) throw new Error("This reminder can no longer be snoozed.");
  if (row.delivery_channel.startsWith("expo:")) await cancelIfScheduled(row.delivery_channel.slice(5));
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE reminders SET fire_at = ?, snoozed_until = ?, status = 'scheduled', delivery_channel = 'local_notification', delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?", snoozedUntil, snoozedUntil, timestamp, reminderId);
  });
  await recordReminderEvent(db, { reminderId, occurrenceId: row.occurrence_id, eventType: "reminder_snoozed", status: "scheduled", metadata: { snoozedUntil } });
  await reconcileNow(db);
}

export const dismissReminder = (...args: Parameters<typeof dismissReminderNow>) => exclusive(() => dismissReminderNow(...args));
async function dismissReminderNow(db: SQLiteDatabase, reminderId: string): Promise<void> {
  const row = await db.getFirstAsync<{ occurrence_id: string | null; delivery_channel: string; status: string }>(
    "SELECT occurrence_id, delivery_channel, status FROM reminders WHERE id = ?", reminderId,
  );
  if (!row || ["cancelled", "dismissed", "delivered"].includes(row.status)) return;
  if (row.delivery_channel.startsWith("expo:")) await cancelIfScheduled(row.delivery_channel.slice(5));
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE reminders SET status = 'dismissed', updated_at = ? WHERE id = ?", timestamp, reminderId);
  });
  await recordReminderEvent(db, { reminderId, occurrenceId: row.occurrence_id, eventType: "reminder_dismissed", status: "dismissed" });
}

export async function snoozeOccurrenceReminder(db: SQLiteDatabase, occurrenceId: string, snoozedUntil: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string }>("SELECT id FROM reminders WHERE idempotency_key = ?", "occurrence:" + occurrenceId);
  if (!row) throw new Error("No reminder exists for this occurrence.");
  await snoozeReminder(db, row.id, snoozedUntil);
}

export async function dismissOccurrenceReminder(db: SQLiteDatabase, occurrenceId: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string }>("SELECT id FROM reminders WHERE idempotency_key = ?", "occurrence:" + occurrenceId);
  if (row) await dismissReminder(db, row.id);
}
export async function snoozeScheduleReminder(db: SQLiteDatabase, scheduleId: string, snoozedUntil: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM reminders WHERE idempotency_key = ?", "schedule:" + scheduleId,
  );
  if (!row) throw new Error("No reminder exists for this schedule.");
  await snoozeReminder(db, row.id, snoozedUntil);
}

export async function dismissScheduleReminder(db: SQLiteDatabase, scheduleId: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM reminders WHERE idempotency_key = ?", "schedule:" + scheduleId,
  );
  if (row) await dismissReminder(db, row.id);
}

export const markReminderOpened = (...args: Parameters<typeof markReminderOpenedNow>) => exclusive(() => markReminderOpenedNow(...args));
async function markReminderOpenedNow(db: SQLiteDatabase, reminderId: string): Promise<void> {
  const row = await db.getFirstAsync<{ occurrence_id: string | null; schedule_id: string | null; status: string }>(
    "SELECT occurrence_id, schedule_id, status FROM reminders WHERE id = ?",
    reminderId,
  );
  if (!row || row.status === "cancelled" || row.status === "dismissed" || row.status === "delivered") return;
  const timestamp = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync(
      "UPDATE reminders SET status = 'delivered', updated_at = ? WHERE id = ?",
      timestamp, reminderId,
    );
  });
  await recordReminderEvent(db, {
    reminderId, occurrenceId: row.occurrence_id, eventType: "reminder_opened",
    status: "delivered", metadata: { openedAt: timestamp, scheduleId: row.schedule_id },
  });
}

/** Deleted, archived and finished items are not reminded about. */
const NOT_WANTED = `n.id IS NOT NULL AND (n.status <> 'active' OR n.properties_json LIKE '%"taskStatus":"completed"%')`;

/**
 * Cancels anything the phone still holds that the database no longer wants,
 * such as after a delete, a restore from backup or a change made elsewhere.
 */
export const cancelObsoleteReminders = (db: SQLiteDatabase): Promise<void> => exclusive(() => cancelObsoleteNow(db));
async function cancelObsoleteNow(db: SQLiteDatabase): Promise<void> {
  const held = (await Notifications.getAllScheduledNotificationsAsync())
    .filter((item) => typeof item.content?.data?.reminderId === "string");
  if (!held.length) return;
  const wanted = await db.getAllAsync<{ id: string; delivery_channel: string | null }>(
    `SELECT r.id, r.delivery_channel FROM reminders r
       LEFT JOIN task_occurrences o ON o.id = r.occurrence_id
       LEFT JOIN planning_schedules s ON s.id = r.schedule_id
       LEFT JOIN memory_nodes n ON n.id = COALESCE(o.node_id, s.node_id)
      -- A reminder whose time has passed may still be waiting: Android delivers these late.
      WHERE r.status IN ('scheduled', 'due') AND NOT (${NOT_WANTED})`,
  );
  const current = new Set(wanted.map((row) => row.delivery_channel));
  for (const item of held) {
    if (!current.has(`expo:${item.identifier}`)) await Notifications.cancelScheduledNotificationAsync(item.identifier);
  }
}

/**
 * Reconcile persisted reminder intent with Android/iOS scheduler state.
 * This is deliberately silent: app startup never prompts for permission.
 * If permission is absent, the local reminder remains visible and can be
 * rescheduled when the user explicitly creates or edits a reminder later.
 */
export const reconcileScheduledReminders = (db: SQLiteDatabase): Promise<void> => exclusive(() => reconcileNow(db));
async function reconcileNow(db: SQLiteDatabase): Promise<void> {
  try {
    const rows = await db.getAllAsync<{
      id: string;
      occurrence_id: string | null;
      schedule_id: string | null;
      fire_at: string;
      status: string;
      delivery_channel: string;
      title: string | null;
      node_id: string | null;
      node_state?: string | null;
    }>(
      `SELECT r.id, r.occurrence_id, r.schedule_id, r.fire_at, r.status, r.delivery_channel, n.title, COALESCE(o.node_id, s.node_id) AS node_id,
              CASE WHEN ${NOT_WANTED} THEN 'gone' END AS node_state
         FROM reminders r
         LEFT JOIN task_occurrences o ON o.id = r.occurrence_id
         LEFT JOIN planning_schedules s ON s.id = r.schedule_id
         LEFT JOIN memory_nodes n ON n.id = COALESCE(o.node_id, s.node_id)
        WHERE r.status IN ('scheduled', 'failed')
        ORDER BY r.fire_at ASC`,
    );
    await cancelObsoleteNow(db);
    if (!rows.length) return;
    const futureRows: typeof rows = [];
    for (const row of rows) {
      const fireDate = new Date(row.fire_at);
      const timestamp = new Date().toISOString();
      if (!Number.isFinite(fireDate.getTime())) {
        await db.runAsync("UPDATE reminders SET status = 'failed', updated_at = ? WHERE id = ?", timestamp, row.id);
        continue;
      }
      if (fireDate.getTime() <= Date.now()) {
        await withLocalTransaction(db, async () => {
          await db.runAsync("UPDATE reminders SET status = 'due', updated_at = ? WHERE id = ?", timestamp, row.id);
        });
        await recordReminderEvent(db, {
          reminderId: row.id, occurrenceId: row.occurrence_id, eventType: "reminder_became_due",
          status: "due", metadata: { fireAt: row.fire_at },
        });
        continue;
      }
      if (row.node_state === "gone") continue;
      futureRows.push(row);
    }
    if (!futureRows.length) return;

    // Due-state bookkeeping is local and must happen even if notification
    // permission has been denied. Only OS scheduling is permission-gated.
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    await ensureReminderChannel();
    let scheduled = await scheduledNotificationIds();

    for (const row of futureRows) {
      const fireDate = new Date(row.fire_at);
      const timestamp = new Date().toISOString();
      const existingId = row.delivery_channel.startsWith("expo:") ? row.delivery_channel.slice(5) : null;
      if (existingId && scheduled.has(existingId)) {
        if (row.status === "failed") {
          await db.runAsync("UPDATE reminders SET status = 'scheduled', updated_at = ? WHERE id = ?", timestamp, row.id);
        }
        continue;
      }

      try {
        const notificationId = await Notifications.scheduleNotificationAsync({
          content: {
            title: row.title ?? "PerOSna reminder",
            body: "Your planned activity is coming up.",
            sound: "default", categoryIdentifier: REMINDER_CATEGORY,
            data: { occurrenceId: row.occurrence_id, scheduleId: row.schedule_id, reminderId: row.id, nodeId: row.node_id },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: fireDate,
            channelId: Platform.OS === "android" ? "perosna-reminders" : undefined,
          },
        });
        await withLocalTransaction(db, async () => {
          await db.runAsync(
            "UPDATE reminders SET status = 'scheduled', delivery_channel = ?, delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?",
            `expo:${notificationId}`, timestamp, row.id,
          );
        });
        scheduled.add(notificationId);
        await recordReminderEvent(db, {
          reminderId: row.id, occurrenceId: row.occurrence_id, eventType: "reminder_delivery_reconciled",
          status: "scheduled", metadata: { fireAt: row.fire_at, notificationId },
        });
      } catch {
        await db.runAsync("UPDATE reminders SET status = 'failed', updated_at = ? WHERE id = ?", timestamp, row.id).catch(() => undefined);
      }
    }
  } catch {
    // Notification subsystem failures must never block opening the local app.
  }
}
