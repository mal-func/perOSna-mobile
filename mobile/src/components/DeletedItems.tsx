import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { listDeleted, restoreDeleted } from "../db/repository";
import { typeLabel } from "./Hierarchy";
import { glide } from "./motion";
import { Chip, Row, ui, useData, when } from "./ui";

/** What was deleted, newest first, each able to come back. */
export function DeletedItems() {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const { data, error, act } = useData(() => listDeleted(db), [db]);
  if (!data?.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Chip label={`${open ? "Hide" : "Show"} deleted (${data.length})`} onPress={() => { glide(); setOpen(!open); }} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {open ? <>
        <Text style={ui.muted}>Restoring brings back the item and what was deleted with it. Cancelled plans and reminders stay cancelled.</Text>
        {data.map((item) => <Row key={item.id} title={item.title} meta={`${typeLabel(item.type)} · deleted ${when(item.deletedAt)}`}
          right={<Chip label="Restore" onPress={() => void act(() => restoreDeleted(db, item.id))} />} />)}
      </> : null}
    </View>
  );
}
