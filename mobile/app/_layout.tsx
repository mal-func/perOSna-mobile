import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { initializeDatabase } from "../src/db/initialize";

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="perosna.db" onInit={initializeDatabase}>
      <Stack screenOptions={{ headerShown: false }} />
    </SQLiteProvider>
  );
}
