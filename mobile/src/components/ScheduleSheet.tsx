import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { currentPlan, planItem, reminderChoiceFromOffset, removePlan, type CurrentPlan, type PlanInput, type Repeat } from "../db/plan";
import type { Availability } from "../db/repository";
import { insideWindow, windowsLabel } from "./UsualTimes";
import { Button, Chip, color, DateTimeField, Input, notifyChanged, Select, Sheet, ui } from "./ui";

const nextHour = () => { const date = new Date(); date.setHours(date.getHours() + 1, 0, 0, 0); return date; };
const inDays = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000);
type Kind = NonNullable<PlanInput["kind"]>;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface Props {
  visible: boolean; nodeId: string; title: string; usual?: Availability[] | null; initialStart?: Date;
  onClose: () => void; onSaved: (message: string) => void;
}

/** An item's one schedule. Opens with what is planned now, so changing it is the same as making it. */
export function ScheduleSheet(props: Props) {
  const db = useSQLiteContext();
  const [loaded, setLoaded] = useState<{ plan: CurrentPlan | null } | null>(null);
  useEffect(() => {
    if (!props.visible) return setLoaded(null);
    void currentPlan(db, props.nodeId).then((plan) => setLoaded({ plan })).catch(() => setLoaded({ plan: null }));
  }, [db, props.visible, props.nodeId]);
  return props.visible && loaded ? <ScheduleForm {...props} plan={loaded.plan} /> : null;
}

