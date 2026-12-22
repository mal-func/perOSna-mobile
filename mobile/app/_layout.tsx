import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { Stack, useRouter } from "expo-router";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import * as Notifications from "expo-notifications";
import { initializeDatabase } from "../src/db/initialize";
import { markReminderOpened, reconcileScheduledReminders } from "../src/notifications";

async function initializeLocalApp(db: Parameters<typeof initializeDatabase>[0]): Promise<void> {
  await initializeDatabase(db);
  await reconcileScheduledReminders(db);
}

function NotificationNavigation() {
  const db = useSQLiteContext();
  const router = useRouter();
  const handledResponse = useRef<string | null>(null);

  useEffect(() => {
    const openResponse = async (response: Notifications.NotificationResponse) => {
      const identifier = response.notification.request.identifier;
      if (handledResponse.current === identifier) return;
      handledResponse.current = identifier;
      const data = response.notification.request.content.data as { nodeId?: unknown; occurrenceId?: unknown; scheduleId?: unknown; reminderId?: unknown };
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
      if (nodeId) router.push(`/node/${nodeId}`);
      else if (typeof data.scheduleId === "string") router.push({ pathname: "/(tabs)/plan", params: { scheduleId: data.scheduleId } });
      else router.push("/(tabs)/plan");
      await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void openResponse(response).catch(() => router.push("/(tabs)/plan"));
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
