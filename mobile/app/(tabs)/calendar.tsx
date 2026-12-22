import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { TaskOccurrence } from "@perosna/domain";
import { listLocalOccurrences, listLocalSchedules, listLocalMilestones, type LocalSchedule } from "../../src/db/repository";

type CalendarItem = { id: string; title: string; kind: string; status: string; time: string; target: "plan" | "node" };
type NodeTitle = { id: string; title: string };
const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDateKey = (value: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }
  return new Date(value);
};
const localKey = (value: string) => keyOf(parseDateKey(value));
const formatTime = (value: string | null) => value ? parseDateKey(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "All day";

function scheduleMatchesDay(item: LocalSchedule, day: Date): boolean {
  const key = keyOf(day);
  if (item.plannedStartDate || item.plannedEndDate) {
    return (!item.plannedStartDate || item.plannedStartDate <= key)
      && (!item.plannedEndDate || item.plannedEndDate >= key);
  }
  if (item.deadlineAt && !item.plannedStartAt && !item.plannedEndAt) return localKey(item.deadlineAt) === key;
  const start = item.plannedStartAt ? Date.parse(item.plannedStartAt) : null;
  const end = item.plannedEndAt ? Date.parse(item.plannedEndAt) : start;
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  return (start !== null || end !== null)
    && (start === null || start < dayEnd)
    && (end === null || end > dayStart);
}
function occurrenceMatchesDay(item: TaskOccurrence, day: Date): boolean {
  const key = keyOf(day);
  if (item.scheduledDate && !item.scheduledStartAt) return item.scheduledDate === key;
  if (item.deadlineAt && !item.scheduledStartAt && !item.scheduledDate) return localKey(item.deadlineAt) === key;
  const start = item.scheduledStartAt ? Date.parse(item.scheduledStartAt) : null;
  const end = item.scheduledEndAt ? Date.parse(item.scheduledEndAt) : start;
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  return (start !== null || end !== null)
    && (start === null || start < dayEnd)
    && (end === null || end >= dayStart);
}

export default function CalendarScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(() => keyOf(new Date()));
  const [schedules, setSchedules] = useState<LocalSchedule[]>([]);
  const [occurrences, setOccurrences] = useState<TaskOccurrence[]>([]);
  const [milestones, setMilestones] = useState<Awaited<ReturnType<typeof listLocalMilestones>>>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const [nextSchedules, nextOccurrences, nextMilestones, nodes] = await Promise.all([
      listLocalSchedules(db), listLocalOccurrences(db), listLocalMilestones(db),
      db.getAllAsync<NodeTitle>("SELECT id, title FROM memory_nodes WHERE status = 'active'"),
    ]);
    setSchedules(nextSchedules);
    setOccurrences(nextOccurrences);
    setMilestones(nextMilestones);
    setTitles(Object.fromEntries(nodes.map((node) => [node.id, node.title])));
  }, [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(firstDay);
  gridStart.setDate(firstDay.getDate() - ((firstDay.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, index) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index));
  const selected = parseDateKey(selectedDate);
  const selectedItems = useMemo(() => {
    const day = parseDateKey(selectedDate);
    const planned = schedules.filter((item) => scheduleMatchesDay(item, day)).map((item) => ({
      id: item.id, title: item.nodeId ? titles[item.nodeId] ?? "Scheduled item" : "Availability",
      kind: item.scheduleKind.replace(/_/g, " "), status: item.status,
      time: item.plannedStartAt ? formatTime(item.plannedStartAt) : item.deadlineAt ? `Due ${formatTime(item.deadlineAt)}` : "All day", target: "plan" as const,
    }));
    const repeated = occurrences.filter((item) => occurrenceMatchesDay(item, day)).map((item) => ({
      id: item.id, title: titles[item.nodeId] ?? "Recurring item", kind: "recurrence",
      status: item.status, time: item.scheduledStartAt ? formatTime(item.scheduledStartAt) : item.deadlineAt ? `Due ${formatTime(item.deadlineAt)}` : "All day", target: "plan" as const,
    }));
    const datedMilestones = milestones.filter((item) => item.eventDate === selectedDate).map((item) => ({
      id: item.id, title: item.title, kind: "milestone",
      status: item.status, time: "All day", target: "node" as const,
    }));
    return [...planned, ...repeated, ...datedMilestones].sort((a, b) => a.time.localeCompare(b.time));
  }, [selectedDate, schedules, occurrences, milestones, titles]);

  const itemCount = (day: Date) => schedules.filter((item) => scheduleMatchesDay(item, day)).length
    + occurrences.filter((item) => occurrenceMatchesDay(item, day)).length
    + milestones.filter((item) => item.eventDate === keyOf(day)).length;
  const changeMonth = (delta: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    setMonth(next);
    setSelectedDate(keyOf(next));
  };
  const weekdays = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>PLANNING OVERVIEW</Text>
      <Text style={styles.heading}>Calendar</Text>
      <Text style={styles.description}>A month view of planned blocks, deadlines, recurring occurrences and dated milestones. Actual tracking remains on Timeline.</Text>
      <View style={styles.monthNav}>
        <Pressable onPress={() => changeMonth(-1)} style={styles.navButton}><Text style={styles.navText}>‹</Text></Pressable>
        <Text style={styles.monthTitle}>{month.toLocaleDateString([], { month: "long", year: "numeric" })}</Text>
        <Pressable onPress={() => changeMonth(1)} style={styles.navButton}><Text style={styles.navText}>›</Text></Pressable>
        <Pressable onPress={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDate(keyOf(now)); }} style={styles.todayButton}><Text style={styles.todayText}>Today</Text></Pressable>
      </View>
      <View style={styles.calendar}>
        <View style={styles.weekdayRow}>{weekdays.map((day) => <Text key={day} style={styles.weekday}>{day}</Text>)}</View>
        <View style={styles.grid}>
          {days.map((day) => {
            const count = itemCount(day);
            const inMonth = day.getMonth() === month.getMonth();
            const active = keyOf(day) === selectedDate;
            const isToday = keyOf(day) === keyOf(new Date());
            return <Pressable key={keyOf(day)} onPress={() => setSelectedDate(keyOf(day))} style={[styles.dayCell, !inMonth && styles.outsideDay, active && styles.selectedDay]}>
              <Text style={[styles.dayNumber, !inMonth && styles.outsideText, active && styles.selectedText, isToday && styles.todayNumber]}>{day.getDate()}</Text>
              {count ? <View style={styles.markerRow}><View style={styles.marker} /><Text style={[styles.markerCount, active && styles.selectedText]}>{count}</Text></View> : <View style={styles.markerSpacer} />}
            </Pressable>;
          })}
        </View>
      </View>
      <View style={styles.agendaHeader}>
        <View><Text style={styles.agendaEyebrow}>DAY AGENDA</Text><Text style={styles.agendaTitle}>{selected.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</Text></View>
        <Text style={styles.agendaCount}>{selectedItems.length} items</Text>
      </View>
      {selectedItems.length ? selectedItems.map((item) => <Pressable key={item.id} onPress={() => {
        if (item.target === "node") router.push(`/node/${item.id}`);
        else router.push({
          pathname: "/(tabs)/plan",
          params: { scheduleId: item.kind === "recurrence" ? undefined : item.id, date: selectedDate },
        } as never);
      }} style={styles.itemCard}>
        <Text style={styles.itemTime}>{item.time}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.itemTitle}>{item.title}</Text>
          <Text style={styles.itemMeta}>{item.kind} · {item.status.replace(/_/g, " ")}</Text>
          <Text style={styles.itemAction}>{item.target === "node" ? "Open milestone" : "Open in Plan"}</Text>
        </View>
      </Pressable>) : <View style={styles.empty}><Text style={styles.emptyTitle}>No plans for this day</Text><Text style={styles.emptyText}>Create a schedule or recurrence in Plan, or add a dated milestone in Milestones.</Text></View>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 42, gap: 13 },
  eyebrow: { color: "#D9B77E", fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 12, lineHeight: 18 },
  monthNav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 5 },
  monthTitle: { color: "#F4F1EA", fontSize: 15, fontWeight: "700", flex: 1, textAlign: "center" },
  navButton: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: "#242329" },
  navText: { color: "#D9B77E", fontSize: 22 },
  todayButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: "#3A352D" },
  todayText: { color: "#E5C995", fontSize: 9, fontWeight: "700" },
  calendar: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 14, padding: 8 },
  weekdayRow: { flexDirection: "row", marginBottom: 5 },
  weekday: { width: "14.2857%", textAlign: "center", color: "#77757D", fontSize: 8, fontWeight: "700", paddingVertical: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  dayCell: { width: "14.2857%", height: 53, alignItems: "center", justifyContent: "center", borderRadius: 8, gap: 3 },
  outsideDay: { opacity: 0.35 },
  selectedDay: { backgroundColor: "#3A352D" },
  dayNumber: { color: "#EAE5DC", fontSize: 12, fontWeight: "600" },
  outsideText: { color: "#77757D" },
  selectedText: { color: "#E5C995" },
  todayNumber: { color: "#D9B77E", textDecorationLine: "underline" },
  markerRow: { flexDirection: "row", alignItems: "center", gap: 3 },
  marker: { width: 4, height: 4, borderRadius: 4, backgroundColor: "#D9B77E" },
  markerCount: { color: "#A7A3AB", fontSize: 7 },
  markerSpacer: { height: 7 },
  agendaHeader: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", marginTop: 8 },
  agendaEyebrow: { color: "#A99C84", fontSize: 8, letterSpacing: 1.2, fontWeight: "700" },
  agendaTitle: { color: "#F4F1EA", fontSize: 16, fontWeight: "700", marginTop: 4 },
  agendaCount: { color: "#85828B", fontSize: 9 },
  itemCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 11, padding: 12 },
  itemTime: { color: "#D9B77E", fontSize: 10, fontWeight: "700", width: 65 },
  itemTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600" },
  itemMeta: { color: "#85828B", fontSize: 8, marginTop: 3, textTransform: "capitalize" },
  itemAction: { color: "#D9B77E", fontSize: 8, marginTop: 5, fontWeight: "700" },
  empty: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 12, padding: 15, gap: 6 },
  emptyTitle: { color: "#EAE5DC", fontSize: 12, fontWeight: "600" },
  emptyText: { color: "#85828B", fontSize: 10, lineHeight: 15 },
});