function ScheduleForm({ nodeId, title, usual, initialStart, plan, onClose, onSaved }: Props & { plan: CurrentPlan | null }) {
  const db = useSQLiteContext();
  const [start, setStart] = useState(() => initialStart ?? (plan ? new Date(plan.at) : nextHour()));
  const [minutes, setMinutes] = useState(plan?.minutes ?? 60);
  const [repeat, setRepeat] = useState<Repeat>(plan?.repeat ?? "none");
  const [everyText, setEvery] = useState(String(plan?.interval ?? 1));
  const [remind, setRemind] = useState<number | null | "custom">(() => plan ? reminderChoiceFromOffset(plan.reminderOffsetSeconds) : 0);
  const [lead, setLead] = useState(() => plan?.reminderOffsetSeconds ? String(plan.reminderOffsetSeconds / 60) : "45");
  const [kind, setKind] = useState<Kind>(plan?.kind ?? "block");
  const [weekdays, setWeekdays] = useState<number[]>(plan?.weekdays ?? []);
  const [until, setUntil] = useState<Date | null>(() => plan?.until ? new Date(`${plan.until}T00:00`) : null);
  const [periodEnd, setPeriodEnd] = useState<Date | null>(() => plan?.periodEnd ? new Date(`${plan.periodEnd}T00:00`) : null);
  const [target, setTarget] = useState(plan?.targetHours ? String(+plan.targetHours.toFixed(2)) : "");
  // The less used choices stay folded away unless this plan already uses one.
  const [more, setMore] = useState(Boolean(plan && (plan.kind !== "block" || plan.interval > 1 || plan.until)));
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    try {
      const every = Number(everyText || "1");
      if (!Number.isInteger(every) || every < 1 || every > 365) throw new Error("Repeat every 1 to 365.");
      const hours = target.trim() ? Number(target.replace(",", ".")) : null;
      if (hours !== null && !(hours > 0)) throw new Error("Enter the target as hours above zero.");
      const input: PlanInput = {
        nodeId, title, start, durationMinutes: minutes, repeat: kind === "block" ? repeat : "none",
        remindMinutes: kind === "day" || kind === "period" || remind === null ? null : remind === "custom" ? Number(lead) : remind,
        kind, weekdays, until, interval: every, periodEnd: periodEnd ?? inDays(start, 7), targetHours: hours,
      };
      if (input.remindMinutes !== null && !(Number.isInteger(input.remindMinutes) && input.remindMinutes >= 0 && input.remindMinutes <= 40_320)) {
        throw new Error("Remind between 0 minutes and 4 weeks before, in whole minutes.");
      }
      const message = await planItem(db, input);
      notifyChanged();
      onSaved(message);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not schedule this.");
    }
  };
  const remove = () => void removePlan(db, nodeId).then(() => { notifyChanged(); onSaved("Schedule removed."); onClose(); })
    .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not remove it."));
  const unit = { daily: "days", weekly: "weeks", monthly: "months", none: "" }[repeat];
  const lengths: Array<[number, string]> = [[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"]];
  if (!lengths.some(([value]) => value === minutes)) lengths.push([minutes, `${minutes} minutes`]);

  return (
    <Sheet visible title={plan ? "Change schedule" : "Schedule"} onClose={onClose} action={{ label: "Save", onPress: () => void save() }}>
      <DateTimeField label={kind === "period" ? "FIRST DAY" : "WHEN"} value={start} onChange={setStart} dateOnly={kind === "day" || kind === "period"} />
      {kind === "period" ? <>
        <DateTimeField label="LAST DAY" value={periodEnd ?? inDays(start, 7)} onChange={setPeriodEnd} dateOnly />
        <Input value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="Target hours (optional)" />
      </> : null}
      {usual?.length && kind === "block" ? <Text style={usual.some((window) => insideWindow(window, start, minutes)) ? ui.muted : ui.error}>
        {usual.some((window) => insideWindow(window, start, minutes)) ? "Within" : "Outside"} the usual times: {windowsLabel(usual)}.
      </Text> : null}
      {kind === "block" ? <>
        <Select label="For" value={minutes} onChange={setMinutes} options={lengths.map(([value, label]) => ({ value, label }))} />
        <Select label="Repeat" value={repeat} onChange={setRepeat}
          options={(["none", "daily", "weekly", "monthly"] as const).map((value) => ({ value, label: value === "none" ? "Once" : value[0]!.toUpperCase() + value.slice(1) }))} />
        {repeat === "weekly" ? <View style={{ flexDirection: "row", gap: 6 }}>{WEEKDAYS.map((name, index) => {
          const on = weekdays.includes(index);
          return <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }}
            onPress={() => setWeekdays(on ? weekdays.filter((day) => day !== index) : [...weekdays, index])}
            style={{ flex: 1, aspectRatio: 1, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: on ? color.accent : color.raised }}>
            <Text style={{ color: on ? color.onAccent : color.text, fontSize: 12 }}>{name[0]}</Text></Pressable>;
        })}</View> : null}
      </> : null}
      {kind === "block" || kind === "deadline" ? <>
        <Select label="Remind me" value={remind} onChange={setRemind}
          options={([[null, "No"], [0, "At start"], [5, "5 minutes before"], [10, "10 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [1440, "1 day before"], ["custom", "Other…"]] as const).map(([value, label]) => ({ value, label }))} />
        {remind === "custom" ? <View style={ui.row}>
          <Input value={lead} onChangeText={setLead} keyboardType="number-pad" accessibilityLabel="Minutes before" style={{ width: 90, textAlign: "center" }} />
          <Text style={ui.text}>minutes before</Text>
        </View> : null}
      </> : null}
      <Text accessibilityRole="button" style={ui.link} onPress={() => setMore(!more)}>{more ? "Fewer options" : "More options"}</Text>
      {more ? <>
        <Select label="Kind" value={kind} onChange={setKind}
          options={[{ value: "block", label: "At a time" }, { value: "day", label: "On a day" }, { value: "deadline", label: "Deadline" }, { value: "period", label: "Period" }]} />
        {kind === "block" && repeat !== "none" ? <>
          <View style={ui.row}>
            <Text style={ui.text}>Every</Text>
            <Input value={everyText} onChangeText={setEvery} keyboardType="number-pad" accessibilityLabel="Repeat interval" style={{ width: 70, textAlign: "center" }} />
            <Text style={ui.text}>{unit}</Text>
          </View>
          <View style={ui.row}>
            <Chip label="No end date" selected={!until} onPress={() => setUntil(null)} />
            <Chip label="Ends on…" selected={Boolean(until)} onPress={() => setUntil(until ?? inDays(start, 30))} />
          </View>
          {until ? <DateTimeField label="LAST DAY" value={until} onChange={setUntil} dateOnly /> : null}
        </> : null}
      </> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {plan ? <Text accessibilityRole="button" style={[ui.link, { color: color.danger, textAlign: "center", paddingVertical: 6 }]} onPress={remove}>Remove schedule</Text> : null}
    </Sheet>
  );
}
