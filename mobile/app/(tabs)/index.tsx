import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Ionicons } from "@expo/vector-icons";

import { CaptureSheet } from "../../src/components/CaptureSheet";
import { PlannedRow } from "../../src/components/Planned";
import { SessionCard } from "../../src/components/Sessions";
import { Chip, color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { mostActiveAreas, pickUp } from "../../src/db/insights";
import { materializeUpcoming } from "../../src/db/plan";
import { formatAmount, TIME } from "../../src/db/resources";
import { listCurrentSessions } from "../../src/db/repository";
import { loadTree, plannedEnd, plannedItems, recentWork } from "../../src/db/views";

export default function HomeScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [capturing, setCapturing] = useState(false);
  const { data, error, act, reload } = useData(async () => {
    await materializeUpcoming(db);
    const tree = await loadTree(db);
    const sessions = await listCurrentSessions(db);
    const planned = (await plannedItems(db, tree, null)).filter((item) => item.status !== "completed");
    const running = new Set(sessions.map((session) => session.nodeId));
    return {
      tree, sessions,
      // Anything missed in the last week stays visible until it is dealt with.
      overdue: planned.filter((item) => plannedEnd(item) < Date.now() && plannedEnd(item) > Date.now() - 7 * 86_400_000).slice(-3),
      upcoming: planned.filter((item) => plannedEnd(item) >= Date.now() && !(item.period && Date.parse(item.at) < Date.now())).slice(0, 4),
      suggestions: await pickUp(db, tree),
      active: await mostActiveAreas(db, tree),
      recent: (await recentWork(db, tree, null, 10)).filter((item) => !running.has(item.nodeId)).slice(0, 6),
    };
  }, [db]);
  const open = (id: string) => router.push(`/node/${id}`);
  const icon = (name: "search" | "calendar-outline" | "settings-outline", label: string, route: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={() => router.push(route as never)} style={{ padding: 6 }}>
      <Ionicons name={name} size={22} color={color.accent} />
    </Pressable>
  );

  return (
    <Screen title="Home" subtitle={new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
      right={<View style={{ flexDirection: "row", gap: 6 }}>
        {icon("search", "Search", "/(tabs)/search")}
        {icon("calendar-outline", "Calendar", "/(tabs)/calendar")}
        {icon("settings-outline", "Settings", "/(tabs)/settings")}
      </View>}
      floating={<Pressable accessibilityRole="button" accessibilityLabel="Quick capture" onPress={() => setCapturing(true)}
        style={[ui.button, { position: "absolute", right: 18, bottom: 16, flexDirection: "row", gap: 6, borderRadius: 26, minHeight: 52 }]}>
        <Ionicons name="add" size={20} color={color.onAccent} /><Text style={ui.buttonText}>Capture</Text>
      </Pressable>}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {data?.sessions.map((session) => <SessionCard key={session.id} session={session} act={act}
        onOpen={session.nodeId ? () => open(session.nodeId!) : undefined} />)}

      <Section title="Coming up" link="Calendar" onLink={() => router.push("/(tabs)/calendar")} />
      {data?.overdue.map((item) => <PlannedRow key={item.key} item={item} tree={data.tree} act={act} />)}
      {data?.upcoming.map((item) => <PlannedRow key={item.key} item={item} tree={data.tree} act={act} />)}
      {data && !data.upcoming.length && !data.overdue.length ? <Text style={ui.muted}>Nothing scheduled. Open an action to schedule it.</Text> : null}

      <Section title="Recent work" />
      {data?.recent.map((item) => <Row key={item.sessionId} title={item.title} onPress={() => open(item.nodeId)}
        meta={[
          `Started ${when(item.startedAt)}`,
          item.endedAt ? `ended ${when(item.endedAt)}` : item.status,
          item.checkpoint ? `\nLast checkpoint: ${item.checkpoint}` : "",
        ].filter(Boolean).join(" · ").replace(" · \n", "\n")} />)}
      {data && !data.recent.length ? <Text style={ui.muted}>Start an action and it will show up here.</Text> : null}

      {data?.suggestions.length ? <Section title="Pick up again" /> : null}
      {data?.suggestions.map((item) => <Row key={item.nodeId} title={item.title} meta={item.reason} onPress={() => open(item.nodeId)} />)}

      {data?.active.length ? <Section title="Most active this week" /> : null}
      <View style={ui.row}>{data?.active.map((area) => <Chip key={area.id} label={`${area.title} · ${formatAmount(undefined, TIME, area.seconds)}`} onPress={() => open(area.id)} />)}</View>

      <CaptureSheet visible={capturing} onClose={() => setCapturing(false)} onSaved={() => void reload()} />
    </Screen>
  );
}
