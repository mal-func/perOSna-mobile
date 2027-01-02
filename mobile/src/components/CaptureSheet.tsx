import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { captureActivity, quickCapture, setCaptureActivity, type CaptureKind } from "../db/capture";
import { describeNode, loadTree } from "../db/views";
import { LogResourceSheet } from "./LogResourceSheet";
import { NodePicker } from "./NodePicker";
import { Button, Chip, Input, Sheet, ui } from "./ui";

type CaptureChoice = CaptureKind | "resource";
const KINDS: Array<[CaptureChoice, string]> = [["note", "Note"], ["action", "Action"], ["idea", "Idea or link"], ["resource", "Resource"]];

/** Quick capture. `place` names where it will be filed. */
export function CaptureSheet({ visible, contextId, place, onClose, onSaved }: {
  visible: boolean; contextId?: string | null; place?: string; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [kind, setKind] = useState<CaptureChoice>("note");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [home, setHome] = useState<{ id: string; title: string } | null>(null);
  const [choices, setChoices] = useState<Array<{ id: string; title: string; meta: string }> | null>(null);

  useEffect(() => { if (visible && !contextId) void captureActivity(db).then(setHome).catch(() => undefined); }, [db, visible, contextId]);

  const choose = () => void loadTree(db).then((tree) => setChoices([...tree.values()]
    .filter((node) => node.type === "activity" && node.status === "active")
    .map((node) => ({ id: node.id, title: node.title, meta: describeNode(tree, node.id, node.title).path }))))
    .catch(() => setError("Could not load activities."));
  const keep = async (id: string | null) => {
    await setCaptureActivity(db, id);
    setHome(await captureActivity(db));
    setChoices(null);
  };

  if (kind === "resource") {
    return <LogResourceSheet visible={visible} contextId={contextId} onClose={() => { setKind("note"); onClose(); }} onSaved={() => { setKind("note"); onSaved(); }} />
  }

  const save = async () => {
    try {
      await quickCapture(db, { kind, title, body, contextId });
      setTitle(""); setBody(""); setError(null);
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  };

  // One sheet at a time: two stacked modals are unreliable on Android.
  if (choices) {
    return <NodePicker visible={visible} title="Save quick notes in" options={choices} onClose={() => setChoices(null)}
      onPick={(id) => void keep(id)} extra={{ label: "Use Uncategorised", onPress: () => void keep(null) }} />;
  }
  return (
    <Sheet visible={visible} title="Quick note" onClose={onClose}>
      <View style={ui.row}>{KINDS.map(([value, label]) => <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View>
      <Input autoFocus multiline={kind === "note"} value={title} onChangeText={setTitle} placeholder={kind === "action" ? "What needs doing?" : "What's on your mind?"} />
      {kind === "idea" ? <Input value={body} onChangeText={setBody} multiline placeholder="Details or link (optional)" /> : null}
      {kind === "note" ? <Text style={ui.muted}>Titled with today's date.</Text> : null}
      {contextId ? <Text style={ui.muted}>Filed inside {place}.</Text>
        : <View style={ui.row}><Chip label={`Save in: ${home?.title ?? "Uncategorised"}`} onPress={choose} /></View>}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save" disabled={!title.trim()} onPress={() => void save()} />
    </Sheet>
  );
}
