import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { TimeAxis } from "../../src/components/TimeAxis";
import { Chip, Screen, Sheet, ui, useData, color } from "../../src/components/ui";
import { loadTree } from "../../src/db/views";

/** One axis for everything, opening at now. */
export default function TimelineScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [scope, setScope] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const { data } = useData(async () => [...(await loadTree(db)).values()]
    .filter((node) => node.status === "active" && (node.type === "life_area" || node.type === "activity")), [db]);

  return (
    <Screen title="Timeline" eyebrow="TIME, IN CONTEXT" accent={color.blue} subtitle="See where your time went and what is coming next." right={<View style={{ flexDirection: "row", gap: 14 }}>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={() => router.push("/(tabs)/calendar")}><Text style={ui.link}>Calendar</Text></Pressable>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={() => router.push("/(tabs)/history")}><Text style={ui.link}>History log</Text></Pressable>
    </View>}>
      <View style={ui.row}>
        <Chip label={`Showing: ${data?.find((node) => node.id === scope)?.title ?? "All activity"} ▾`} selected={scope !== null} onPress={() => setFiltering(true)} />
        {scope !== null ? <Chip label="✕ Clear" onPress={() => setScope(null)} /> : null}
      </View>
      <TimeAxis key={scope ?? "all"} nodeId={scope} />
      <Sheet visible={filtering} title="Show on the timeline" onClose={() => setFiltering(false)}>
        {([["", "Everything", [{ id: null, title: "All activity" }]],
          ["LIFE AREAS", "", data?.filter((node) => node.type === "life_area") ?? []],
          ["ACTIVITIES", "", data?.filter((node) => node.type === "activity") ?? []]] as const).map(([heading, key, list]) => list.length ? <View key={heading || key} style={{ gap: 8 }}>
          {heading ? <Text style={ui.label}>{heading}</Text> : null}
          <View style={ui.row}>{list.map((node) => <Chip key={node.id ?? "all"} label={node.title} selected={scope === node.id}
            onPress={() => { setScope(node.id); setFiltering(false); }} />)}</View>
        </View> : null)}
      </Sheet>
    </Screen>
  );
}
