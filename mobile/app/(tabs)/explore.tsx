import { useState } from "react";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Text, View } from "react-native";

import { AddRow, Chip, Row, Screen, ui, useData, when } from "../../src/components/ui";
import { createNode, restoreNode } from "../../src/db/repository";
import { childrenOf, loadTree, recentWork, subtree } from "../../src/db/views";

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
        return { ...area, activities: childrenOf(tree, area.id, "activity").length, last: recent.find((item) => scope.has(item.nodeId))?.startedAt };
      }),
      archived: [...tree.values()].filter((node) => node.status === "archived"),
    };
  }, [db]);

  return (
    <Screen title="Explore" subtitle="Life areas, activities, actions">
      <View style={ui.row}>
        <Chip label="Search" onPress={() => router.push("/(tabs)/search")} />
        <Chip label="Connections" onPress={() => router.push("/(tabs)/graph")} />
      </View>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <AddRow placeholder="New life area" onAdd={(title) => act(() => createNode(db, { title, nodeType: "life_area" }))} />
      {data?.areas.map((area) => <Row key={area.id} title={area.title} onPress={() => router.push(`/node/${area.id}`)}
        meta={`${area.activities} ${area.activities === 1 ? "activity" : "activities"}${area.last ? ` · last worked ${when(area.last)}` : ""}`} />)}
      {data && !data.areas.length ? <Text style={ui.muted}>Start with a part of life, such as Health or Work.</Text> : null}
      {data?.archived.length ? <Chip label={`${showArchived ? "Hide" : "Show"} archived (${data.archived.length})`} onPress={() => setShowArchived(!showArchived)} /> : null}
      {showArchived ? data?.archived.map((node) => <Row key={node.id} title={node.title} onPress={() => router.push(`/node/${node.id}`)}
        right={<Chip label="Restore" onPress={() => void act(() => restoreNode(db, node.id))} />} />) : null}
    </Screen>
  );
}
