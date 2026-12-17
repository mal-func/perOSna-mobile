import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import type { SQLiteDatabase } from "expo-sqlite";
import type { TaskOccurrence } from "@perosna/domain";

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

export async function scheduleOccurrenceReminder(
  db: SQLiteDatabase,
  occurrence: TaskOccurrence,
  title: string,
  fireAt: string,
): Promise<void> {
  const fireDate = new Date(fireAt);
  if (!Number.isFinite(fireDate.getTime()) || fireDate.getTime() <= Date.now()) {
    throw new Error("Reminder time must be in the future.");
  }
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("perosna-reminders", {
      name: "PerOSna reminders",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });
  }
  const permission = await Notifications.getPermissionsAsync();
  const granted = permission.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) throw new Error("Notification permission was not granted.");

  const key = `occurrence:${occurrence.id}`;
  const previous = await db.getFirstAsync<{ id: string; delivery_channel: string }>(
    "SELECT id, delivery_channel FROM reminders WHERE idempotency_key = ?",
    key,
  );
  if (previous?.delivery_channel.startsWith("expo:")) {
    await Notifications.cancelScheduledNotificationAsync(previous.delivery_channel.slice(5)).catch(() => undefined);
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: { title, body: "Your planned activity is coming up in 10 minutes.", sound: "default", data: { occurrenceId: occurrence.id } },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: fireDate,
      channelId: Platform.OS === "android" ? "perosna-reminders" : undefined,
    },
  });
  const timestamp = new Date().toISOString();
  const reminderId = previous?.id ?? uuid();
  try {
    await db.withTransactionAsync(async () => {
      if (previous) {
        await db.runAsync(
          "UPDATE reminders SET fire_at = ?, status = 'scheduled', delivery_channel = ?, delivery_revision = delivery_revision + 1, updated_at = ? WHERE id = ?",
          fireAt, `expo:${notificationId}`, timestamp, reminderId,
        );
      } else {
        await db.runAsync(
          `INSERT INTO reminders (id, occurrence_id, fire_at, status, delivery_channel, idempotency_key, delivery_revision, created_at, updated_at)
           VALUES (?, ?, ?, 'scheduled', ?, ?, 1, ?, ?)`,
          reminderId, occurrence.id, fireAt, `expo:${notificationId}`, key, timestamp, timestamp,
        );
      }
      const eventId = uuid();
      const payload = JSON.stringify({ reminderId, occurrenceId: occurrence.id, fireAt, notificationId });
      await db.runAsync(
        "INSERT INTO domain_events (id, event_type, entity_type, entity_id, occurrence_id, occurred_at, recorded_at, metadata_json) VALUES (?, 'reminder_scheduled', 'reminder', ?, ?, ?, ?, ?)",
        eventId, reminderId, occurrence.id, timestamp, timestamp, payload,
      );
      await db.runAsync(
        "INSERT INTO change_log (id, entity_type, entity_id, operation, payload_json, created_at, sync_status) VALUES (?, 'reminder', ?, 'create', ?, ?, 'pending')",
        uuid(), reminderId, payload, timestamp,
      );
    });
  } catch (error) {
    await Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => undefined);
    throw error;
  }
}

export async function cancelOccurrenceReminder(db: SQLiteDatabase, occurrenceId: string): Promise<void> {
  const row = await db.getFirstAsync<{ id: string; delivery_channel: string }>(
    "SELECT id, delivery_channel FROM reminders WHERE idempotency_key = ? AND status = 'scheduled'",
    `occurrence:${occurrenceId}`,
  );
  if (!row) return;
  if (row.delivery_channel.startsWith("expo:")) {
    await Notifications.cancelScheduledNotificationAsync(row.delivery_channel.slice(5)).catch(() => undefined);
  }
  const timestamp = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync("UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?", timestamp, row.id);
    await db.runAsync(
      "INSERT INTO domain_events (id, event_type, entity_type, entity_id, occurrence_id, occurred_at, recorded_at, metadata_json) VALUES (?, 'reminder_cancelled', 'reminder', ?, ?, ?, ?, '{}')",
      uuid(), row.id, occurrenceId, timestamp, timestamp,
    );
    await db.runAsync(
      "INSERT INTO change_log (id, entity_type, entity_id, operation, payload_json, created_at, sync_status) VALUES (?, 'reminder', ?, 'transition', ?, ?, 'pending')",
      uuid(), row.id, JSON.stringify({ reminderId: row.id, status: "cancelled" }), timestamp,
    );
  });
}
