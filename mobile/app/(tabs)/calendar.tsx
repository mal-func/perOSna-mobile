import { t } from "../../src/theme";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { PlannedRow } from "../../src/components/Planned";
import { Chip, color, Screen, Section, ui, useData } from "../../src/components/ui";
import { localDate, materializeUpcoming } from "../../src/db/plan";
import { loadTree, plannedEnd, plannedItems, type PlannedItem } from "../../src/db/views";

export default function CalendarScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [day, setDay] = useState(() => localDate(new Date()));
  const { data, error, act } = useData(async () => {
    await materializeUpcoming(db);
    const tree = await loadTree(db);
    return { tree, items: await plannedItems(db, tree, null) };
  }, [db]);

  // A period marks every day it covers.
  const daysOf = (item: PlannedItem) => {
    const days = [localDate(new Date(item.at))];
    if (item.period) {
      const cursor = new Date(item.at);
      while (days.length < 370) {
        cursor.setDate(cursor.getDate() + 1);
        if (cursor.getTime() >= plannedEnd(item)) break;
        days.push(localDate(cursor));
      }
    }
    return days;
  };
  const byDay = new Map<string, number>();
  for (const item of data?.items ?? []) for (const key of daysOf(item)) byDay.set(key, (byDay.get(key) ?? 0) + 1);
  const lead = (month.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1))];
  while (cells.length % 7) cells.push(null);
  const move = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const selected = (data?.items ?? []).filter((item) => daysOf(item).includes(day));

  return (
    <Screen title="Calendar" eyebrow="PLANS & ROUTINES" accent={color.blue} subtitle="Give important actions a place in time." back={() => router.back()}>
      <View style={ui.header}>
        <Chip label="‹" onPress={() => move(-1)} />
        <Text style={[ui.title, { flex: 1, textAlign: "center" }]}>{month.toLocaleDateString([], { month: "long", year: "numeric" })}</Text>
        <Chip label="›" onPress={() => move(1)} />
      </View>
      <View style={{ flexDirection: "row" }}>{["M", "T", "W", "T", "F", "S", "S"].map((name, index) =>
        <Text key={index} style={[ui.muted, { width: `${100 / 7}%`, textAlign: "center" }]}>{name}</Text>)}</View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {cells.map((date, index) => {
          const key = date ? localDate(date) : `blank-${index}`;
          const count = byDay.get(key) ?? 0;
          return <Pressable key={key} disabled={!date} accessibilityRole="button" accessibilityLabel={date ? `${date.toDateString()}, ${count} scheduled` : undefined}
            onPress={() => setDay(key)} style={{ width: `${100 / 7}%`, height: 46, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: key === day ? t("#3A302B") : "transparent" }}>
            <Text style={{ color: key === localDate(new Date()) ? color.accent : color.text, fontWeight: key === localDate(new Date()) ? "800" : "400" }}>{date?.getDate() ?? ""}</Text>
            <View style={{ width: 5, height: 5, borderRadius: 3, marginTop: 3, backgroundColor: count ? color.accent : "transparent" }} />
          </Pressable>;
        })}
      </View>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Section title={new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })} />
      {data ? selected.map((item) => <PlannedRow key={item.key} item={item} tree={data.tree} act={act} movable />) : null}
      {!selected.length ? <Text style={ui.muted}>Nothing scheduled. Open an action to add a time.</Text> : null}
    </Screen>
  );
}
