import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { initializeDatabase } from "../src/db/initialize";
import { reconcileScheduledReminders } from "../src/notifications";

async function initializeLocalApp(db: Parameters<typeof initializeDatabase>[0]): Promise<void> {
  await initializeDatabase(db);
  await reconcileScheduledReminders(db);
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="perosna.db" onInit={initializeLocalApp}>
      <Stack screenOptions={{ headerShown: false }} />
    </SQLiteProvider>
  );
}
