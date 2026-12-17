import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";
import { listRecentSessions } from "../../src/db/repository";

export default function TimelineScreen() {
  const db = useSQLiteContext();
  const [sessions, setSessions] = useState<TrackingSession[]>([]);

  useFocusEffect(useCallback(() => {
    void listRecentSessions(db).then(setSessions);
  }, [db]));

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>ACTUAL ACTIVITY</Text>
      <Text style={styles.heading}>Timeline</Text>
      <Text style={styles.description}>Your recorded sessions, newest first.</Text>
      {sessions.length === 0 ? (
        <Text style={styles.empty}>Your timeline will appear as you track activities.</Text>
      ) : sessions.map((session) => (
        <View key={session.id} style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.title}>{session.title}</Text>
            <Text style={styles.status}>{session.status.toUpperCase()}</Text>
          </View>
          <Text style={styles.time}>
            {new Date(session.startedAt).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
            {session.endedAt ? ` — ${new Date(session.endedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : " — ongoing"}
          </Text>
          <Text style={styles.meta}>{session.segments.length} recorded segment{session.segments.length === 1 ? "" : "s"}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 13, marginBottom: 8 },
  empty: { color: "#77757D", fontSize: 13, paddingVertical: 16 },
  card: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 15, padding: 15, gap: 7 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: "#F4F1EA", fontSize: 14, fontWeight: "600", flex: 1 },
  status: { color: "#D9B77E", fontSize: 9, fontWeight: "700", letterSpacing: 1 },
  time: { color: "#AAA6AD", fontSize: 11 },
  meta: { color: "#77757D", fontSize: 10 },
});
