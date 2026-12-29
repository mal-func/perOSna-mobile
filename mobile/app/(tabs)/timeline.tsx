import { useState } from "react";
import { ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { TimeAxis } from "../../src/components/TimeAxis";
import { Chip, Screen, useData, color } from "../../src/components/ui";
import { loadTree } from "../../src/db/views";

/** One axis for everything, opening at now. */
export default function TimelineScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [scope, setScope] = useState<string | null>(null);
  const { data } = useData(async () => [...(await loadTree(db)).values()]
    .filter((node) => node.status === "active" && (node.type === "life_area" || node.type === "activity")), [db]);

  return (
    <Screen title="Timeline" eyebrow="TIME, IN CONTEXT" accent={color.blue} subtitle="See where your time went, what overlapped and what is coming next.">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        <Chip label="Calendar" onPress={() => router.push("/(tabs)/calendar")} />
        <Chip label="History log" onPress={() => router.push("/(tabs)/history")} />
        <Chip label="All activity" selected={scope === null} onPress={() => setScope(null)} />
        {data?.map((node) => <Chip key={node.id} label={node.title} selected={scope === node.id} onPress={() => setScope(node.id)} />)}
      </ScrollView>
      <TimeAxis key={scope ?? "all"} nodeId={scope} />
    </Screen>
  );
}
