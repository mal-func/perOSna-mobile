import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { TimeAxis } from "../../src/components/TimeAxis";
import { Screen, Select, ui, useData, color } from "../../src/components/ui";
import { loadTree } from "../../src/db/views";

/** One axis for everything, opening at now. */
export default function TimelineScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [scope, setScope] = useState<string | null>(null);
  const { data } = useData(async () => [...(await loadTree(db)).values()]
    .filter((node) => node.status === "active" && (node.type === "life_area" || node.type === "activity")), [db]);

  return (
    <Screen title="Timeline" eyebrow="TIME, IN CONTEXT" accent={color.blue} subtitle="See where your time went and what is coming next." right={<View style={{ flexDirection: "row", gap: 14 }}>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={() => router.push("/(tabs)/calendar")}><Text style={ui.link}>Calendar</Text></Pressable>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={() => router.push("/(tabs)/history")}><Text style={ui.link}>History log</Text></Pressable>
    </View>}>
      <Select label="Showing" value={scope} onChange={setScope} options={[{ value: null as string | null, label: "All activity" },
        ...(["life_area", "activity"] as const).flatMap((type) => (data ?? []).filter((node) => node.type === type)
          .map((node) => ({ value: node.id as string | null, label: node.title, group: type === "life_area" ? "LIFE AREAS" : "ACTIVITIES" })))]} />
      <TimeAxis key={scope ?? "all"} nodeId={scope} />
    </Screen>
  );
}
