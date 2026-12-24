import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { Stack, useRouter } from "expo-router";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import * as Notifications from "expo-notifications";
import { initializeDatabase } from "../src/db/initialize";
import { markReminderOpened, reconcileScheduledReminders, snoozeReminder } from "../src/notifications";
import { listCurrentSessions, startLocalSession } from "../src/db/repository";

async function initializeLocalApp(db: Parameters<typeof initializeDatabase>[0]): Promise<void> {
  await initializeDatabase(db);
  await reconcileScheduledReminders(db);
}

/** Starts tracking a reminded action unless it is already running or paused. */
async function startPlanned(db: Parameters<typeof initializeDatabase>[0], nodeId: string | null): Promise<void> {
  if (!nodeId) return;
  const node = await db.getFirstAsync<{ node_type: string; title: string }>("SELECT node_type, title FROM memory_nodes WHERE id = ? AND status = 'active'", nodeId);
  if (node?.node_type !== "action" && node?.node_type !== "task") return;
  if ((await listCurrentSessions(db)).some((session) => session.nodeId === nodeId)) return;
  await startLocalSession(db, { nodeId, title: node.title, mode: "focus" });
}

function NotificationNavigation() {
  const db = useSQLiteContext();
  const router = useRouter();
  const handledResponse = useRef<string | null>(null);

  useEffect(() => {
    const openResponse = async (response: Notifications.NotificationResponse) => {
      const action = response.actionIdentifier;
      const identifier = `${response.notification.request.identifier}:${action}`;
      if (handledResponse.current === identifier) return;
      handledResponse.current = identifier;
      const data = response.notification.request.content.data as { nodeId?: unknown; occurrenceId?: unknown; scheduleId?: unknown; reminderId?: unknown };
      if (action === "snooze" && typeof data.reminderId === "string") {
        await snoozeReminder(db, data.reminderId, new Date(Date.now() + 10 * 60_000).toISOString());
        await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
        await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        return;
      }
      if (typeof data.reminderId === "string") {
        await markReminderOpened(db, data.reminderId);
      }
      let nodeId = typeof data.nodeId === "string" ? data.nodeId : null;
      if (!nodeId && typeof data.occurrenceId === "string") {
        const occurrence = await db.getFirstAsync<{ node_id: string }>(
          "SELECT node_id FROM task_occurrences WHERE id = ?",
          data.occurrenceId,
        );
        nodeId = occurrence?.node_id ?? null;
      }
      if (!nodeId && typeof data.scheduleId === "string") {
        const schedule = await db.getFirstAsync<{ node_id: string | null }>("SELECT node_id FROM planning_schedules WHERE id = ?", data.scheduleId);
        nodeId = schedule?.node_id ?? null;
      }
      if (action === "start") {
        await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
        await startPlanned(db, nodeId);
      }
      if (nodeId) router.push(`/node/${nodeId}`);
      else router.push("/(tabs)/calendar");
      await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void openResponse(response).catch(() => router.push("/(tabs)/calendar"));
    });
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void reconcileScheduledReminders(db);
    });
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) return openResponse(response);
      return undefined;
    }).catch(() => undefined);

    return () => {
      subscription.remove();
      appStateSubscription.remove();
    };
  }, [db, router]);

  return null;
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="perosna.db" onInit={initializeLocalApp}>
      <NotificationNavigation />
      <Stack screenOptions={{ headerShown: false }} />
    </SQLiteProvider>
  );
}
