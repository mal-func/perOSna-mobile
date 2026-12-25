import { useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";

import type { Candidate } from "../db/insights";
import { formatAmount, TIME } from "../db/resources";
import { Button, color, ui, when } from "./ui";

/** One thing to go back to at a time, with enough to decide without opening it. */
export function ReturnFeed({ candidates, onResume, onOpen, onSchedule }: {
  candidates: Candidate[]; onResume: (candidate: Candidate) => void; onOpen: (candidate: Candidate) => void; onSchedule: (candidate: Candidate) => void;
}) {
  const width = useWindowDimensions().width - 36;
  const [page, setPage] = useState(0);
  return (
    <View style={{ gap: 6 }}>
      <View style={ui.header}>
        <Text style={[ui.title, { flex: 1, fontSize: 16 }]}>Return to something</Text>
        <Text style={ui.muted}>{Math.min(page + 1, candidates.length)} of {candidates.length}{candidates.length > 1 ? " · swipe" : ""}</Text>
      </View>
      <ScrollView horizontal pagingEnabled nestedScrollEnabled showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / width))}>
        {candidates.map((item) => (
          <View key={item.nodeId} style={{ width }}>
            <View style={[ui.card, { flex: 1, borderTopWidth: 3, borderTopColor: color.accent, gap: 9 }]}>
              <Text style={ui.label}>{item.reason.toLocaleUpperCase()}</Text>
              <Pressable accessibilityRole="button" onPress={() => onOpen(item)}>
                <Text style={[ui.heading, { fontSize: 21 }]}>{item.title}</Text>
                <Text style={ui.muted}>{item.path}</Text>
              </Pressable>
              {item.lastWorked ? <Text style={ui.text}>Last worked {when(item.lastWorked)}{item.lastSeconds ? ` for ${formatAmount(undefined, TIME, item.lastSeconds)}` : ""}</Text> : null}
              {item.checkpoint ? <Text style={ui.text}>Checkpoint: {item.checkpoint}</Text> : null}
              {item.nextStep ? <Text style={[ui.text, { color: color.text }]}>Next step: {item.nextStep}</Text> : null}
              {item.items.length ? <Text style={ui.muted}>With {item.items.join(", ")}</Text> : null}
              <View style={{ flex: 1 }} />
              {item.type === "action" ? <Button label={item.pausedSessionId ? "Resume" : "Start"} onPress={() => onResume(item)} />
                : <Button label="Look at it" onPress={() => onOpen(item)} />}
              {item.type === "action" ? <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}><Button subtle label="Details" onPress={() => onOpen(item)} /></View>
                <View style={{ flex: 1 }}><Button subtle label="Schedule" onPress={() => onSchedule(item)} /></View>
              </View> : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
