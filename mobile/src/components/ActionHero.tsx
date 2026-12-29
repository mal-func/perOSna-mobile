import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { PopIn, Pulse, useSweep } from "./motion";
import { color, display, ui } from "./ui";

export type ActionState = "focus" | "background" | "paused" | "done" | "open";
const WORDS: Record<ActionState, string> = { focus: "IN FOCUS NOW", background: "RUNNING IN BACKGROUND", paused: "PAUSED", done: "DONE", open: "READY TO START" };

/** The top of an action's page: what state it is in, what comes next and how far along it is. */
export function ActionHero({ accent, state, line, next, done, total, stats, description, children }: {
  accent: string; state: ActionState; line: string; next: string | null; done: number; total: number;
  stats: Array<{ label: string; value: string }>; description?: string; children?: ReactNode;
}) {
  const sweep = useSweep(`${done}/${total}`, 700);
  const running = state === "focus" || state === "background";
  const tint = state === "done" ? color.good : state === "background" ? color.blue : accent;
  return (
    <LinearGradient colors={[`${tint}3D`, color.card]} start={{ x: 0, y: 0 }} end={{ x: 0.7, y: 1 }}
      style={{ borderRadius: 24, borderTopLeftRadius: 6, borderWidth: 1, borderColor: `${tint}80`, padding: 16, gap: 12 }}>
      <View style={[ui.header, { gap: 14 }]}>
        <PopIn key={state}>
          <View style={{ width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: tint, alignItems: "center", justifyContent: "center", backgroundColor: state === "done" ? tint : "transparent" }}>
            <Ionicons name={state === "done" ? "checkmark" : running ? "pulse" : state === "paused" ? "pause" : "play"} size={24} color={state === "done" ? color.bg : tint} />
          </View>
        </PopIn>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={[ui.header, { gap: 6 }]}>
            {running ? <Pulse colour={tint} size={8} /> : null}
            <Text style={[ui.label, { color: tint }]}>{WORDS[state]}</Text>
          </View>
          <Text style={ui.muted}>{line}</Text>
        </View>
      </View>
      {next ? <View style={{ gap: 2 }}>
        <Text style={ui.label}>NEXT</Text>
        <Text style={{ color: color.text, fontSize: 19, lineHeight: 25, fontFamily: display }}>{next}</Text>
      </View> : null}
      {total ? <View style={{ gap: 5 }} accessibilityLabel={`${done} of ${total} checkpoints done`}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: color.raised, overflow: "hidden" }}>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: tint, width: `${(done / total) * sweep * 100}%` }} />
        </View>
        <Text style={ui.muted}>{done} of {total} checkpoints done</Text>
      </View> : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        {stats.map((item) => <View key={item.label} style={{ flex: 1, backgroundColor: color.raised, borderRadius: 12, padding: 9, gap: 2 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: color.text, fontSize: 15, fontWeight: "700" }}>{item.value}</Text>
          <Text style={ui.muted}>{item.label}</Text>
        </View>)}
      </View>
      {description ? <Text style={ui.text}>{description}</Text> : null}
      {children}
    </LinearGradient>
  );
}
