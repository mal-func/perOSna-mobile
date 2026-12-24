import { useRef, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";

import type { TimelineCard } from "../db/views";
import { color, ui, when } from "./ui";

/** Past work, scheduled and unplanned actions, scrolled sideways. Opens at "now". */
export function HorizontalTimeline({ cards }: { cards: TimelineCard[] }) {
  const router = useRouter();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const past = cards.filter((card) => card.kind === "done").length;
  if (!cards.length) return <Text style={ui.muted}>Nothing on the timeline yet.</Text>;
  return (
    <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}
      // Card width plus gap; keeps the latest past item in view beside what is next.
      onContentSizeChange={() => scroller.current?.scrollTo({ x: Math.max(0, (past - 1) * 148), animated: false })}>
      {cards.map((card) => {
        const tint = card.detail === "Overdue" ? color.danger : card.kind === "done" ? color.blue : card.kind === "planned" ? color.accent : color.line;
        return (
          <Pressable key={card.key} accessibilityRole="button" onPress={() => router.push(`/node/${card.nodeId}`)}
            style={[ui.card, { width: 140, gap: 4, borderColor: tint, borderStyle: card.kind === "unplanned" ? "dashed" : "solid" }]}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: tint }} />
            <Text style={ui.muted}>{card.when ? when(card.when) : "Unplanned"}</Text>
            <Text numberOfLines={2} style={ui.itemTitle}>{card.title}</Text>
            <Text style={ui.muted}>{card.detail}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
