import { useEffect, useRef } from "react";
import { AppState, StatusBar } from "react-native";
import { Stack, useRouter } from "expo-router";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { useFonts } from "expo-font";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { isLight, t } from "../src/theme";
import * as Notifications from "expo-notifications";
import { TabFrame } from "../src/components/TabBar";
import { initializeDatabase } from "../src/db/initialize";
import { markReminderOpened, reconcileScheduledReminders, snoozeReminder } from "../src/notifications";
import { startPlannedAction } from "../src/notificationActions";
import { answerSessionNotification } from "../src/sessionNotifications";
import { WorkingHere } from "../src/components/WorkingHere";
import { NotificationSync } from "../src/components/NotificationSync";
import { notifyChanged } from "../src/components/ui";
import { pickNewTime } from "../src/components/Planned";
import { reschedule } from "../src/db/plan";
import { loadTree, plannedItems } from "../src/db/views";

// Without this Android shows nothing while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const quiet = notification.request.content.data?.kind === "ongoing";
    return { shouldShowBanner: !quiet, shouldShowList: true, shouldPlaySound: !quiet, shouldSetBadge: false };
  },
});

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
      const action = response.actionIdentifier;
      // Some identifiers are reused on purpose, so the delivery time tells them apart.
      const identifier = `${response.notification.request.identifier}:${response.notification.date}:${action}`;
      if (handledResponse.current === identifier) return;
      handledResponse.current = identifier;
      const data = response.notification.request.content.data as { nodeId?: unknown; occurrenceId?: unknown; scheduleId?: unknown; reminderId?: unknown; kind?: unknown; sessionId?: unknown };
      if (typeof data.kind === "string") {
        if (typeof data.sessionId === "string" && action !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
          if (data.kind === "checkin") await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
          await answerSessionNotification(db, action, data.sessionId);
          notifyChanged();
        }
        router.push(typeof data.nodeId === "string" ? `/node/${data.nodeId}` : "/");
        await Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        return;
      }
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
        await startPlannedAction(db, nodeId);
        notifyChanged();
      }
      if (action === "reschedule") {
        await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
        const id = typeof data.occurrenceId === "string" ? data.occurrenceId : data.scheduleId;
        const planned = (await plannedItems(db, await loadTree(db), null)).find((item) => item.id === id);
        if (planned) pickNewTime(planned, (start) => void reschedule(db, planned, start).then(notifyChanged).catch(() => undefined));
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
  // Bundled with the app; if it cannot load, the system face is used.
  const [loaded, failed] = useFonts({ PerosnaDisplay: Fraunces_600SemiBold });
  if (!loaded && !failed) return null;
  return (
    <SQLiteProvider databaseName="perosna.db" onInit={initializeLocalApp}>
      <NotificationNavigation />
      <NotificationSync />
      <WorkingHere />
      <StatusBar barStyle={isLight ? "dark-content" : "light-content"} />
      <TabFrame>
        <Stack screenOptions={{ headerShown: false, animation: "fade_from_bottom", contentStyle: { backgroundColor: t("#0F1216") } }} />
      </TabFrame>
    </SQLiteProvider>
  );
}
