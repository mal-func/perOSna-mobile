import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { correctLocalSession, recordPastSession, removeSession } from "../db/repository";
import { allSessions, describeNode, loadTree } from "../db/views";
import { changed, focusOverlaps, retime, timeProblem, type Overlap } from "../timeline/edit";
import { NodePicker } from "./NodePicker";
import { Button, Chip, color, DateTimeField, Input, Sheet, ui, when } from "./ui";

type Mode = "focus" | "background";
const DAY = 86_400_000;
const show = (at: number) => when(new Date(at));
const span = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};
const problemText = (cause: unknown) => cause instanceof Error ? cause.message : "Could not save.";

/** Start and end, each with its own date so a session can cross midnight. */
function Times({ start, end, onStart, onEnd }: { start: number; end: number; onStart: (at: number) => void; onEnd: (at: number) => void }) {
  return (
    <>
      <DateTimeField label="START" value={new Date(start)} onChange={(date) => onStart(date.getTime())} />
      <DateTimeField label="END" value={new Date(end)} onChange={(date) => onEnd(date.getTime())} />
      {end <= start && end + DAY > start ? <View style={ui.row}><Chip label="End on the next day" onPress={() => onEnd(end + DAY)} /></View> : null}
    </>
  );
}

const Warnings = ({ overlaps }: { overlaps: Overlap[] }) => overlaps.length ? <View style={[ui.card, { borderColor: color.danger, gap: 4 }]}>
  {overlaps.slice(0, 3).map((item) => <Text key={`${item.title}${item.start}`} style={ui.text}>
    Overlaps Focus on “{item.title}”, {show(item.start)} to {show(item.end)}.</Text>)}
  {overlaps.length > 3 ? <Text style={ui.muted}>And {overlaps.length - 3} more.</Text> : null}
  <Text style={ui.muted}>Change these times, or save anyway and both are kept as Focus.</Text>
</View> : null;

function useSessions(open: boolean) {
  const db = useSQLiteContext();
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  useEffect(() => { if (open) void allSessions(db).then(setSessions).catch(() => setSessions([])); }, [db, open]);
  return sessions;
}

