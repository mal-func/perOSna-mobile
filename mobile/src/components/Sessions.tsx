import { useEffect, useState } from "react";
import { Pulse } from "./motion";
import { Pressable, Text, View } from "react-native";
import type { TrackingSession } from "@perosna/domain";
import { useSQLiteContext } from "expo-sqlite";

import { reviewLocalSession, setPersistentBackground, transitionLocalSession } from "../db/repository";
import { Chip, color, ui, when } from "./ui";

const clock = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60]
  .map((part) => String(part).padStart(2, "0")).join(":");

/** A running or paused session with its controls. */
export function SessionCard({ session, act, onOpen, titleOverride, context }: {
  session: TrackingSession; act: (work: () => Promise<unknown>) => Promise<boolean>; onOpen?: () => void; titleOverride?: string; context?: string;
}) {
  const db = useSQLiteContext();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = session.segments.reduce((total, segment) =>
    total + Math.max(0, ((segment.endedAt ? Date.parse(segment.endedAt) : now) - Date.parse(segment.startedAt)) / 1000), 0);
  const at = () => new Date().toISOString();
  const running = session.status !== "paused";
  return (
    <View style={[ui.card, { borderLeftWidth: 4, borderColor: color.line, borderLeftColor: session.status === "focus" ? color.accent : session.status === "background" ? color.blue : color.muted }]}>
      <Pressable accessibilityRole="button" disabled={!onOpen} onPress={onOpen} style={ui.header}>
        {running ? <Pulse colour={session.status === "focus" ? color.accent : color.blue} /> : null}
        <View style={{ flex: 1 }}>
          <Text style={ui.itemTitle}>{titleOverride ?? session.title}</Text>
          {context ? <Text style={ui.muted}>{context}</Text> : null}
          <Text style={ui.muted}>{session.status === "focus" ? "In focus" : session.status === "background" ? "In background" : "Paused"}{context ? ` · started ${when(session.startedAt)}` : ""}</Text>
        </View>
        <Text style={{ color: color.accent, fontWeight: "700", fontSize: 17, fontVariant: ["tabular-nums"] }}>{clock(elapsed)}</Text>
      </Pressable>
      <View style={ui.row}>
        {running
          ? <Chip label="Pause" onPress={() => void act(() => transitionLocalSession(db, session.id, { action: "pause", at: at() }))} />
          : <Chip label="Resume" onPress={() => void act(() => transitionLocalSession(db, session.id, { action: "resume", mode: "focus", at: at() }))} />}
        {running ? <Chip label={session.status === "focus" ? "To background" : "To focus"}
          onPress={() => void act(() => transitionLocalSession(db, session.id, { action: "set-mode", mode: session.status === "focus" ? "background" : "focus", at: at() }))} /> : null}
        <Chip label="Complete" onPress={() => void act(() => transitionLocalSession(db, session.id, { action: "complete", at: at() }))} />
        {session.status === "background" ? <Chip label="Long-running" selected={session.persistentBackground}
          onPress={() => void act(() => setPersistentBackground(db, session.id, !session.persistentBackground))} /> : null}
        {session.inactivityReviewRecommended ? <Chip label="Still active?" onPress={() => void act(() => reviewLocalSession(db, session.id, at()))} /> : null}
      </View>
    </View>
  );
}
