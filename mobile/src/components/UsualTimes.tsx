import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { setAvailability, type Availability } from "../db/repository";
import { glide } from "./motion";
import { Button, Chip, DateTimeField, Row, ui } from "./ui";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const two = (value: number) => String(value).padStart(2, "0");
const clock = (date: Date) => `${two(date.getHours())}:${two(date.getMinutes())}`;
const at = (value: string) => new Date(2000, 0, 1, Number(value.slice(0, 2)), Number(value.slice(3)));

export const windowLabel = (window: Availability) =>
  `${[...window.weekdays].sort().map((day) => DAYS[day]).join(", ")} ${window.from}–${window.to}`;
export const windowsLabel = (windows: readonly Availability[]) => windows.map(windowLabel).join("; ");
export const insideWindow = (window: Availability, start: Date, minutes: number) =>
  window.weekdays.includes((start.getDay() + 6) % 7) && clock(start) >= window.from
  && clock(new Date(start.getTime() + minutes * 60_000)) <= window.to && clock(start) < window.to;

const BLANK: Availability = { weekdays: [], from: "18:00", to: "20:00" };

/** The times of the week an activity or life area is usually worked on; as many as needed. */
export function UsualTimes({ nodeId, value, act }: {
  nodeId: string; value: Availability[]; act: (work: () => Promise<unknown>) => Promise<boolean>;
}) {
  const db = useSQLiteContext();
  const [draft, setDraft] = useState<Availability>(BLANK);
  const save = (windows: Availability[]) => act(async () => { await setAvailability(db, nodeId, windows); glide(); });
  return (
    <View style={{ gap: 9 }}>
      {value.map((window, index) => <Row key={`${index}:${windowLabel(window)}`} title={windowLabel(window)}
        right={<Chip label="Remove" onPress={() => void save(value.filter((_, other) => other !== index))} />} />)}
      <View style={ui.row}>{DAYS.map((name, day) => <Chip key={name} label={name} selected={draft.weekdays.includes(day)}
        onPress={() => setDraft({ ...draft, weekdays: draft.weekdays.includes(day) ? draft.weekdays.filter((item) => item !== day) : [...draft.weekdays, day] })} />)}</View>
      <DateTimeField label="FROM" timeOnly value={at(draft.from)} onChange={(date) => setDraft({ ...draft, from: clock(date) })} />
      <DateTimeField label="TO" timeOnly value={at(draft.to)} onChange={(date) => setDraft({ ...draft, to: clock(date) })} />
      {draft.weekdays.length ? <Button label="Add these times" onPress={() => void save([...value, draft]).then((ok) => { if (ok) setDraft(BLANK); })} /> : null}
      <Text style={ui.muted}>Shown when you schedule something here, so you can see if it falls outside all of them.</Text>
    </View>
  );
}
