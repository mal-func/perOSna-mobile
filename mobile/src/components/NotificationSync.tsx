import { useEffect } from "react";
import { Alert, AppState } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { reconcileScheduledReminders } from "../notifications";
import { answerSessionNotification, readQuestion, syncSessionNotifications } from "../sessionNotifications";
import { notifyChanged, onChanged } from "../changes";

/** The question already put on screen, so it appears once. */
let shown: string | null = null;

/** Keeps the phone's notifications in step with every change to what is running. */
export function NotificationSync() {
  const db = useSQLiteContext();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => void reconcileScheduledReminders(db).then(() => syncSessionNotifications(db)).then(() => {
      clearTimeout(timer);
      const question = readQuestion();
      if (!question || AppState.currentState !== "active") return;
      const now = Date.now();
      // Wake for the moment it is due, then for the moment it lapses.
      const next = now < question.askAt ? question.askAt : question.deadline;
      timer = setTimeout(sync, Math.max(0, next - now) + 500);
      if (now < question.askAt || now >= question.deadline || shown === question.key) return;
      shown = question.key;
      const answer = (action: string) => void answerSessionNotification(db, action, question.sessionId).then(notifyChanged);
      const until = new Date(question.deadline).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      Alert.alert(`Still working on ${question.title}?`, `If you don't answer by ${until}, it moves to Background.`, [
        { text: "Move to Background", onPress: () => answer("background") },
        { text: "Yes, keep in Focus", onPress: () => answer("still") },
      ], { cancelable: false });
    });
    sync();
    const stop = onChanged(sync);
    const state = AppState.addEventListener("change", (next) => { if (next === "active") sync(); });
    return () => { clearTimeout(timer); stop(); state.remove(); };
  }, [db]);
  return null;
}
