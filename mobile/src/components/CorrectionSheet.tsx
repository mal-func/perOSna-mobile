import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { correctLocalSession } from "../db/repository";
import { fromDraft, toDraft, type SegmentDraft } from "../timeline/segmentDraft";
import { Button, Chip, DateTimeField, Input, Sheet, ui } from "./ui";

const draftDate = (value: string) => {
  const date = new Date(value.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? new Date() : date;
};
const draftText = (mode: SegmentDraft["mode"], date: Date) => toDraft(mode, date.toISOString(), date.toISOString()).start;

/** Rewrites a session's intervals. The earlier record stays in the audit log. */
export function CorrectionSheet({ session, reasonHint = "", onClose, onSaved }: {
  session: TrackingSession | null; /** Filled in as the reason, when the caller knows why. */ reasonHint?: string;
  onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [reason, setReason] = useState("");
  const [drafts, setDrafts] = useState<SegmentDraft[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason(reasonHint); setError(null);
    setDrafts(session?.segments.map((segment) => toDraft(segment.mode, segment.startedAt, segment.endedAt ?? new Date().toISOString())) ?? []);
  }, [session, reasonHint]);

  const edit = (index: number, change: Partial<SegmentDraft>) =>
    setDrafts((current) => current.map((draft, at) => at === index ? { ...draft, ...change } : draft));
  const save = async () => {
    try {
      if (!drafts.length) throw new Error("Keep at least one segment.");
      await correctLocalSession(db, session!.id, reason, drafts.map(fromDraft));
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the correction.");
    }
  };

  return (
    <Sheet visible={session !== null} title={`Correct: ${session?.title ?? ""}`} onClose={onClose}>
      <Text style={ui.muted}>Segments cannot overlap or end in the future.</Text>
      <Input value={reason} onChangeText={setReason} placeholder="Why is this history being corrected?" />
      {drafts.map((draft, index) => <View key={index} style={{ gap: 8 }}>
        <View style={ui.row}>
          <Chip label="Focus" selected={draft.mode === "focus"} onPress={() => edit(index, { mode: "focus" })} />
          <Chip label="Background" selected={draft.mode === "background"} onPress={() => edit(index, { mode: "background" })} />
          <Chip label="Remove" onPress={() => setDrafts((current) => current.filter((_, at) => at !== index))} />
        </View>
        <DateTimeField label="START" value={draftDate(draft.start)} onChange={(date) => edit(index, { start: draftText(draft.mode, date) })} />
        <DateTimeField label="END" value={draftDate(draft.end)} onChange={(date) => edit(index, { end: draftText(draft.mode, date) })} />
      </View>)}
      <Button subtle label="Add segment" onPress={() => setDrafts((current) => [...current, { mode: "focus", start: current.at(-1)?.end ?? "", end: current.at(-1)?.end ?? "" }])} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save correction" onPress={() => void save()} />
    </Sheet>
  );
}
