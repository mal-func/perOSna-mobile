import { useState } from "react";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Text, View } from "react-native";
import { calculateTrackingMetrics } from "@perosna/domain";

import { PutAway } from "../../src/components/PutAway";
import { CoverTile } from "../../src/components/Cover";
import { DragGrid } from "../../src/components/DragGrid";
import { AddRow, Chip, color, Screen, ui, useData, when } from "../../src/components/ui";
import { createNode, setDomainOrder } from "../../src/db/repository";
import { listCovers } from "../../src/db/covers";
import { formatAmount, TIME } from "../../src/db/resources";
import { allSessions, childrenOf, loadTree, sessionLastWorkedAt, subtree } from "../../src/db/views";

/** A wall of domains: a picture each, with what it has taken. */
export default function ExploreScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [dragging, setDragging] = useState(false);
  const [limit, setLimit] = useState(30);
  /** The new order shows at once, while it is being saved. */
  const [order, setOrder] = useState<string[] | null>(null);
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
    };
  }, [db]);
  const open = (id: string) => router.push(`/node/${id}`);
  const areas = order && data ? [...data.areas].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : data?.areas ?? [];

  return (
    <Screen still={dragging} title="Explore" eyebrow="YOUR WORLD" accent={color.blue} subtitle="Domains, activities and the small actions that connect them.">
      <View style={ui.row}>
        <Chip label="Search" onPress={() => router.push({ pathname: "/(tabs)/search", params: { scopeNodeId: "" } })} />
        <Chip label="Connections" onPress={() => router.push("/(tabs)/graph")} />
      </View>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <AddRow placeholder="New domain" onAdd={(title) => act(() => createNode(db, { title, nodeType: "life_area" }))} />
      {areas.length > 1 ? <Text style={ui.muted}>Hold a domain and drag it to move it.</Text> : null}
      <DragGrid items={areas.slice(0, limit)} onDragging={setDragging}
        onReorder={(moved) => {
          const ids = [...moved, ...areas.slice(limit).map((area) => area.id)];
          setOrder(ids); void act(() => setDomainOrder(db, ids)).then((saved) => { if (!saved) setOrder(null); }); }}
        render={(area, index, hold) => <CoverTile width="100%" index={index} id={area.id} title={area.title} photo={data?.covers.get(area.id)}
          accent={area.accent ?? color.accent} onPress={() => open(area.id)} {...hold}
          lines={[
            `${area.activities} activit${area.activities === 1 ? "y" : "ies"} · ${formatAmount(undefined, TIME, area.seconds)}`,
            area.last ? `Active ${when(area.last)}` : "Not started",
          ]} />} />
      {areas.length > limit ? <Chip label={`Show more (${areas.length - limit} left)`} onPress={() => setLimit(limit + 30)} /> : null}
      {data && !data.areas.length ? <Text style={ui.muted}>Start with a part of life, such as Health or Work.</Text> : null}
      <PutAway />
    </Screen>
  );
}
