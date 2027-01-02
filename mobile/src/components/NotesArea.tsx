import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Ionicons } from "@expo/vector-icons";

import { createDatedNote, listNoteEntries, saveNote, type NoteEntry } from "../db/notes";
import { dateTitle, dayFromKey, dayKey } from "../timeline/month";
import { fromPlain, toggleCheck } from "../richText";
import { RichEditor, type RichEditorRef } from "./RichEditor";
import { RichText } from "./RichText";
import { addCheckpoint, changeCheckpoint, deleteNode, renameCheckpoint, updateNode } from "../db/repository";
import { glide, pressed } from "./motion";
import { AddRow, Button, Chip, color, DateTimeField, Input, notifyChanged, Section, Sheet, ui, when } from "./ui";

type Editing = NoteEntry | { kind: "left"; reentryNote: string; nextStep: string };

const message = (cause: unknown) => cause instanceof Error ? cause.message : "Could not save that.";

/** Edits one entry. Saving, removing and closing are separate controls. */
export function EntryEditor({ nodeId, nodeTitle, entry, onClose, onChanged, onOpen, onRemoved }: {
  nodeId: string; nodeTitle: string; entry: Editing | null;
  onClose: () => void; onChanged: () => void; onOpen?: (id: string) => void; /** Called after removal in place of onChanged. */ onRemoved?: () => void;
}) {
  const db = useSQLiteContext();
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const editor: RichEditorRef = useRef(null);
  useEffect(() => {
    setError(null);
    setFirst(entry ? entry.kind === "left" ? entry.reentryNote : entry.title : "");
    setSecond(entry ? entry.kind === "left" ? entry.nextStep : entry.details ?? "" : "");
    setDate(entry && entry.kind !== "left" ? entry.date : "");
    // Keyed by which entry it is, so a re-render never overwrites what is being typed.
  }, [entry?.kind, entry && "id" in entry ? entry.id : null]);

  const run = async (work: () => Promise<unknown>, after = onChanged) => {
    try {
      await work();
      after();
      onClose();
    } catch (cause) {
      setError(message(cause));
    }
  };
  if (!entry) return null;
  const save = () => run(async () => {
    if (entry.kind === "left") return updateNode(db, nodeId, { title: nodeTitle, reentryNote: first, nextStep: second });
    if (entry.kind === "checkpoint") return renameCheckpoint(db, entry.id, first);
    // Asked of the field itself, so the last keystroke is never missed.
    const rich = await editor.current?.getHTML();
    return saveNote(db, entry, { title: first, text: second, date, rich });
  });
  const remove = () => {
    if (entry.kind === "left") return;
    const checkpoint = entry.kind === "checkpoint";
    Alert.alert(checkpoint ? "Remove checkpoint?" : `Remove this ${entry.kind}?`,
      checkpoint ? entry.title : `${(entry.details || entry.title).slice(0, 80)}\n\nThis is permanent.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => void run(() => checkpoint ? changeCheckpoint(db, entry.id, "remove") : deleteNode(db, entry.id), onRemoved ?? onChanged) },
      ]);
  };

  return (
    <Sheet visible title={entry.kind === "left" ? "Where you left off" : `Edit ${entry.kind}`} onClose={onClose} action={{ label: "Save", onPress: () => void save() }}>
      {entry.kind === "left" ? <>
        <Input multiline value={first} onChangeText={setFirst} placeholder="What happened, what was on your mind" />
        <Input value={second} onChangeText={setSecond} placeholder="Next step" />
      </> : entry.kind === "checkpoint" ? <Input value={first} onChangeText={setFirst} placeholder="Checkpoint" /> : <>
        {/* Notes written here are titled by their date; an older typed title stays editable. */}
        {!entry.dateTitled ? <Input value={first} onChangeText={setFirst} placeholder="Title" /> : null}
        <RichEditor key={entry.id} editor={editor} initial={entry.rich ?? fromPlain(entry.details ?? "")} placeholder="Write here" />
        {date ? <DateTimeField dateOnly label="DATE" value={dayFromKey(date)} onChange={(next) => setDate(dayKey(next))} /> : null}
      </>}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button subtle label="Cancel" onPress={onClose} />
      {entry.kind !== "left" ? <View style={[ui.row, { justifyContent: "space-between" }]}>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={remove}><Text style={[ui.link, { color: color.danger }]}>Remove {entry.kind}</Text></Pressable>
        {onOpen && entry.kind !== "checkpoint" ? <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { onClose(); onOpen(entry.id); }}>
          <Text style={ui.link}>Attachments and more</Text></Pressable> : null}
      </View> : null}
    </Sheet>
  );
}

/** Opens a full editor; nothing is kept until it is saved. */
export function NoteComposer({ label, onAdd }: { label: string; onAdd: (rich: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const editor: RichEditorRef = useRef(null);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const rich = await editor.current?.getHTML();
    if (rich && await onAdd(rich)) setOpen(false);
    setBusy(false);
  };
  const discard = () => setOpen(false);
  // Closing by a stray tap must not lose what was written.
  const close = async () => {
    const written = (await editor.current?.getHTML())?.replace(/<[^>]*>/g, "").trim();
    if (!written) return discard();
    Alert.alert("Discard this note?", undefined, [{ text: "Keep writing", style: "cancel" }, { text: "Discard", style: "destructive", onPress: discard }]);
  };
  return <>
    <Button subtle label={label} onPress={() => setOpen(true)} />
    {open ? <Sheet visible title="New note" onClose={() => void close()} action={{ label: "Save note", disabled: busy, onPress: () => void save() }}>
      <RichEditor editor={editor} initial="" placeholder="Write here" autoFocus />
    </Sheet> : null}
  </>;
}

/** Everything written about an action: where you left off, checkpoints, notes and ideas. */
export function NotesArea({ accent, day, onToday, nodeId, nodeTitle, archived, reentryNote, nextStep, refreshKey, onChanged }: {
  accent: string; /** Notes and ideas shown, and added, are this day's. Checkpoints show with today's. */ day: string; onToday: () => void; nodeId: string; nodeTitle: string; archived: boolean; reentryNote: string; nextStep: string;
  refreshKey: unknown; onChanged: () => void;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [entries, setEntries] = useState<NoteEntry[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [adding, setAdding] = useState<"note" | "checkpoint">("note");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setEntries(await listNoteEntries(db, nodeId)); } catch (cause) { setError(message(cause)); }
  }, [db, nodeId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => { void load(); }, [load, refreshKey]);

  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setError(null);
      // Cards slide in and out rather than jumping.
      glide();
      await load();
      onChanged();
      notifyChanged();
      return true;
    } catch (cause) {
      setError(message(cause));
      return false;
    }
  };
  const checkpoints = entries.filter((item) => item.kind === "checkpoint");
  const done = checkpoints.filter((item) => item.completedAt).length;
  const today = day === dayKey(Date.now());
  const shown = entries.filter((item) => item.kind === "checkpoint" ? today : item.date === day);
  const left = Boolean(reentryNote || nextStep);

  return (
    <View style={{ gap: 9 }}>
      <Section title="Notes" link={today ? undefined : "Back to today"} onLink={onToday} />
      <Text style={ui.muted}>{today ? "Today" : dateTitle(day)}</Text>
      {today && checkpoints.length ? <Text style={ui.muted}>Checkpoints: {done} of {checkpoints.length} done</Text> : null}
      {today && (left || !archived) ? <Pressable accessibilityRole="button" accessibilityLabel="Edit where you left off" disabled={archived}
        onPress={() => setEditing({ kind: "left", reentryNote, nextStep })} style={pressed([ui.card, { gap: 3, borderStyle: "dashed", borderColor: `${accent}80` }])}>
        <Text style={ui.label}>WHERE YOU LEFT OFF</Text>
        {reentryNote ? <Text style={ui.text}>{reentryNote}</Text> : null}
        {nextStep ? <Text style={[ui.text, { color: color.text }]}>Next step: {nextStep}</Text> : null}
        {!left ? <Text style={ui.muted}>Tap to note what happened and what comes next.</Text> : null}
      </Pressable> : null}
      {shown.map((entry) => <View key={entry.id} style={[ui.card, { flexDirection: "row", alignItems: "flex-start", gap: 10 },
        entry.kind === "checkpoint" ? { borderRadius: 26, paddingVertical: 11 } : { borderLeftWidth: 4, borderLeftColor: accent },
        entry.completedAt ? { opacity: 0.65 } : null]}>
        {entry.kind === "checkpoint" ? <Pressable disabled={archived} hitSlop={12} accessibilityRole="checkbox"
          accessibilityLabel={`Checkpoint ${entry.title}`} accessibilityState={{ checked: Boolean(entry.completedAt) }}
          onPress={() => void act(() => changeCheckpoint(db, entry.id, entry.completedAt ? "reopen" : "complete"))}>
          <Ionicons name={entry.completedAt ? "checkbox" : "square-outline"} size={22} color={color.accent} />
        </Pressable> : null}
        <Pressable accessibilityRole="button" disabled={archived} onPress={() => setEditing(entry)} style={pressed({ flex: 1, gap: 3 })}>
          {entry.kind === "checkpoint" ? <Text style={[ui.text, { color: color.text }, entry.completedAt ? { textDecorationLine: "line-through" } : null]}>{entry.title}</Text> : <>
            <Text style={ui.label}>{entry.dateTitled ? `${entry.title} · ${new Date(entry.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : entry.title}</Text>
            {entry.rich ? <RichText html={entry.rich} onToggle={archived ? undefined : (index) => void act(() =>
              saveNote(db, entry, { text: "", date: entry.date, rich: toggleCheck(entry.rich!, index) }))} />
              : entry.details ? <Text style={[ui.text, { color: color.text }]}>{entry.details}</Text> : null}
          </>}
          {entry.completedAt ? <Text style={ui.muted}>Done {when(entry.completedAt)}</Text> : null}
          {entry.kind === "idea" ? <Text style={ui.muted}>Idea</Text> : null}
        </Pressable>
      </View>)}
      {!shown.some((item) => item.kind !== "checkpoint") ? <Text style={ui.muted}>{today ? "No notes today." : "No notes on this day."} Pick a date in the calendar to see others.</Text> : null}
      {!archived ? <>
        {today ? <View style={ui.row}>
          <Chip label="Note" selected={adding === "note"} onPress={() => setAdding("note")} />
          <Chip label="Checkpoint" selected={adding === "checkpoint"} onPress={() => setAdding("checkpoint")} />
        </View> : null}
        {adding === "note" || !today ? <NoteComposer key={day} label={today ? "New note" : "Add a note for this day"} onAdd={(rich) => act(() => createDatedNote(db, nodeId, "", day, rich))} />
          : <AddRow placeholder="Add a checkpoint, then press done" onAdd={(title) => act(() => addCheckpoint(db, nodeId, title))} />}
      </> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <EntryEditor nodeId={nodeId} nodeTitle={nodeTitle} entry={editing} onClose={() => setEditing(null)}
        onChanged={() => { void load(); onChanged(); notifyChanged(); }} onOpen={(id) => router.push(`/node/${id}`)} />
    </View>
  );
}
