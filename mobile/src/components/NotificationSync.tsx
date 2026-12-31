import { useEffect } from "react";
import { AppState } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { reconcileScheduledReminders } from "../notifications";
import { syncSessionNotifications } from "../sessionNotifications";
import { onChanged } from "./ui";

/** Keeps the phone's notifications in step with every change to what is running. */
export function NotificationSync() {
  const db = useSQLiteContext();
  useEffect(() => {
    const sync = () => void reconcileScheduledReminders(db).then(() => syncSessionNotifications(db));
    sync();
    const stop = onChanged(sync);
    const state = AppState.addEventListener("change", (next) => { if (next === "active") sync(); });
    return () => { stop(); state.remove(); };
  }, [db]);
  return null;
}
