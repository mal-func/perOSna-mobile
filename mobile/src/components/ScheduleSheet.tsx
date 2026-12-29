import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { changeFromHere, planItem, reminderChoiceFromOffset, type PlanInput, type Repeat } from "../db/plan";
import type { Availability } from "../db/repository";
import { insideWindow, windowsLabel } from "./UsualTimes";
import { Button, Chip, DateTimeField, Input, Sheet, ui } from "./ui";

const nextHour = () => { const date = new Date(); date.setHours(date.getHours() + 1, 0, 0, 0); return date; };
const inDays = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000);
type Kind = NonNullable<PlanInput["kind"]>;

/** `series` replaces a repeating plan from one of its occurrences onwards. */
export interface Series {
  occurrenceId: string; at: string; repeat: Repeat; interval: number; minutes: number; weekdays: number[]; reminderOffsetSeconds: number | null;
}

export function ScheduleSheet({ visible, nodeId, title, usual, series, initialStart, onClose, onSaved }: {
  visible: boolean; nodeId: string; title: string; usual?: Availability[] | null; series?: Series | null; initialStart?: Date;
  onClose: () => void; onSaved: (message: string) => void;
}) {
  const db = useSQLiteContext();
  const [picked, setStart] = useState<Date | null>(null);
  const [fallback] = useState(() => initialStart ?? nextHour());
  const start = picked ?? (series ? new Date(series.at) : fallback);
  const [minutes, setMinutes] = useState(series?.minutes ?? 60);
  const [repeat, setRepeat] = useState<Repeat>(series?.repeat ?? "none");
  const [everyText, setEvery] = useState(String(series?.interval ?? 1));
  const [remind, setRemind] = useState<number | null | "custom">(() => reminderChoiceFromOffset(series?.reminderOffsetSeconds));
  const [remindAt, setRemindAt] = useState<Date | null>(() =>
    series && series.reminderOffsetSeconds !== null
      ? new Date(Date.parse(series.at) - series.reminderOffsetSeconds * 1000) : null
  );
  const [chosenKind, setKind] = useState<Kind>("block");
  const kind = series ? "block" : chosenKind;
  const [weekdays, setWeekdays] = useState<number[]>(series?.weekdays ?? []);
  const [until, setUntil] = useState<Date | null>(null);
  const [periodEnd, setPeriodEnd] = useState<Date | null>(null);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);

  // A custom reminder keeps its lead time when the start moves.
  const moveStart = (next: Date) => {
    if (remindAt) setRemindAt(new Date(remindAt.getTime() + next.getTime() - start.getTime()));
    setStart(next);
  };

  const save = async () => {
    try {
      const every = Number(everyText || "1");
      if (!Number.isInteger(every) || every < 1 || every > 365) throw new Error("Repeat every 1 to 365.");
      const hours = target.trim() ? Number(target.replace(",", ".")) : null;
      if (hours !== null && !(hours > 0)) throw new Error("Enter the target as hours above zero.");
      const input: PlanInput = {
        nodeId, title, start, durationMinutes: minutes, repeat: kind === "block" ? repeat : "none",
        remindMinutes: kind === "day" || kind === "period" || remind === null ? null
          : remind === "custom" ? Math.round((start.getTime() - (remindAt ?? start).getTime()) / 60_000) : remind,
        kind, weekdays, until, interval: every, periodEnd: periodEnd ?? inDays(start, 7), targetHours: hours,
      };
      if (input.remindMinutes !== null && input.remindMinutes < 0) throw new Error("The reminder must be before the start.");
      if (series && input.repeat === "none") throw new Error("Choose how it repeats, or use Stop repeating.");
      const message = series ? await changeFromHere(db, series.occurrenceId, input) : await planItem(db, input);
      setError(null);
      setStart(null);
      onSaved(message);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not schedule this.");
    }
  };
  const unit = { daily: "days", weekly: "weeks", monthly: "months", none: "" }[repeat];

  return (
    <Sheet visible={visible} title={series ? "Change this and future" : "Schedule"} onClose={onClose}>
      {series ? null : <View style={ui.row}>{([["block", "At a time"], ["day", "On a day"], ["deadline", "Deadline"], ["period", "Period"]] as const).map(([value, label]) =>
        <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View>}
      <DateTimeField label={kind === "period" ? "FIRST DAY" : "WHEN"} value={start} onChange={moveStart} dateOnly={kind === "day" || kind === "period"} />
      {kind === "period" ? <>
        <DateTimeField label="LAST DAY" value={periodEnd ?? inDays(start, 7)} onChange={setPeriodEnd} dateOnly />
        <Input value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="Target hours (optional)" />
      </> : null}
      {usual?.length && kind === "block" ? <Text style={usual.some((window) => insideWindow(window, start, minutes)) ? ui.muted : ui.error}>
        {usual.some((window) => insideWindow(window, start, minutes)) ? "Within" : "Outside"} the usual times: {windowsLabel(usual)}.
      </Text> : null}
      {kind === "block" ? <>
        <Text style={ui.label}>FOR</Text>
        <View style={ui.row}>{([[15, "15m"], [30, "30m"], [60, "1h"], [120, "2h"], [240, "4h"]] as const).map(([value, label]) =>
          <Chip key={value} label={label} selected={minutes === value} onPress={() => setMinutes(value)} />)}</View>
        <Text style={ui.label}>REPEAT</Text>
        <View style={ui.row}>{(["none", "daily", "weekly", "monthly"] as const).map((value) =>
          <Chip key={value} label={value === "none" ? "Once" : value[0]!.toUpperCase() + value.slice(1)} selected={repeat === value} onPress={() => setRepeat(value)} />)}</View>
        {repeat !== "none" ? <View style={ui.row}>
          <Text style={ui.text}>Every</Text>
          <Input value={everyText} onChangeText={setEvery} keyboardType="number-pad" accessibilityLabel="Repeat interval" style={{ width: 70, textAlign: "center" }} />
          <Text style={ui.text}>{unit}</Text>
        </View> : null}
        {repeat === "weekly" ? <View style={ui.row}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name, index) =>
          <Chip key={name} label={name} selected={weekdays.includes(index)}
            onPress={() => setWeekdays(weekdays.includes(index) ? weekdays.filter((day) => day !== index) : [...weekdays, index])} />)}</View> : null}
        {repeat !== "none" ? <View style={ui.row}>
          <Chip label="No end date" selected={!until} onPress={() => setUntil(null)} />
          <Chip label="Ends on…" selected={Boolean(until)} onPress={() => setUntil(until ?? inDays(start, 30))} />
        </View> : null}
        {repeat !== "none" && until ? <DateTimeField label="LAST DAY" value={until} onChange={setUntil} dateOnly /> : null}
      </> : null}
      {kind === "block" || kind === "deadline" ? <>
        <Text style={ui.label}>REMIND ME</Text>
        <View style={ui.row}>{([[null, "No"], [0, "At start"], [10, "10m before"], [60, "1h before"], [1440, "1 day before"], ["custom", "Other…"]] as const).map(([value, label]) =>
          <Chip key={label} label={label} selected={remind === value} onPress={() => setRemind(value)} />)}</View>
        {remind === "custom" ? <DateTimeField label={repeat === "none" ? "REMIND AT" : "REMIND AT (same lead every time)"} value={remindAt ?? start} onChange={setRemindAt} /> : null}
      </> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save schedule" onPress={() => void save()} />
    </Sheet>
  );
}
