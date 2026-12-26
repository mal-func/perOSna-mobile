import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";

import { finishOccurrence, removeSchedule, reschedule } from "../db/plan";
import { plannedEnd, type PlannedItem, type Tree, pathLabel } from "../db/views";
import { Chip, Row, ui, when } from "./ui";

/** A scheduled time with what can be done about it. */
export function PlannedRow({ item, tree, act, movable, onSeries }: {
  item: PlannedItem; tree: Tree; act: (work: () => Promise<unknown>) => Promise<boolean>; movable?: boolean; onSeries?: (item: PlannedItem) => void;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const late = item.status !== "completed" && plannedEnd(item) < Date.now();
  const pick = (mode: "date" | "time", value: Date, then: (next: Date) => void) => DateTimePickerAndroid.open({
    mode, value, is24Hour: false, onChange: (event, next) => { if (event.type === "set" && next) then(next); },
  });
  const times = item.period
    ? `${when(item.at, true)} to ${when(new Date(plannedEnd(item) - 1), true)}${item.targetSeconds ? ` · target ${+(item.targetSeconds / 3600).toFixed(1)}h` : ""}`
    : when(item.at, item.allDay);
  const move = () => pick("date", new Date(item.at), (day) => {
    if (item.allDay) return void act(() => reschedule(db, item, day));
    pick("time", day, (start) => void act(() => reschedule(db, item, start)));
  });
  return (
    <View style={{ gap: 6 }}>
      <Row title={item.title} onPress={() => router.push(`/node/${item.nodeId}`)}
        meta={[`${times}${late ? " · overdue" : ""}`, item.repeats ? "repeats" : "", pathLabel(tree, item.nodeId)].filter(Boolean).join(" · ")} />
      {item.source === "occurrence" && item.status === "pending" && item.at.slice(0, 10) <= new Date().toISOString().slice(0, 10) ? <View style={ui.row}>
        <Chip label="Done" onPress={() => void act(() => finishOccurrence(db, item.id, "completed"))} />
        <Chip label="Skip" onPress={() => void act(() => finishOccurrence(db, item.id, "skipped"))} />
      </View> : null}
      {movable && item.status === "pending" ? <View style={ui.row}>
        <Chip label="Reschedule" onPress={move} />
        {item.repeats && onSeries ? <Chip label="This and future" onPress={() => onSeries(item)} /> : null}
        {item.source === "schedule" && !late ? <Chip label="Remove" onPress={() => void act(() => removeSchedule(db, item.id))} /> : null}
      </View> : null}
      {item.source === "schedule" && late ? <View style={ui.row}>
        <Chip label="Remove from schedule" onPress={() => void act(() => removeSchedule(db, item.id))} />
      </View> : null}
    </View>
  );
}
