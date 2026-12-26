import { t } from "../theme";
import { useState } from "react";
import { ImageBackground, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import type { Candidate } from "../db/insights";
import { formatAmount, TIME } from "../db/resources";
import { coverSource } from "./Cover";
import { pressed } from "./motion";
import { Button, color, display, Row, Sheet, ui, when } from "./ui";

export interface JumpChoice { key: string; label: string; }
export interface Picture { id: string; title: string; photo?: string; }

/** One thing to go back to at a time, with enough to decide without opening it. */
export function ReturnFeed({ candidates, choices, choice, onChoose, picture, onResume, onOpen, onSchedule }: {
  candidates: Candidate[]; choices: JumpChoice[]; choice: string; onChoose: (key: string) => void;
  /** The life area picture behind a candidate. */
  picture: (nodeId: string) => Picture;
  onResume: (candidate: Candidate) => void; onOpen: (candidate: Candidate) => void; onSchedule: (candidate: Candidate) => void;
}) {
  const width = useWindowDimensions().width - 36;
  const [page, setPage] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const current = choices.find((item) => item.key === choice) ?? choices[0]!;
  return (
    <View style={{ gap: 8 }}>
      <View style={[ui.header, { flexWrap: "wrap" }]}>
        <Text style={{ color: color.text, fontFamily: display, fontSize: 19 }}>Jump back into</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Showing ${current.label}. Change`} onPress={() => setChoosing(true)} style={pressed(ui.chip)}>
          <Text style={[ui.chipText, { fontWeight: "700" }]}>{current.label} ▾</Text>
        </Pressable>
        <Text style={[ui.muted, { flex: 1, textAlign: "right" }]}>{candidates.length ? `${Math.min(page + 1, candidates.length)}/${candidates.length}` : ""}</Text>
      </View>
      <Sheet visible={choosing} title="Jump back into" onClose={() => setChoosing(false)}>
        {choices.map((item) => <Row key={item.key} title={item.label} right={item.key === choice ? <Text style={ui.link}>✓</Text> : undefined}
          onPress={() => { setChoosing(false); setPage(0); onChoose(item.key); }} />)}
      </Sheet>
      {candidates.length ? null : <Text style={ui.muted}>Nothing to show in this view yet.</Text>}
      <ScrollView key={choice} horizontal pagingEnabled nestedScrollEnabled showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / width))}>
        {candidates.map((item) => (
          <View key={item.nodeId} style={{ width }}>
            <View style={[ui.card, { flex: 1, gap: 9, padding: 0, overflow: "hidden" }]}>
              <Pressable accessibilityRole="button" onPress={() => onOpen(item)}>
                <ImageBackground source={coverSource(picture(item.nodeId).title, picture(item.nodeId).id, picture(item.nodeId).photo)} style={{ height: 150, justifyContent: "flex-end" }}>
                  <LinearGradient colors={["transparent", "rgba(20,15,11,0.92)"]} style={{ padding: 14, paddingTop: 40 }}>
                    <Text style={[ui.label, { color: "#F3D9A4" }]}>{item.reason.toLocaleUpperCase()}</Text>
                    <Text style={[ui.heading, { fontSize: 23, color: "#FFF8EC" }]}>{item.title}</Text>
                    <Text style={[ui.muted, { color: "#E6DBC8" }]}>{item.path}</Text>
                  </LinearGradient>
                </ImageBackground>
              </Pressable>
              <View style={{ flex: 1, padding: 14, paddingTop: 0, gap: 9 }}>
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
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
