import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { finishOccurrence, removeSchedule } from "../db/plan";
import { plannedEnd, type PlannedItem, type Tree, pathLabel } from "../db/views";
import { Chip, Row, ui, when } from "./ui";

/** A scheduled time with what can be done about it. */
export function PlannedRow({ item, tree, act }: { item: PlannedItem; tree: Tree; act: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const late = item.status !== "completed" && plannedEnd(item) < Date.now();
  return (
    <View style={{ gap: 6 }}>
      <Row title={item.title} onPress={() => router.push(`/node/${item.nodeId}`)}
        meta={[`${when(item.at, item.allDay)}${late ? " · overdue" : ""}`, item.repeats ? "repeats" : "", pathLabel(tree, item.nodeId)].filter(Boolean).join(" · ")} />
      {item.source === "occurrence" && item.status === "pending" && item.at.slice(0, 10) <= new Date().toISOString().slice(0, 10) ? <View style={ui.row}>
        <Chip label="Done" onPress={() => void act(() => finishOccurrence(db, item.id, "completed"))} />
        <Chip label="Skip" onPress={() => void act(() => finishOccurrence(db, item.id, "skipped"))} />
      </View> : null}
      {item.source === "schedule" && late ? <View style={ui.row}>
        <Chip label="Remove from schedule" onPress={() => void act(() => removeSchedule(db, item.id))} />
        <Text style={ui.muted}>or open it to reschedule</Text>
      </View> : null}
    </View>
  );
}
