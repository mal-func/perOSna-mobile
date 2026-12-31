import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { quickCapture, type CaptureKind } from "../db/capture";
import { LogResourceSheet } from "./LogResourceSheet";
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

  return (
    <Sheet visible={visible} title="Quick note" onClose={onClose}>
      <View style={ui.row}>{KINDS.map(([value, label]) => <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View>
      <Input autoFocus multiline={kind === "note"} value={title} onChangeText={setTitle} placeholder={kind === "action" ? "What needs doing?" : "What's on your mind?"} />
      {kind === "idea" ? <Input value={body} onChangeText={setBody} multiline placeholder="Details or link (optional)" /> : null}
      {kind === "note" ? <Text style={ui.muted}>Titled with today's date.</Text> : null}
      <Text style={ui.muted}>{place ? `Filed inside ${place}.` : "Filed under Uncategorised. You can move it later."}</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save" disabled={!title.trim()} onPress={() => void save()} />
    </Sheet>
  );
}
