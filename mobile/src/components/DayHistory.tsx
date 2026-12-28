import { t } from "../theme";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { allSessions, childrenOf, loadTree, subtree } from "../db/views";
import { formatAmount, TIME } from "../db/resources";
import { dayHistory, recentDays, type Block } from "../timeline/days";
import { colourOf } from "../colours";
import { CorrectionSheet } from "./CorrectionSheet";
import { Appear, glide, Grow, pressed } from "./motion";
import { Chip, color, display, ui, useData, when } from "./ui";

const length = (seconds: number) => formatAmount(undefined, TIME, seconds);
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** An hour is this wide; short work stays wide enough to tap. */
const HOUR_WIDTH = 84;
const width = (block: Block) => Math.min(340, Math.max(34, ((block.end - block.start) / 3_600_000) * HOUR_WIDTH));
const RECENT = 28;

/**
 * This item's own timeline: every stretch of work laid end to end, day after
 * day, with nothing in between. Focus is solid; background is outlined.
 */
export function DayHistory({ nodeId }: { nodeId: string }) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<TrackingSession | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const settled = useRef(false);
  const { data, error, reload } = useData(async () => {
    const tree = await loadTree(db);
    const scope = subtree(tree, nodeId);
    return { tree, sessions: (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)) };
  }, [db, nodeId]);
  if (!data) return <Text style={ui.muted}>{error ?? "Loading…"}</Text>;

  const { tree, sessions } = data;
  const days = dayHistory(sessions);
  if (!days.length) return <Text style={ui.muted}>Not worked on yet. Each stretch of work appears here.</Text>;
  // Colour by the part of this item the time went to.
  const node = tree.get(nodeId)!;
  const parts = node.type === "life_area" ? childrenOf(tree, nodeId, "activity") : node.type === "activity" ? childrenOf(tree, nodeId, "action") : [];
  const scopes = parts.map((part) => subtree(tree, part.id));
  const mine = colourOf(tree, nodeId) ?? color.accent;
  const tint = (id: string | null) => colourOf(tree, id) ?? mine;
  // A legend is only worth showing when the colours tell the parts apart.
  const varied = new Set(parts.map((part) => tint(part.id))).size > 1;
  const shown = days.slice(-60);
  const blocks = shown.flatMap((day) => day.blocks);
  const chosen = blocks.find((block) => block.key === open) ?? blocks.at(-1)!;
  const session = sessions.find((item) => item.id === chosen.sessionId)!;
  const total = days.reduce((sum, day) => sum + day.seconds, 0);
  const recent = recentDays(days, RECENT);
  const often = recent.filter((day) => day.seconds > 0).length;
  const peak = Math.max(1, ...recent.map((day) => day.seconds));

  return (
    <View style={[ui.card, { gap: 12 }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {([[String(days.length), days.length === 1 ? "day" : "days"], [String(sessions.length), sessions.length === 1 ? "session" : "sessions"], [length(total), "in all"]] as const)
          .map(([value, label], index) => <Appear key={label} index={index} style={{ alignItems: "center", flex: 1 }}>
            <Text style={{ color: color.text, fontFamily: display, fontSize: 22 }}>{value}</Text><Text style={ui.muted}>{label}</Text>
          </Appear>)}
      </View>

      <View accessible accessibilityLabel={`Worked on ${often} of the last ${RECENT} days`} style={{ gap: 5 }}>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {recent.map((day) => <View key={day.date} style={{ flex: 1, aspectRatio: 0.7, borderRadius: 3, backgroundColor: day.seconds ? mine : color.raised,
            opacity: day.seconds ? 0.4 + 0.6 * (day.seconds / peak) : 1 }} />)}
        </View>
        <Text style={ui.muted}>Worked on {often} of the last {RECENT} days</Text>
      </View>

      <ScrollView horizontal nestedScrollEnabled ref={scroller} showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => { if (!settled.current) { settled.current = true; scroller.current?.scrollToEnd({ animated: true }); } }}
        contentContainerStyle={{ gap: 14 }}>
        {shown.map((day) => <View key={day.date} style={{ gap: 6 }}>
          <Text style={[ui.muted, { color: color.soft, fontWeight: "700" }]}>{new Date(day.date).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</Text>
          <Text style={[ui.muted, { fontSize: 11 }]}>{length(day.seconds)}</Text>
          <View style={{ flexDirection: "row", gap: 3, borderTopWidth: 2, borderTopColor: color.line, paddingTop: 6 }}>
            {day.blocks.map((block, index) => {
              const quiet = block.mode === "background";
              const on = block.key === chosen.key;
              const title = (block.nodeId && tree.get(block.nodeId)?.title) || "Removed";
              return <Grow key={block.key} index={index}>
                <Pressable accessibilityRole="button" accessibilityState={{ selected: on }}
                  accessibilityLabel={`${quiet ? "Background " : ""}${title}, ${when(new Date(block.start))}, ${length((block.end - block.start) / 1000)}`}
                  onPress={() => { glide(); setOpen(block.key); }} style={pressed({ width: width(block), gap: 4 })}>
                  <View style={{ height: 52, borderRadius: 9, justifyContent: "center", paddingHorizontal: 6, overflow: "hidden",
                    backgroundColor: quiet ? "transparent" : tint(block.nodeId), borderWidth: on ? 3 : quiet ? 1.5 : 0,
                    borderColor: on ? color.text : tint(block.nodeId), borderStyle: quiet ? "dashed" : "solid" }}>
                    {width(block) > 58 ? <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: "700", color: quiet ? color.soft : t("#1A130B") }}>{title}</Text> : null}
                  </View>
                  <Text numberOfLines={1} style={[ui.muted, { fontSize: 9 }]}>{width(block) > 46 ? clock(block.start) : ""}</Text>
                </Pressable>
              </Grow>;
            })}
          </View>
        </View>)}
      </ScrollView>

      {varied ? <View style={ui.row}>{parts.map((part, index) => days.some((day) => day.blocks.some((block) => block.nodeId && scopes[index]!.has(block.nodeId)))
        ? <View key={part.id} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(part.id) }} /><Text style={ui.muted}>{part.title}</Text>
        </View> : null)}</View> : null}

      <Appear key={chosen.key} style={{ backgroundColor: color.raised, borderRadius: 12, padding: 12, gap: 6 }}>
        <Text style={ui.itemTitle}>{(chosen.nodeId && tree.get(chosen.nodeId)?.title) || session.title}</Text>
        <Text style={ui.text}>{when(new Date(chosen.start))} to {clock(chosen.end)} · {length((chosen.end - chosen.start) / 1000)}</Text>
        <Text style={ui.muted}>{chosen.mode === "focus" ? "In focus" : "In background"}{session.endedAt ? "" : " · still open"}</Text>
        <View style={ui.row}><Chip label="Edit history" onPress={() => setCorrecting(session)} /></View>
      </Appear>
      <CorrectionSheet session={correcting} onClose={() => setCorrecting(null)} onSaved={() => void reload()} />
    </View>
  );
}
