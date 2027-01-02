import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { listNoteEntries } from "../db/notes";
import { formatAmount, TIME } from "../db/resources";
import { allSessions } from "../db/views";
import { dayHistory } from "../timeline/days";
import { dateTitle, dayKey, monthGrid, monthTitle } from "../timeline/month";
import { CorrectionSheet } from "./CorrectionSheet";
import { glide, pressed } from "./motion";
import { Chip, color, notifyChanged, ui, useData } from "./ui";

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const length = (seconds: number) => formatAmount(undefined, TIME, seconds);

/**
 * The days an action was worked on, a month at a time. A filled day has tracked
 * work; a pencil mark has a note. Tapping a day shows its notes below; work times only when asked for.
 */
export function ActionCalendar({ nodeId, day, onPick }: { nodeId: string; day: string; onPick: (day: string) => void }) {
  const db = useSQLiteContext();
  const [month, setMonth] = useState(() => ({ year: new Date().getFullYear(), month: new Date().getMonth() }));
  const [times, setTimes] = useState(false);
  const [correcting, setCorrecting] = useState<TrackingSession | null>(null);
  const { data, error, reload } = useData(async () => ({
    sessions: (await allSessions(db)).filter((session) => session.nodeId === nodeId),
    notes: (await listNoteEntries(db, nodeId)).filter((entry) => entry.kind !== "checkpoint"),
  }), [db, nodeId]);
  if (!data) return <Text style={ui.muted}>{error ?? "Loading…"}</Text>;

  const worked = new Map(dayHistory(data.sessions).map((day) => [dayKey(day.date), day]));
  const noted = new Set(data.notes.map((note) => note.date));
  const today = dayKey(Date.now());
  const step = (by: number) => {
    glide();
    setMonth((current) => {
      const next = new Date(current.year, current.month + by, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };
  const use = worked.get(day);
  const changed = () => { void reload(); notifyChanged(); };

  return (
    <View style={[ui.card, { gap: 8 }]}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={12} onPress={() => step(-1)} style={pressed(ui.chip)}><Text style={ui.link}>‹</Text></Pressable>
        <Text style={[ui.itemTitle, { flex: 1, textAlign: "center" }]}>{monthTitle(month.year, month.month)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" hitSlop={12} onPress={() => step(1)} style={pressed(ui.chip)}><Text style={ui.link}>›</Text></Pressable>
      </View>
      <View style={{ flexDirection: "row" }}>
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => <Text key={name} style={[ui.muted, { flex: 1, textAlign: "center", fontSize: 11 }]}>{name}</Text>)}
      </View>
      {monthGrid(month.year, month.month).map((week, index) => <View key={index} style={{ flexDirection: "row" }}>
        {week.map((key, column) => {
          if (!key) return <View key={column} style={{ flex: 1 }} />;
          const on = worked.has(key);
          const note = noted.has(key);
          return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === day }}
            accessibilityLabel={`${dateTitle(key)}${on ? ", worked" : ""}${note ? ", has notes" : ""}`}
            onPress={() => { glide(); onPick(key); }} style={{ flex: 1, alignItems: "center", paddingVertical: 2 }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: on ? color.accent : "transparent",
              borderWidth: key === day ? 2 : key === today ? 1 : 0, borderColor: key === day ? color.text : color.muted }}>
              <Text style={{ color: on ? color.onAccent : color.soft, fontWeight: on ? "800" : "400", fontSize: 13, textDecorationLine: on ? "underline" : "none" }}>{Number(key.slice(8))}</Text>
            </View>
            <Text style={{ fontSize: 9, lineHeight: 11, color: color.soft }}>{note ? "✎" : " "}</Text>
          </Pressable>;
        })}
      </View>)}
      <Text style={ui.muted}>Filled and underlined: worked on. ✎: has a note.</Text>

      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: color.line, paddingTop: 10 }}>
        <Text style={ui.title}>{dateTitle(day)}</Text>
        {use ? <>
          <View style={ui.row}><Chip label={times ? "Hide work times" : `Show work times · ${length(use.seconds)}`} onPress={() => { glide(); setTimes(!times); }} /></View>
          {!times ? null : use.blocks.map((block) => <View key={block.key} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={[ui.muted, { flex: 1 }]}>{clock(block.start)} to {clock(block.end)} · {block.mode === "focus" ? "Focus" : "Background"}</Text>
            <Chip label="Edit times" onPress={() => setCorrecting(data.sessions.find((item) => item.id === block.sessionId) ?? null)} />
          </View>)}
        </> : null}
      </View>
      <CorrectionSheet session={correcting} onClose={() => setCorrecting(null)} onSaved={changed} />
    </View>
  );
}
