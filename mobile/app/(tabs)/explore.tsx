import { useState } from "react";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Pressable, Text, View } from "react-native";

import { AddRow, Chip, color, display, Row, Screen, ui, useData, when } from "../../src/components/ui";
import { createNode, restoreNode } from "../../src/db/repository";
import { childrenOf, loadTree, recentWork, subtree } from "../../src/db/views";

/** The atlas: each life area is a region with its pursuits named inside it. */
export default function ExploreScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, act } = useData(async () => {
    const tree = await loadTree(db);
    const recent = await recentWork(db, tree, null, 1000);
    return {
      areas: childrenOf(tree, null, "life_area").map((area) => {
        const scope = subtree(tree, area.id);
        return { ...area, activities: childrenOf(tree, area.id, "activity"), last: recent.find((item) => scope.has(item.nodeId))?.startedAt };
      }),
      archived: [...tree.values()].filter((node) => node.status === "archived"),
    };
  }, [db]);
  const open = (id: string) => router.push(`/node/${id}`);

  return (
    <Screen title="Explore">
      <View style={ui.row}>
        <Chip label="Search" onPress={() => router.push("/(tabs)/search")} />
        <Chip label="Connections" onPress={() => router.push("/(tabs)/graph")} />
      </View>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <AddRow placeholder="New life area" onAdd={(title) => act(() => createNode(db, { title, nodeType: "life_area" }))} />
      {data?.areas.map((area) => <View key={area.id} style={{ borderLeftWidth: 3, borderLeftColor: area.accent ?? color.accent, paddingLeft: 12, paddingVertical: 4, gap: 3 }}>
        <Pressable accessibilityRole="button" onPress={() => open(area.id)}>
          <Text style={{ color: color.text, fontSize: 20, fontFamily: display }}>{area.title}</Text>
          {area.last ? <Text style={ui.muted}>Last worked {when(area.last)}</Text> : null}
        </Pressable>
        {area.activities.length ? <View style={[ui.row, { gap: 4 }]}>
          {area.activities.slice(0, 6).map((activity, index) => <View key={activity.id} style={{ flexDirection: "row", gap: 4 }}>
            {index ? <Text style={[ui.muted, { paddingVertical: 4 }]}>·</Text> : null}
            <Text onPress={() => open(activity.id)} style={[ui.text, { paddingVertical: 4 }]}>{activity.title}</Text>
          </View>)}
          {area.activities.length > 6 ? <Text onPress={() => open(area.id)} style={ui.link}>+{area.activities.length - 6} more</Text> : null}
        </View> : null}
      </View>)}
      {data && !data.areas.length ? <Text style={ui.muted}>Start with a part of life, such as Health or Work.</Text> : null}
      {data?.archived.length ? <Chip label={`${showArchived ? "Hide" : "Show"} archived (${data.archived.length})`} onPress={() => setShowArchived(!showArchived)} /> : null}
      {showArchived ? data?.archived.map((node) => <Row key={node.id} title={node.title} onPress={() => open(node.id)}
        right={<Chip label="Restore" onPress={() => void act(() => restoreNode(db, node.id))} />} />) : null}
    </Screen>
  );
}
