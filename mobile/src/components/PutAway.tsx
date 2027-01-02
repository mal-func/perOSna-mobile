import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { deleteNode, listArchived, listDeleted, restoreDeleted, unarchiveNode } from "../db/repository";
import { typeLabel } from "./Hierarchy";
import { glide } from "./motion";
import { Chip, Row, ui, useData, when } from "./ui";

/** Archived items, each able to come back, and anything an older version only hid when deleting. */
export function PutAway() {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const { data, error, act } = useData(async () => [
    ...(await listArchived(db)).map((item) => ({ ...item, legacy: false, at: item.archivedAt })),
    ...(await listDeleted(db)).map((item) => ({ ...item, legacy: true, at: item.deletedAt })),
  ], [db]);
  if (!data?.length) return null;
  const remove = (id: string, title: string) => Alert.alert(`Delete ${title} for good?`, "This cannot be undone.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete for good", style: "destructive", onPress: () => void act(() => deleteNode(db, id)) },
  ]);
  return (
    <View style={{ gap: 8 }}>
      <Chip label={`${open ? "Hide" : "Show"} archived (${data.length})`} onPress={() => { glide(); setOpen(!open); }} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {open ? data.map((item) => (
        <View key={item.id} style={{ gap: 4 }}>
          <Row title={item.title} meta={`${typeLabel(item.type)} · ${item.legacy ? "deleted" : "archived"} ${when(item.at)}`}
            right={<Chip label="Restore" onPress={() => void act(() => item.legacy ? restoreDeleted(db, item.id) : unarchiveNode(db, item.id))} />} />
          <Text accessibilityRole="button" style={ui.muted} onPress={() => remove(item.id, item.title)}>Delete for good</Text>
        </View>
      )) : null}
    </View>
  );
}
