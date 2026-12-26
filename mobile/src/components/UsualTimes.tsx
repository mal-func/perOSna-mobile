import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { setAvailability, type Availability } from "../db/repository";
import { Button, Chip, DateTimeField, ui } from "./ui";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const two = (value: number) => String(value).padStart(2, "0");
const clock = (date: Date) => `${two(date.getHours())}:${two(date.getMinutes())}`;
const at = (value: string) => new Date(2000, 0, 1, Number(value.slice(0, 2)), Number(value.slice(3)));

export const windowLabel = (window: Availability) =>
  `${[...window.weekdays].sort().map((day) => DAYS[day]).join(", ")} ${window.from}–${window.to}`;
export const insideWindow = (window: Availability, start: Date, minutes: number) =>
  window.weekdays.includes((start.getDay() + 6) % 7) && clock(start) >= window.from
  && clock(new Date(start.getTime() + minutes * 60_000)) <= window.to && clock(start) < window.to;

/** A recurring availability window for an activity or life area. */
export function UsualTimes({ nodeId, value, act }: {
  nodeId: string; value: Availability | null; act: (work: () => Promise<unknown>) => Promise<boolean>;
}) {
  const db = useSQLiteContext();
  const [draft, setDraft] = useState<Availability | null>(null);
  const window = draft ?? value ?? { weekdays: [], from: "18:00", to: "20:00" };
  return (
    <View style={{ gap: 9 }}>
      <View style={ui.row}>{DAYS.map((name, day) => <Chip key={name} label={name} selected={window.weekdays.includes(day)}
        onPress={() => setDraft({ ...window, weekdays: window.weekdays.includes(day) ? window.weekdays.filter((item) => item !== day) : [...window.weekdays, day] })} />)}</View>
      <DateTimeField label="FROM" timeOnly value={at(window.from)} onChange={(date) => setDraft({ ...window, from: clock(date) })} />
      <DateTimeField label="TO" timeOnly value={at(window.to)} onChange={(date) => setDraft({ ...window, to: clock(date) })} />
      {draft ? <Button label="Save usual times" onPress={() => void act(async () => { await setAvailability(db, nodeId, draft); setDraft(null); })} /> : null}
      {value && !draft ? <Button subtle label="Remove usual times" onPress={() => void act(() => setAvailability(db, nodeId, null))} /> : null}
      <Text style={ui.muted}>Shown when you schedule something here, so you can see if it falls outside.</Text>
    </View>
  );
}
