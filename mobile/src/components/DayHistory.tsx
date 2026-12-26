import { useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { allSessions, childrenOf, loadTree, subtree } from "../db/views";
import { formatAmount, TIME } from "../db/resources";
import { dayHistory } from "../timeline/days";
import { CorrectionSheet } from "./CorrectionSheet";
import { pressed } from "./motion";
import { AREA_ACCENTS, Chip, color, Row, ui, useData, when } from "./ui";

const length = (seconds: number) => formatAmount(undefined, TIME, seconds);

/** When this item was used and for how long, one bar per day worked. */
export function DayHistory({ nodeId }: { nodeId: string }) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState<number | null>(null);
  const [correcting, setCorrecting] = useState<TrackingSession | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const { data, error, reload } = useData(async () => {
    const tree = await loadTree(db);
    const scope = subtree(tree, nodeId);
    return { tree, sessions: (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)) };
  }, [db, nodeId]);
  if (!data) return <Text style={ui.muted}>{error ?? "Loading…"}</Text>;

  const { tree, sessions } = data;
  const days = dayHistory(sessions);
  if (!days.length) return <Text style={ui.muted}>Not worked on yet. Each day you work on it appears here.</Text>;
  // Colour by the part of this item the time went to.
  const node = tree.get(nodeId)!;
  const parts = node.type === "life_area" ? childrenOf(tree, nodeId, "activity") : node.type === "activity" ? childrenOf(tree, nodeId, "action") : [];
  const partOf = (id: string) => parts.findIndex((part) => subtree(tree, part.id).has(id));
  const tint = (id: string) => { const index = partOf(id); return index < 0 ? color.accent : AREA_ACCENTS[index % AREA_ACCENTS.length]!; };
  const peak = Math.max(...days.map((day) => day.seconds));
  const chosen = days.find((day) => day.date === open) ?? days.at(-1)!;
  const total = days.reduce((sum, day) => sum + day.seconds, 0);

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.text}>{days.length} day{days.length === 1 ? "" : "s"} · {sessions.length} session{sessions.length === 1 ? "" : "s"} · {length(total)}</Text>
      <ScrollView horizontal nestedScrollEnabled ref={scroller} showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: true })} contentContainerStyle={{ gap: 8, alignItems: "flex-end" }}>
        {days.slice(-90).map((day) => <Pressable key={day.date} accessibilityRole="button" accessibilityState={{ selected: day.date === chosen.date }}
          accessibilityLabel={`${new Date(day.date).toDateString()}, ${length(day.seconds)}`} onPress={() => setOpen(day.date)}
          style={pressed({ alignItems: "center", gap: 4, width: 46 })}>
          <Text numberOfLines={1} style={[ui.muted, { fontSize: 10 }]}>{length(day.seconds)}</Text>
          <View style={{ width: 24, height: Math.max(8, (day.seconds / peak) * 110), borderRadius: 7, overflow: "hidden", opacity: day.date === chosen.date ? 1 : 0.55, backgroundColor: color.accent }}>
            {day.byNode.map((part) => <View key={part.nodeId} style={{ flex: part.seconds, backgroundColor: tint(part.nodeId) }} />)}
          </View>
          <Text style={[ui.muted, { fontSize: 10, color: day.date === chosen.date ? color.text : color.muted }]}>
            {new Date(day.date).toLocaleDateString([], { day: "numeric", month: "short" })}</Text>
        </Pressable>)}
      </ScrollView>
      {parts.length ? <View style={ui.row}>{parts.filter((part) => days.some((day) => day.byNode.some((use) => subtree(tree, part.id).has(use.nodeId)))).map((part) =>
        <View key={part.id} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(part.id) }} /><Text style={ui.muted}>{part.title}</Text>
        </View>)}</View> : null}
      {sessions.filter((session) => chosen.sessionIds.includes(session.id)).map((session) => <Row key={session.id}
        title={tree.get(session.nodeId!)?.title ?? session.title}
        meta={`${when(session.startedAt)}${session.endedAt ? ` to ${when(session.endedAt)}` : " · still open"}`}
        right={<Chip label="Edit" onPress={() => setCorrecting(session)} />} />)}
      <CorrectionSheet session={correcting} onClose={() => setCorrecting(null)} onSaved={() => void reload()} />
    </View>
  );
}
