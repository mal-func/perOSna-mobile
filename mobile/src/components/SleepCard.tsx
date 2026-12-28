import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { formatAmount, TIME } from "../db/resources";
import { endSleep, sleepState, startSleep, type SleepState } from "../db/sleep";
import { CorrectionSheet } from "./CorrectionSheet";
import { Pulse } from "./motion";
import { Button, Chip, color, ui, when } from "./ui";

const seconds = (session: TrackingSession, now: number) => session.segments.reduce((total, segment) =>
  total + Math.max(0, ((segment.endedAt ? Date.parse(segment.endedAt) : now) - Date.parse(segment.startedAt)) / 1000), 0);
const RECENT = 36 * 3600_000;

/** Going to bed and getting up. Times can always be put right afterwards. */
export function SleepCard({ state, act }: { state: SleepState; act: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const db = useSQLiteContext();
  const [correcting, setCorrecting] = useState<TrackingSession | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { active, last } = state;
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <>
      {active ? <View style={[ui.card, { gap: 8, borderLeftWidth: 4, borderLeftColor: color.blue }]}>
        <View style={ui.header}>
          <Pulse colour={color.blue} />
          <Text style={[ui.title, { flex: 1 }]}>Sleeping since {when(active.startedAt)}</Text>
          <Text style={ui.text}>{formatAmount(undefined, TIME, seconds(active, now))}</Text>
        </View>
        <Text style={ui.muted}>Counted as background time, not Focus. It runs until you end it.</Text>
        <Button label="End sleep" onPress={() => void act(() => endSleep(db, active.id))} />
        <View style={ui.row}><Chip label="Woke earlier? End and set the time" onPress={() => void act(async () => {
          // Ended first, so the corrected times close it rather than pausing it.
          await endSleep(db, active.id);
          setCorrecting((await sleepState(db)).last);
        })} /></View>
      </View> : <View style={ui.row}>
        <Chip label="☾ Start sleep" onPress={() => void act(() => startSleep(db))} />
        {last?.endedAt && now - Date.parse(last.endedAt) < RECENT
          ? <Chip label={`Last sleep ${formatAmount(undefined, TIME, seconds(last, now))} · edit`} onPress={() => setCorrecting(last)} /> : null}
      </View>}
      <CorrectionSheet session={correcting} reasonHint="Corrected sleep times" onClose={() => setCorrecting(null)} onSaved={() => void act(async () => undefined)} />
    </>
  );
}
