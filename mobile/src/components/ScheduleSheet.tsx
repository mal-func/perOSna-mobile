import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { changeFromHere, planItem, reminderChoiceFromOffset, type PlanInput, type Repeat } from "../db/plan";
import type { Availability } from "../db/repository";
import { insideWindow, windowsLabel } from "./UsualTimes";
import { Button, Chip, DateTimeField, Input, Select, Sheet, ui } from "./ui";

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
  const [lead, setLead] = useState(() => series?.reminderOffsetSeconds ? String(series.reminderOffsetSeconds / 60) : "45");
  const [chosenKind, setKind] = useState<Kind>("block");
  const kind = series ? "block" : chosenKind;
  const [weekdays, setWeekdays] = useState<number[]>(series?.weekdays ?? []);
  const [until, setUntil] = useState<Date | null>(null);
  const [periodEnd, setPeriodEnd] = useState<Date | null>(null);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    try {
      const every = Number(everyText || "1");
      if (!Number.isInteger(every) || every < 1 || every > 365) throw new Error("Repeat every 1 to 365.");
      const hours = target.trim() ? Number(target.replace(",", ".")) : null;
      if (hours !== null && !(hours > 0)) throw new Error("Enter the target as hours above zero.");
      const input: PlanInput = {
        nodeId, title, start, durationMinutes: minutes, repeat: kind === "block" ? repeat : "none",
        remindMinutes: kind === "day" || kind === "period" || remind === null ? null
          : remind === "custom" ? Number(lead) : remind,
        kind, weekdays, until, interval: every, periodEnd: periodEnd ?? inDays(start, 7), targetHours: hours,
      };
      if (input.remindMinutes !== null && !(Number.isInteger(input.remindMinutes) && input.remindMinutes >= 0 && input.remindMinutes <= 40_320)) {
        throw new Error("Remind between 0 minutes and 4 weeks before, in whole minutes.");
      }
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
      {series ? null : <Select label="Kind" value={kind} onChange={setKind}
        options={[{ value: "block", label: "At a time" }, { value: "day", label: "On a day" }, { value: "deadline", label: "Deadline" }, { value: "period", label: "Period" }]} />}
      <DateTimeField label={kind === "period" ? "FIRST DAY" : "WHEN"} value={start} onChange={setStart} dateOnly={kind === "day" || kind === "period"} />
      {kind === "period" ? <>
        <DateTimeField label="LAST DAY" value={periodEnd ?? inDays(start, 7)} onChange={setPeriodEnd} dateOnly />
        <Input value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="Target hours (optional)" />
      </> : null}
      {usual?.length && kind === "block" ? <Text style={usual.some((window) => insideWindow(window, start, minutes)) ? ui.muted : ui.error}>
        {usual.some((window) => insideWindow(window, start, minutes)) ? "Within" : "Outside"} the usual times: {windowsLabel(usual)}.
      </Text> : null}
      {kind === "block" ? <>
        <Select label="For" value={minutes} onChange={setMinutes}
          options={([[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"]] as const).map(([value, label]) => ({ value, label }))} />
        <Select label="Repeat" value={repeat} onChange={setRepeat}
          options={(["none", "daily", "weekly", "monthly"] as const).map((value) => ({ value, label: value === "none" ? "Once" : value[0]!.toUpperCase() + value.slice(1) }))} />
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
        <Select label="Remind me" value={remind} onChange={setRemind}
          options={([[null, "No"], [0, "At start"], [5, "5 minutes before"], [10, "10 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [1440, "1 day before"], ["custom", "Other…"]] as const).map(([value, label]) => ({ value, label }))} />
        {remind === "custom" ? <View style={ui.row}>
          <Input value={lead} onChangeText={setLead} keyboardType="number-pad" accessibilityLabel="Minutes before" style={{ width: 90, textAlign: "center" }} />
          <Text style={ui.text}>minutes before</Text>
        </View> : null}
      </> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save schedule" onPress={() => void save()} />
    </Sheet>
  );
}
