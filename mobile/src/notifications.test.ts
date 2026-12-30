import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQLiteDatabase } from "expo-sqlite";

const notificationMocks = vi.hoisted(() => {
  let uuidCounter = 0;
  return ({
  randomUUID: vi.fn(() => `00000000-0000-4000-8000-${(++uuidCounter).toString(16).padStart(12, "0")}`),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getAllScheduledNotificationsAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
  cancelScheduledNotificationAsync: vi.fn(),
  });
});

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-crypto", () => ({ randomUUID: notificationMocks.randomUUID }));
vi.mock("expo-notifications", () => ({
  ...notificationMocks,
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  SchedulableTriggerInputTypes: { DATE: "date" },
}));

import { cancelScheduleReminder, dismissReminder, dismissScheduleReminder, markReminderOpened, reconcileScheduledReminders, scheduleLocalScheduleReminder, scheduleOccurrenceReminder, snoozeReminder, snoozeScheduleReminder } from "./notifications";

type ReminderRow = {
  id: string;
  occurrence_id: string | null;
  schedule_id?: string | null;
  fire_at: string;
  status: string;
  delivery_channel: string;
  title: string | null;
  node_id?: string | null;
  idempotency_key?: string | null;
};

class ReminderDatabase {
  rows: ReminderRow[] = [];
  statements: Array<{ sql: string; values: unknown[] }> = [];

  async getAllAsync<T>(): Promise<T[]> {
    return this.rows as T[];
  }

  async getFirstAsync<T>(sql: string, ...values: unknown[]): Promise<T | null> {
    const row = sql.includes("idempotency_key")
      ? this.rows.find((item) => (item as ReminderRow & { idempotency_key?: string }).idempotency_key === values[0])
      : this.rows.find((item) => item.id === values[0]);
    return (row as T | undefined) ?? null;
  }

  async runAsync(sql: string, ...values: unknown[]): Promise<{ changes: number }> {
    this.statements.push({ sql, values });
    if (sql.includes("UPDATE reminders SET status = 'delivered'")) {
      const row = this.rows.find((item) => item.id === values[1]);
      if (row) row.status = "delivered";
    }
    if (sql.includes("status = 'dismissed'")) {
      const row = this.rows.find((item) => item.id === values[1]);
      if (row) row.status = "dismissed";
    }
    if (sql.includes("snoozed_until")) {
      const row = this.rows.find((item) => item.id === values[3]);
      if (row) { row.status = "scheduled"; row.fire_at = String(values[0]); row.delivery_channel = "local_notification"; }
    }
    return { changes: 1 };
  }

  async withTransactionAsync<T>(callback: () => Promise<T>): Promise<T> {
    return callback();
  }

  asDatabase(): SQLiteDatabase {
    return this as unknown as SQLiteDatabase;
  }
}

