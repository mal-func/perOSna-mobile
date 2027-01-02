import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Ionicons } from "@expo/vector-icons";

import { ACTIVITY_COLOURS } from "../colours";
import { archiveNode, deleteNode, setAccent, updateNode } from "../db/repository";
import { reconcileScheduledReminders } from "../notifications";
import { CoverControls } from "./Cover";
import { MovePicker } from "./Hierarchy";
import { AREA_ACCENTS, Button, color, Input, Row, Sheet, ui } from "./ui";

/** The "⋮" menu of an item: changing it, rather than using it. */
export function ItemMenu({ node, description, accent, hasPhoto, act, reload }: {
  node: { id: string; title: string; type: string }; description: string; accent: string; hasPhoto: boolean;
  act: (work: () => Promise<unknown>) => Promise<boolean>; reload: () => void;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [open, setOpen] = useState<"menu" | "edit" | "move" | "look" | null>(null);
  const [draft, setDraft] = useState({ title: node.title, description });
  const category = node.type === "life_area" || node.type === "activity";
  const remove = () => {
    setOpen(null);
    Alert.alert(
      category ? "Delete this category and its contents?" : "Delete this item?",
      "This is permanent. Its notes, files, connections and tracked time are erased, and plans and reminders are cancelled. Money and other resource records stay so balances remain correct. To keep the option of bringing it back, archive it instead.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete for good", style: "destructive", onPress: () => void act(async () => {
          await deleteNode(db, node.id);
          router.back();
          await reconcileScheduledReminders(db);
        }) },
      ],
    );
  };
  const archive = () => {
    setOpen(null);
    Alert.alert("Archive this item?", "It is hidden from active views and keeps everything. Bring it back any time from the bottom of Explore.", [
      { text: "Cancel", style: "cancel" },
      { text: "Archive", style: "destructive", onPress: () => void act(() => archiveNode(db, node.id)).then((ok) => { if (ok) router.back(); }) },
    ]);
  };

  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Item options" hitSlop={12} style={{ padding: 6 }}
        onPress={() => { setDraft({ title: node.title, description }); setOpen("menu"); }}>
        <Ionicons name="ellipsis-vertical" size={22} color={color.accent} />
      </Pressable>
      <Sheet visible={open === "menu"} title={node.title} onClose={() => setOpen(null)}>
        <Row title="Edit details" onPress={() => setOpen("edit")} />
        {node.type !== "life_area" ? <Row title="Move to another parent" onPress={() => setOpen("move")} /> : null}
        {category ? <Row title="Colour and picture" onPress={() => setOpen("look")} /> : null}
        <Row title="Archive" onPress={archive} />
        <Row title={category ? "Delete, with everything inside" : "Delete"} onPress={remove} />
      </Sheet>
      <Sheet visible={open === "edit"} title="Edit details" onClose={() => setOpen(null)}>
        <Input value={draft.title} onChangeText={(title) => setDraft({ ...draft, title })} placeholder="Title" />
        {/* A note's text has formatting, which only its own editor keeps. */}
        {node.type === "note" || node.type === "idea" ? <Text style={ui.muted}>To change the text, close this and tap it on the page.</Text>
          : <Input multiline value={draft.description} onChangeText={(text) => setDraft({ ...draft, description: text })} placeholder="Details" />}
        <Button label="Save changes" onPress={() => void act(() => updateNode(db, node.id, draft)).then((ok) => { if (ok) setOpen(null); })} />
      </Sheet>
      <Sheet visible={open === "look"} title="Colour and picture" onClose={() => setOpen(null)}>
        <View style={[ui.row, { flexWrap: "wrap" }]}>
          <Text style={ui.muted}>Colour</Text>
          {(node.type === "activity" ? ACTIVITY_COLOURS : AREA_ACCENTS).map((value, index) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Colour ${index + 1}`} accessibilityState={{ selected: accent === value }}
            onPress={() => void act(() => setAccent(db, node.id, value))} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: value, borderWidth: accent === value ? 3 : 0, borderColor: color.text }} />)}
        </View>
        <CoverControls nodeId={node.id} hasPhoto={hasPhoto} act={act} />
      </Sheet>
      <MovePicker nodeId={node.id} nodeType={node.type} visible={open === "move"} onClose={() => setOpen(null)} onMoved={reload} />
    </>
  );
}
