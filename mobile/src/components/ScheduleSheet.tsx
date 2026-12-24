import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { planItem, type Repeat } from "../db/plan";
import { Button, Chip, DateTimeField, Sheet, ui } from "./ui";

const nextHour = () => { const date = new Date(); date.setHours(date.getHours() + 1, 0, 0, 0); return date; };

export function ScheduleSheet({ visible, nodeId, title, onClose, onSaved }: {
  visible: boolean; nodeId: string; title: string; onClose: () => void; onSaved: (message: string) => void;
}) {
  const db = useSQLiteContext();
  const [start, setStart] = useState(nextHour);
  const [minutes, setMinutes] = useState(60);
  const [repeat, setRepeat] = useState<Repeat>("none");
  const [remind, setRemind] = useState<number | null>(0);
  const [kind, setKind] = useState<"block" | "day" | "deadline">("block");
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [until, setUntil] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    try {
      const message = await planItem(db, {
        nodeId, title, start, durationMinutes: minutes, repeat: kind === "block" ? repeat : "none",
        remindMinutes: kind === "day" ? null : remind, kind, weekdays, until,
      });
      setError(null);
      onSaved(message);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not schedule this.");
    }
  };

  return (
    <Sheet visible={visible} title="Schedule" onClose={onClose}>
      <View style={ui.row}>{([["block", "At a time"], ["day", "On a day"], ["deadline", "Deadline"]] as const).map(([value, label]) =>
        <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View>
      <DateTimeField label="WHEN" value={start} onChange={setStart} dateOnly={kind === "day"} />
      {kind === "block" ? <>
      <Text style={ui.label}>FOR</Text>
      <View style={ui.row}>{([[15, "15m"], [30, "30m"], [60, "1h"], [120, "2h"]] as const).map(([value, label]) =>
        <Chip key={value} label={label} selected={minutes === value} onPress={() => setMinutes(value)} />)}</View>
      <Text style={ui.label}>REPEAT</Text>
      <View style={ui.row}>{(["none", "daily", "weekly", "monthly"] as const).map((value) =>
        <Chip key={value} label={value === "none" ? "Once" : value[0]!.toUpperCase() + value.slice(1)} selected={repeat === value} onPress={() => setRepeat(value)} />)}</View>
      {repeat === "weekly" ? <View style={ui.row}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name, index) =>
        <Chip key={name} label={name} selected={weekdays.includes(index)}
          onPress={() => setWeekdays(weekdays.includes(index) ? weekdays.filter((day) => day !== index) : [...weekdays, index])} />)}</View> : null}
      {repeat !== "none" ? <View style={ui.row}>
        <Chip label="No end date" selected={!until} onPress={() => setUntil(null)} />
        <Chip label="Ends on…" selected={Boolean(until)} onPress={() => setUntil(until ?? new Date(start.getTime() + 30 * 86_400_000))} />
      </View> : null}
      {repeat !== "none" && until ? <DateTimeField label="LAST DAY" value={until} onChange={setUntil} dateOnly /> : null}
      </> : null}
      {kind !== "day" ? <>
      <Text style={ui.label}>REMIND ME</Text>
      <View style={ui.row}>{([[null, "No"], [0, "At start"], [10, "10m before"], [60, "1h before"]] as const).map(([value, label]) =>
        <Chip key={label} label={label} selected={remind === value} onPress={() => setRemind(value)} />)}</View>
      </> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save schedule" onPress={() => void save()} />
    </Sheet>
  );
}