/** Changes when a session started and ended. The earlier record stays in the audit log. */
export function CorrectionSheet({ session, reasonHint = "", onClose, onSaved }: {
  session: TrackingSession | null; /** Filled in as the reason, when the caller knows why. */ reasonHint?: string;
  onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const sessions = useSessions(session !== null);
  const [times, setTimes] = useState({ start: 0, end: 0 });
  const [mode, setMode] = useState<Mode | undefined>(undefined);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(0);

  useEffect(() => {
    if (!session) return;
    const now = Date.now();
    setReason(reasonHint); setError(null); setMode(undefined); setOpened(now);
    setTimes({
      start: Math.min(...session.segments.map((segment) => Date.parse(segment.startedAt))),
      end: Math.max(...session.segments.map((segment) => segment.endedAt ? Date.parse(segment.endedAt) : now)),
    });
  }, [session, reasonHint]);

  if (!session || !opened) return null;
  const running = session.status !== "completed";
  const modes = new Set(session.segments.map((segment) => segment.mode));
  const problem = timeProblem(times.start, times.end, Math.max(Date.now(), opened), show);
  const before = session.segments.map((segment) => ({ mode: segment.mode, startedAt: segment.startedAt, endedAt: segment.endedAt ?? new Date(opened).toISOString() }));
  const after = problem ? before : retime(session, times.start, times.end, opened, mode);
  const difference = changed(before, after);
  const overlaps = problem ? [] : focusOverlaps(sessions, session.id, after, opened);
  const pauses = after.filter((segment, index) => index > 0 && Date.parse(segment.startedAt) > Date.parse(after[index - 1]!.endedAt)).length;

  const save = async () => {
    try {
      await correctLocalSession(db, session.id, reason.trim().length >= 3 ? reason : "Edited times", after, new Date().toISOString(), true);
      onSaved();
      onClose();
    } catch (cause) {
      setError(problemText(cause));
    }
  };

  const remove = () => Alert.alert("Remove from history?", `"${session.title}" is taken off the timeline and its time reads as unrecorded. This cannot be undone.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void removeSession(db, session.id)
      .then(() => { onSaved(); onClose(); }).catch((cause) => setError(problemText(cause))) },
  ]);

  return (
    <Sheet visible title={`Edit times: ${session.title}`} onClose={onClose}>
      {running ? <Text style={ui.text}>This session is still {session.status === "paused" ? "paused" : "running"}. Saving ends it at the end time below.</Text> : null}
      <Times start={times.start} end={times.end} onStart={(start) => setTimes((current) => ({ ...current, start }))} onEnd={(end) => setTimes((current) => ({ ...current, end }))} />
      <View style={ui.row}>
        <Chip label="Focus" selected={mode ? mode === "focus" : modes.size === 1 && modes.has("focus")} onPress={() => setMode("focus")} />
        <Chip label="Background" selected={mode ? mode === "background" : modes.size === 1 && modes.has("background")} onPress={() => setMode("background")} />
      </View>
      {modes.size > 1 && !mode ? <Text style={ui.muted}>It switched between Focus and background; that is kept unless you choose one.</Text> : null}
      {problem ? <Text style={ui.error}>{problem}</Text> : <Text style={ui.muted}>
        {span(after.reduce((sum, item) => sum + Date.parse(item.endedAt) - Date.parse(item.startedAt), 0))} counted
        {pauses ? ` · ${pauses} pause${pauses === 1 ? "" : "s"} kept` : ""}
        {difference.added >= 60_000 ? ` · ${span(difference.added)} added` : ""}
        {difference.freed >= 60_000 ? ` · ${span(difference.freed)} removed, shown as unaccounted unless something else covers it` : ""}
      </Text>}
      <Warnings overlaps={overlaps} />
      <Input value={reason} onChangeText={setReason} placeholder="Note on why (optional)" />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label={overlaps.length ? "Save anyway" : "Save"} disabled={Boolean(problem)} onPress={() => void save()} />
      <Button subtle label="Cancel" onPress={onClose} />
      <Text accessibilityRole="button" style={[ui.link, { color: color.danger, textAlign: "center", paddingVertical: 6 }]} onPress={remove}>Remove from history</Text>
    </Sheet>
  );
}

/** Says what was happening during unaccounted time. */
export function RecordTimeSheet({ gap, onClose, onSaved }: {
  gap: { start: number; end: number } | null; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const sessions = useSessions(gap !== null);
  const [times, setTimes] = useState({ start: 0, end: 0 });
  const [mode, setMode] = useState<Mode>("focus");
  const [chosen, setChosen] = useState<{ id: string; title: string } | null>(null);
  const [actions, setActions] = useState<Array<{ id: string; title: string; meta: string }>>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!gap) return;
    setTimes({ start: gap.start, end: gap.end }); setMode("focus"); setChosen(null); setError(null); setPicking(false);
    void loadTree(db).then((tree) => setActions([...tree.values()]
      .filter((node) => (node.type === "action" || node.type === "task") && node.status === "active")
      .map((node) => ({ id: node.id, title: node.title, meta: describeNode(tree, node.id, node.title).path }))))
      .catch((cause) => setError(problemText(cause)));
  }, [db, gap]);

  if (!gap || !times.end) return null;
  const problem = timeProblem(times.start, times.end, Date.now(), show);
  const segment = { mode, startedAt: new Date(times.start).toISOString(), endedAt: new Date(times.end).toISOString() };
  const overlaps = problem ? [] : focusOverlaps(sessions, null, [segment], Date.now());
  const save = async () => {
    try {
      if (!chosen) throw new Error("Choose what you were doing.");
      await recordPastSession(db, { nodeId: chosen.id, ...segment });
      onSaved();
      onClose();
    } catch (cause) {
      setError(problemText(cause));
    }
  };

  // One sheet at a time: two stacked modals are unreliable on Android.
  if (picking) {
    return <NodePicker visible title="What were you doing?" options={actions} onClose={() => setPicking(false)}
      onPick={(id) => { setChosen(actions.find((item) => item.id === id)!); setPicking(false); }} />;
  }
  return (
    <Sheet visible title="Record this time" onClose={onClose}>
      <View style={ui.row}><Chip label={chosen?.title ?? "Choose an action"} selected={Boolean(chosen)} onPress={() => setPicking(true)} /></View>
      <View style={ui.row}>
        <Chip label="Focus" selected={mode === "focus"} onPress={() => setMode("focus")} />
        <Chip label="Background" selected={mode === "background"} onPress={() => setMode("background")} />
      </View>
      <Times start={times.start} end={times.end} onStart={(start) => setTimes((current) => ({ ...current, start }))} onEnd={(end) => setTimes((current) => ({ ...current, end }))} />
      {problem ? <Text style={ui.error}>{problem}</Text> : <Text style={ui.muted}>{span(times.end - times.start)} will be recorded. Any of the gap left over stays unaccounted.</Text>}
      <Warnings overlaps={overlaps} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label={overlaps.length ? "Save anyway" : "Save"} disabled={Boolean(problem)} onPress={() => void save()} />
      <Button subtle label="Cancel" onPress={onClose} />
    </Sheet>
  );
}
