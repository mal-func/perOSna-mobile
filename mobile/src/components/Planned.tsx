import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";

import { reschedule, setReminder, settlePlanned } from "../db/plan";
import { plannedEnd, type PlannedItem, type Tree, pathLabel } from "../db/views";
import { Chip, notifyChanged, Row, Sheet, ui, when } from "./ui";

/** Asks for a new day, and a time unless the plan has none. */
export function pickNewTime(item: PlannedItem, move: (start: Date) => void): void {
  const pick = (mode: "date" | "time", value: Date, then: (next: Date) => void) => DateTimePickerAndroid.open({
    mode, value, is24Hour: false, onChange: (event, next) => { if (event.type === "set" && next) then(next); },
  });
  pick("date", new Date(item.at), (day) => item.allDay ? move(day) : pick("time", day, move));
}

/**
 * A planned time. One that has passed asks to be marked Done or Skipped; the
 * rest of what can be done with it is behind "Options".
 */
export function PlannedRow({ item, tree, act, movable }: {
  item: PlannedItem; tree: Tree; act: (work: () => Promise<unknown>) => Promise<boolean>; movable?: boolean;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const late = item.status !== "completed" && plannedEnd(item) < Date.now();
  const [open, setOpen] = useState(false);
  const times = item.period
    ? `${when(item.at, true)} to ${when(new Date(plannedEnd(item) - 1), true)}${item.targetSeconds ? ` · target ${+(item.targetSeconds / 3600).toFixed(1)}h` : ""}`
    : when(item.at, item.allDay);
  const run = (work: () => Promise<unknown>) => { setOpen(false); void act(async () => { await work(); notifyChanged(); }); };
  const move = () => { setOpen(false); pickNewTime(item, (start) => run(() => reschedule(db, item, start))); };
  const remindable = !item.allDay && Date.parse(item.at) > Date.now();
  return (
    <View style={{ gap: 6 }}>
      <Row title={item.title} onPress={() => router.push(`/node/${item.nodeId}`)}
        meta={[`${times}${late ? " · overdue" : ""}`, item.repeats ? "repeats" : "", pathLabel(tree, item.nodeId)].filter(Boolean).join(" · ")}
        right={movable && !late && item.status !== "completed" ? <Chip label="Options" onPress={() => setOpen(true)} /> : undefined} />
      {late ? <View style={ui.row}>
        <Chip label="Done" onPress={() => run(() => settlePlanned(db, item, "done"))} />
        <Chip label="Skipped" onPress={() => run(() => settlePlanned(db, item, "skipped"))} />
        {movable ? <Chip label="Reschedule" onPress={move} /> : null}
      </View> : null}
      {open ? <Sheet visible title={item.title} onClose={() => setOpen(false)}>
        <Row title="Move to another time" onPress={move} />
        <Row title="Skip this time" onPress={() => run(() => settlePlanned(db, item, "skipped"))} />
        {remindable ? <>
          <Text style={ui.label}>REMIND ME</Text>
          <View style={ui.row}>{([[null, "No"], [0, "At start"], [10, "10m before"], [60, "1h before"], [1440, "1 day before"]] as const).map(([minutes, label]) =>
            <Chip key={label} label={label} onPress={() => run(() => setReminder(db, item, minutes))} />)}</View>
        </> : null}
      </Sheet> : null}
    </View>
  );
}
