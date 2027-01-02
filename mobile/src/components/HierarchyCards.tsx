/** An activity is a place: a tall accented card. An action is a task: a compact one with its state. */
import { ImageBackground, Pressable, ScrollView, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";

import { coverSource } from "./Cover";
import { Appear, pressed } from "./motion";
import { color, ui } from "./ui";

export const CardRow = ({ children }: { children: ReactNode }) =>
  <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 18 }}>{children}</ScrollView>;

export function ActivityCard({ index, title, accent, photo, lines, onPress }: {
  index: number; title: string; accent: string; photo?: string; lines: string[]; onPress: () => void;
}) {
  const words = (
    <>
      <Text style={[ui.label, { color: photo ? "#C9D6FF" : accent }]}>ACTIVITY</Text>
      <Text numberOfLines={2} style={[ui.title, { fontSize: 20 }, photo && { color: "#FFFFFF" }]}>{title}</Text>
      {lines.map((line) => <Text key={line} numberOfLines={1} style={[ui.muted, photo && { color: "#DCE1EA" }]}>{line}</Text>)}
    </>
  );
  return (
    <Appear index={index}>
      <Pressable accessibilityRole="button" onPress={onPress}
        style={pressed({ width: 224, minHeight: 178, borderRadius: 22, overflow: "hidden", backgroundColor: color.card, borderTopWidth: 5, borderTopColor: accent })}>
        {photo ? <ImageBackground source={coverSource(title, title, photo)} resizeMode="cover" style={{ flex: 1, justifyContent: "flex-end" }}>
          <LinearGradient colors={["rgba(9,12,16,0.15)", "rgba(9,12,16,0.9)"]} style={{ padding: 12, paddingTop: 48, gap: 3 }}>{words}</LinearGradient>
        </ImageBackground> : <View style={{ flex: 1, justifyContent: "flex-end", padding: 12, gap: 3 }}>{words}</View>}
      </Pressable>
    </Appear>
  );
}

export function ActionCard({ index, title, accent, done, next, meta, onPress }: {
  index: number; title: string; accent: string; done: boolean; next?: string; meta?: string; onPress: () => void;
}) {
  return (
    <Appear index={index}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Action ${title}, ${done ? "done" : "open"}`} onPress={onPress}
        style={pressed({ width: 188, minHeight: 126, borderRadius: 18, borderWidth: 1, borderColor: color.line, borderLeftWidth: 4, borderLeftColor: accent, padding: 15, gap: 8, opacity: done ? 0.65 : 1 })}>
        <Text style={ui.label}>{done ? "☑ DONE" : "☐ ACTION"}</Text>
        <Text numberOfLines={2} style={ui.itemTitle}>{title}</Text>
        {next ? <Text numberOfLines={2} style={ui.muted}>Next: {next}</Text> : meta ? <Text style={ui.muted}>{meta}</Text> : null}
      </Pressable>
    </Appear>
  );
}
