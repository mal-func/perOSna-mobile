import { useState } from "react";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Text, View } from "react-native";
import { calculateTrackingMetrics } from "@perosna/domain";

import { DeletedItems } from "../../src/components/DeletedItems";
import { CoverTile } from "../../src/components/Cover";
import { AddRow, Chip, color, Row, Screen, ui, useData, when } from "../../src/components/ui";
import { createNode, restoreNode } from "../../src/db/repository";
import { listCovers } from "../../src/db/covers";
import { formatAmount, TIME } from "../../src/db/resources";
import { allSessions, childrenOf, loadTree, sessionLastWorkedAt, subtree } from "../../src/db/views";

/** A wall of life areas: a picture each, with what it has taken. */
export default function ExploreScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, act } = useData(async () => {
    const tree = await loadTree(db);
    const sessions = await allSessions(db);
    return {
      covers: await listCovers(db),
      areas: childrenOf(tree, null, "life_area").map((area) => {
        const scope = subtree(tree, area.id);
        const mine = sessions.filter((session) => session.nodeId && scope.has(session.nodeId));
        return {
          ...area, activities: childrenOf(tree, area.id, "activity").length,
          seconds: calculateTrackingMetrics(mine.flatMap((session) => session.segments),
            { from: "1970-01-01T00:00:00.000Z", to: new Date().toISOString(), trackingStartedAt: null }).uniqueElapsedSeconds,
          last: mine.map(sessionLastWorkedAt).sort().at(-1),
        };
      }),
      archived: [...tree.values()].filter((node) => node.status === "archived"),
    };
  }, [db]);
  const open = (id: string) => router.push(`/node/${id}`);

  return (
    <Screen title="Explore" eyebrow="YOUR WORLD" accent={color.blue} subtitle="Life areas, activities and the small actions that connect them.">
      <View style={ui.row}>
        <Chip label="Search" onPress={() => router.push({ pathname: "/(tabs)/search", params: { scopeNodeId: "" } })} />
        <Chip label="Connections" onPress={() => router.push("/(tabs)/graph")} />
      </View>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <AddRow placeholder="New life area" onAdd={(title) => act(() => createNode(db, { title, nodeType: "life_area" }))} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 14 }}>
        {data?.areas.map((area, index) => <CoverTile key={area.id} index={index} id={area.id} title={area.title} photo={data.covers.get(area.id)}
          accent={area.accent ?? color.accent} onPress={() => open(area.id)}
          lines={[
            `${area.activities} activit${area.activities === 1 ? "y" : "ies"} · ${formatAmount(undefined, TIME, area.seconds)}`,
            area.last ? `Active ${when(area.last)}` : "Not started",
          ]} />)}
      </View>
      {data && !data.areas.length ? <Text style={ui.muted}>Start with a part of life, such as Health or Work.</Text> : null}
      {data?.archived.length ? <Chip label={`${showArchived ? "Hide" : "Show"} archived (${data.archived.length})`} onPress={() => setShowArchived(!showArchived)} /> : null}
      {showArchived ? data?.archived.map((node) => <Row key={node.id} title={node.title} onPress={() => open(node.id)}
        right={<Chip label="Restore" onPress={() => void act(() => restoreNode(db, node.id))} />} />) : null}
      <DeletedItems />
    </Screen>
  );
}