describe("local reminder lifecycle recovery", () => {
  it("cancels what the phone still holds for reminders that are no longer wanted", async () => {
    const db = new ReminderDatabase();
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([
      { identifier: "gone", content: { data: { reminderId: "deleted" } } },
      { identifier: "perosna-checkin-0", content: { data: { kind: "checkin" } } },
    ]);

    await reconcileScheduledReminders(db.asDatabase());

    expect(notificationMocks.cancelScheduledNotificationAsync.mock.calls).toEqual([["gone"]]);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    notificationMocks.getPermissionsAsync.mockResolvedValue({ granted: true });
    notificationMocks.requestPermissionsAsync.mockResolvedValue({ granted: true });
    notificationMocks.setNotificationChannelAsync.mockResolvedValue(undefined);
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([]);
    notificationMocks.scheduleNotificationAsync.mockResolvedValue("native-reminder-1");
    notificationMocks.cancelScheduledNotificationAsync.mockResolvedValue(undefined);
  });

  it("recreates a future reminder missing from the native scheduler", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      schedule_id: null,
      fire_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "expo:old-native-id",
      title: "Read a paper",
      node_id: null,
    }];

    await reconcileScheduledReminders(db.asDatabase());

    expect(notificationMocks.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.objectContaining({ title: "Read a paper", data: { occurrenceId: "occurrence-1", scheduleId: null, reminderId: "reminder-1", nodeId: null } }),
      trigger: expect.objectContaining({ type: "date" }),
    }));
    expect(db.statements.some((item) => item.sql.includes("delivery_channel = ?") && item.values.includes("expo:native-reminder-1"))).toBe(true);
    expect(db.statements.some((item) => item.values.includes("reminder_delivery_reconciled"))).toBe(true);
  });

  it("reschedules a pending reminder restored from another device", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "restored-reminder",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "local_notification",
      title: "Restored task",
      node_id: "node-1",
    }];

    await reconcileScheduledReminders(db.asDatabase());

    expect(notificationMocks.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.objectContaining({ title: "Restored task", data: expect.objectContaining({ reminderId: "restored-reminder", nodeId: "node-1" }) }),
    }));
  });

  it("does not prompt or alter local reminder intent when permission is denied", async () => {
    notificationMocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "local_notification",
      title: "Read a paper",
    }];

    await reconcileScheduledReminders(db.asDatabase());

    expect(notificationMocks.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(db.statements).toHaveLength(0);
  });

  it("persists reminder intent even when the user denies notification permission", async () => {
    notificationMocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    notificationMocks.requestPermissionsAsync.mockResolvedValue({ granted: false });
    const db = new ReminderDatabase();
    const occurrence = { id: "occurrence-1", nodeId: "node-1" } as never;

    const result = await scheduleOccurrenceReminder(
      db.asDatabase(), occurrence, "Read a paper", new Date(Date.now() + 60 * 60_000).toISOString(),
    );

    expect(result).toBe("permission_denied");
    expect(db.statements.some((item) => item.sql.includes("INSERT INTO reminders") && item.sql.includes("'local_notification'"))).toBe(true);
    expect(notificationMocks.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it("updates elapsed reminder intent even when notification permission is denied", async () => {
    notificationMocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() - 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "local_notification",
      title: "Read a paper",
    }];

    await reconcileScheduledReminders(db.asDatabase());

    expect(db.statements.some((item) => item.sql.includes("status = 'due'"))).toBe(true);
    expect(db.statements.some((item) => item.values.includes("reminder_became_due"))).toBe(true);
    expect(notificationMocks.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it("marks elapsed reminders due without trying to schedule them", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() - 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "expo:missing-id",
      title: "Read a paper",
    }];

    await reconcileScheduledReminders(db.asDatabase());

    expect(notificationMocks.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(db.statements.some((item) => item.sql.includes("status = 'due'"))).toBe(true);
    expect(db.statements.some((item) => item.values.includes("reminder_became_due"))).toBe(true);
  });

  it("snoozes a reminder by moving its local due time and rescheduling it", async () => {
    const db = new ReminderDatabase();
    db.rows = [{ id: "reminder-snooze", occurrence_id: "occurrence-1", fire_at: new Date(Date.now() + 60_000).toISOString(), status: "scheduled", delivery_channel: "expo:old-id", title: "Read a paper", node_id: "node-1" }];
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([{ identifier: "old-id" }]);
    const until = new Date(Date.now() + 30 * 60_000).toISOString();
    await snoozeReminder(db.asDatabase(), "reminder-snooze", until);
    expect(notificationMocks.cancelScheduledNotificationAsync).toHaveBeenCalledWith("old-id");
    expect(db.rows[0]?.fire_at).toBe(until);
    expect(db.statements.some((item) => item.values.includes("reminder_snoozed"))).toBe(true);
    expect(notificationMocks.scheduleNotificationAsync).toHaveBeenCalled();
  });

  it("rejects a snooze time in the past", async () => {
    const db = new ReminderDatabase();
    await expect(snoozeReminder(db.asDatabase(), "missing", new Date(Date.now() - 1).toISOString())).rejects.toThrow(/future/);
  });

  it("dismisses a reminder idempotently and cancels native delivery", async () => {
    const db = new ReminderDatabase();
    db.rows = [{ id: "reminder-dismiss", occurrence_id: "occurrence-1", fire_at: new Date(Date.now() + 60_000).toISOString(), status: "scheduled", delivery_channel: "expo:native-dismiss", title: "Read a paper" }];
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([{ identifier: "native-dismiss" }]);
    await dismissReminder(db.asDatabase(), "reminder-dismiss");
    await dismissReminder(db.asDatabase(), "reminder-dismiss");
    expect(notificationMocks.cancelScheduledNotificationAsync).toHaveBeenCalledWith("native-dismiss");
    expect(db.rows[0]?.status).toBe("dismissed");
    expect(db.statements.filter((item) => item.values.includes("reminder_dismissed"))).toHaveLength(1);
  });
  it("persists and schedules a one-off schedule reminder", async () => {
    const db = new ReminderDatabase();
    const result = await scheduleLocalScheduleReminder(db.asDatabase(), "schedule-1", "Project deadline", new Date(Date.now() + 60 * 60_000).toISOString());
    expect(result).toBe("scheduled");
    expect(db.statements.some((item) => item.sql.includes("INSERT INTO reminders") && item.sql.includes("schedule_id"))).toBe(true);
    expect(notificationMocks.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.objectContaining({ title: "Project deadline", data: expect.objectContaining({ scheduleId: "schedule-1" }) }),
    }));
  });

  it("keeps a one-off schedule reminder when notification permission is denied", async () => {
    notificationMocks.getPermissionsAsync.mockResolvedValue({ granted: false });
    notificationMocks.requestPermissionsAsync.mockResolvedValue({ granted: false });
    const db = new ReminderDatabase();
    const result = await scheduleLocalScheduleReminder(db.asDatabase(), "schedule-2", "Deadline", new Date(Date.now() + 60 * 60_000).toISOString());
    expect(result).toBe("permission_denied");
    expect(db.statements.some((item) => item.sql.includes("INSERT INTO reminders") && item.sql.includes("schedule_id"))).toBe(true);
    expect(notificationMocks.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it("cancels a one-off schedule reminder idempotently", async () => {
    const db = new ReminderDatabase();
    db.rows = [{ id: "schedule-reminder", occurrence_id: null, idempotency_key: "schedule:schedule-1", fire_at: new Date(Date.now() + 60_000).toISOString(), status: "scheduled", delivery_channel: "expo:schedule-native", title: "Deadline" }];
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([{ identifier: "schedule-native" }]);
    await cancelScheduleReminder(db.asDatabase(), "schedule-1");
    expect(notificationMocks.cancelScheduledNotificationAsync).toHaveBeenCalledWith("schedule-native");
    expect(db.statements.some((item) => item.sql.includes("cancelled"))).toBe(true);
  });

  it("snoozes and dismisses schedule reminders through their stable schedule key", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "schedule-reminder-actions", occurrence_id: null, schedule_id: "schedule-3",
      idempotency_key: "schedule:schedule-3", fire_at: new Date(Date.now() + 60_000).toISOString(),
      status: "scheduled", delivery_channel: "expo:schedule-actions", title: "Project period",
    }];
    notificationMocks.getAllScheduledNotificationsAsync.mockResolvedValue([{ identifier: "schedule-actions" }]);
    await snoozeScheduleReminder(db.asDatabase(), "schedule-3", new Date(Date.now() + 20 * 60_000).toISOString());
    expect(notificationMocks.cancelScheduledNotificationAsync).toHaveBeenCalledWith("schedule-actions");
    expect(db.rows[0]?.status).toBe("scheduled");
    await dismissScheduleReminder(db.asDatabase(), "schedule-3");
    expect(db.rows[0]?.status).toBe("dismissed");
    expect(db.statements.some((item) => item.values.includes("reminder_dismissed"))).toBe(true);
  });

  it("records the schedule reference when a one-off reminder is opened", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "schedule-opened", occurrence_id: null, schedule_id: "schedule-9",
      fire_at: new Date(Date.now() - 60_000).toISOString(), status: "due",
      delivery_channel: "expo:schedule-opened", title: "Deadline",
    }];
    await markReminderOpened(db.asDatabase(), "schedule-opened");
    const event = db.statements.find((item) => item.values.includes("reminder_opened"));
    expect(event?.values.some((value) => typeof value === "string" && value.includes('"scheduleId":"schedule-9"'))).toBe(true);
  });

  it("records notification opens in local history exactly once", async () => {
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() - 60_000).toISOString(),
      status: "due",
      delivery_channel: "expo:native-id",
      title: "Read a paper",
    }];

    await markReminderOpened(db.asDatabase(), "reminder-1");
    await markReminderOpened(db.asDatabase(), "reminder-1");

    expect(db.rows[0].status).toBe("delivered");
    expect(db.statements.filter((item) => item.values.includes("reminder_opened"))).toHaveLength(1);
  });

  it("keeps app startup safe if the native notification subsystem is unavailable", async () => {
    notificationMocks.getPermissionsAsync.mockRejectedValue(new Error("native module unavailable"));
    const db = new ReminderDatabase();
    db.rows = [{
      id: "reminder-1",
      occurrence_id: "occurrence-1",
      fire_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      status: "scheduled",
      delivery_channel: "local_notification",
      title: "Read a paper",
    }];

    await expect(reconcileScheduledReminders(db.asDatabase())).resolves.toBeUndefined();
    expect(db.statements).toHaveLength(0);
  });
});
