import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { TaskOccurrence, TrackingSession } from "@perosna/domain";
import { fromDraft, toDraft, type SegmentDraft } from "../../src/timeline/segmentDraft";
import { correctLocalSession, getTrackingMetricsForRange, listDomainEvents, listLocalOccurrences, listLocalSchedules, listSessionsInRange, type LocalDomainEvent, type LocalSchedule } from "../../src/db/repository";

type Scale = "day" | "week";
type TimelineView = "actual" | "planned";
type PlannedLane = { id: string; nodeId: string | null; title: string; kind: string; status: string; startMs: number; endMs: number; deadline: boolean };
type ScopeNode = { id: string; title: string; node_type: string };
type ScopeRelationship = { source_id: string; target_id: string; relationship_type: string };
function descendants(rootId: string | null, nodes: ScopeNode[], relationships: ScopeRelationship[]): Set<string> | null {
  if (!rootId) return null;
  const valid = new Set(nodes.map((node) => node.id));
  const children = new Map<string, Set<string>>();
  for (const edge of relationships) {
    if (edge.relationship_type !== "contains" && edge.relationship_type !== "part of") continue;
    const child = edge.relationship_type === "contains" ? edge.target_id : edge.source_id;
    const parent = edge.relationship_type === "contains" ? edge.source_id : edge.target_id;
    if (!valid.has(child) || !valid.has(parent)) continue;
    const values = children.get(parent) ?? new Set<string>(); values.add(child); children.set(parent, values);
  }
  const found = new Set([rootId]); const queue = [rootId];
  while (queue.length) for (const child of children.get(queue.pop()!) ?? []) if (!found.has(child)) { found.add(child); queue.push(child); }
  return found;
}
const DAY_MS = 24 * 60 * 60 * 1000;
const LABEL_WIDTH = 132;
const DAY_WIDTH = 132;
const COLORS = { focus: "#D9B77E", background: "#7898B2" };

function startOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}
function startOfLocalWeek(value: Date): Date {
  const day = startOfLocalDay(value);
  const offset = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - offset);
  return day;
}
function dateKey(value: Date): string {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
}
function formatRange(from: Date, days: number): string {
  const end = new Date(from.getTime() + (days - 1) * DAY_MS);
  const a = from.toLocaleDateString([], { day: "numeric", month: "short" });
  const b = end.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  return days === 1 ? from.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : `${a} – ${b}`;
}
function localDateStart(value: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).getTime();
  }
  return Date.parse(value);
}
function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function Button({ title, onPress, quiet = false }: { title: string; onPress: () => void; quiet?: boolean }) {
  return <Pressable onPress={onPress} style={[styles.button, quiet && styles.quietButton]}><Text style={[styles.buttonText, quiet && styles.quietText]}>{title}</Text></Pressable>;
}

export default function TimelineScreen() {
  const db = useSQLiteContext();
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  const [metrics, setMetrics] = useState<import("@perosna/domain").TrackingMetrics | null>(null);
  const [events, setEvents] = useState<LocalDomainEvent[]>([]);
  const [plannedLanes, setPlannedLanes] = useState<PlannedLane[]>([]);
  const [scopeNodes, setScopeNodes] = useState<ScopeNode[]>([]);
  const [scopeRelationships, setScopeRelationships] = useState<ScopeRelationship[]>([]);
  const [scopeNodeId, setScopeNodeId] = useState<string | null>(null);
  const scopedNodeIds = useMemo(() => descendants(scopeNodeId, scopeNodes, scopeRelationships), [scopeNodeId, scopeNodes, scopeRelationships]);
  const [view, setView] = useState<TimelineView>("actual");
  const [scale, setScale] = useState<Scale>("week");
  const [anchor, setAnchor] = useState(() => startOfLocalWeek(new Date()));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [drafts, setDrafts] = useState<SegmentDraft[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = useMemo(() => sessions.find((item) => item.id === selectedId) ?? null, [sessions, selectedId]);
  const refresh = useCallback(async () => {
    const start = startOfLocalDay(anchor).getTime();
    const end = Math.max(start, Math.min(start + (scale === "week" ? 7 : 1) * DAY_MS, Date.now()));
    const from = new Date(start).toISOString();
    const to = new Date(start + (scale === "week" ? 7 : 1) * DAY_MS).toISOString();
    const [nextSessions, nextMetrics, nextEvents, schedules, occurrences, nodes] = await Promise.all([
      listSessionsInRange(db, from, to),
      getTrackingMetricsForRange(db, from, new Date(end).toISOString(), scopedNodeIds),
      listDomainEvents(db, from, to),
      listLocalSchedules(db),
      listLocalOccurrences(db),
      db.getAllAsync<ScopeNode>("SELECT id, title, node_type FROM memory_nodes WHERE status = 'active'"),
    ]);
    const nodeTitles = new Map(nodes.map((node) => [node.id, node.title]));
    const relationshipRows = await db.getAllAsync<ScopeRelationship>("SELECT source_id, target_id, relationship_type FROM memory_relationships");
    const keep = <T,>(next: T) => (current: T) => JSON.stringify(current) === JSON.stringify(next) ? current : next;
    setScopeNodes(keep(nodes));
    setScopeRelationships(keep(relationshipRows));
    const scheduleLanes: PlannedLane[] = schedules.map((item: LocalSchedule) => {
      const startValue = item.plannedStartAt ?? item.plannedStartDate ?? item.deadlineAt;
      const startMs = startValue ? localDateStart(startValue) : 0;
      const dateOnly = !item.plannedStartAt && Boolean(item.plannedStartDate);
      const endValue = item.plannedEndAt ?? item.plannedEndDate;
      const endMs = endValue ? localDateStart(endValue) + (!item.plannedEndAt ? DAY_MS : 0)
        : dateOnly ? startMs + DAY_MS : startMs + 1;
      return {
        id: item.id, nodeId: item.nodeId, title: item.nodeId ? nodeTitles.get(item.nodeId) ?? "Planned item" : "Availability",
        kind: item.scheduleKind.replace(/_/g, " "), status: item.status,
        startMs, endMs, deadline: !item.plannedStartAt && !item.plannedStartDate && Boolean(item.deadlineAt),
      };
    }).filter((item) => item.startMs > 0);
    const occurrenceLanes: PlannedLane[] = occurrences.map((item: TaskOccurrence) => {
      const startValue = item.scheduledStartAt ?? item.scheduledDate ?? item.deadlineAt;
      const startMs = startValue ? localDateStart(startValue) : 0;
      const dateOnly = !item.scheduledStartAt && Boolean(item.scheduledDate);
      const endMs = item.scheduledEndAt ? Date.parse(item.scheduledEndAt)
        : dateOnly ? startMs + DAY_MS : startMs + 1;
      return {
        id: item.id, nodeId: item.nodeId, title: nodeTitles.get(item.nodeId) ?? "Recurring item",
        kind: "recurrence", status: item.status, startMs, endMs,
        deadline: !item.scheduledStartAt && !item.scheduledDate && Boolean(item.deadlineAt),
      };
    }).filter((item) => item.startMs > 0);
    setSessions(nextSessions);
    setMetrics(nextMetrics);
    setEvents(nextEvents);
    setPlannedLanes([...scheduleLanes, ...occurrenceLanes]);
  }, [db, anchor, scale, scopedNodeIds]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const days = scale === "week" ? 7 : 1;
  const rangeStart = startOfLocalDay(anchor).getTime();
  const rangeEnd = rangeStart + days * DAY_MS;
  const timelineWidth = days * DAY_WIDTH;
  const now = Date.now();
  const visible = sessions.filter((session) => {
    if (scopedNodeIds && (!session.nodeId || !scopedNodeIds.has(session.nodeId))) return false;
    const start = Date.parse(session.startedAt);
    const end = session.endedAt ? Date.parse(session.endedAt) : now;
    return start < rangeEnd && end > rangeStart;
  });

  const visiblePlanned = plannedLanes.filter((item) => item.startMs < rangeEnd && item.endMs > rangeStart
    && (!scopedNodeIds || item.nodeId === null || scopedNodeIds.has(item.nodeId)));
  const visibleEvents = events.filter((event) => !scopedNodeIds || (event.node_id !== null && scopedNodeIds.has(event.node_id)));

  const navigate = (direction: number) => setAnchor((current) => new Date(current.getTime() + direction * days * DAY_MS));
  const today = () => setAnchor(scale === "week" ? startOfLocalWeek(new Date()) : startOfLocalDay(new Date()));
  const changeScale = (next: Scale) => {
    setScale(next);
    setAnchor(next === "week" ? startOfLocalWeek(anchor) : startOfLocalDay(anchor));
  };

  const beginCorrection = (session: TrackingSession) => {
    setSelectedId(session.id);
    setReason("");
    setMessage(null);
    setError(null);
    setDrafts(session.segments.map((segment) => toDraft(segment.mode, segment.startedAt, segment.endedAt ?? new Date().toISOString())));
  };
  const editDraft = (index: number, change: Partial<SegmentDraft>) =>
    setDrafts((current) => current.map((draft, at) => at === index ? { ...draft, ...change } : draft));
  const saveCorrection = async () => {
    try {
      if (!selected) throw new Error("Select a session first.");
      if (!drafts.length) throw new Error("Keep at least one segment.");
      await correctLocalSession(db, selected.id, reason, drafts.map(fromDraft));
      setSelectedId(null);
      setMessage("Historical correction saved. The original history remains in the audit log.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save correction.");
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>CHRONOLOGY</Text>
      <Text style={styles.heading}>Timeline</Text>
      <Text style={styles.description}>Actual engagement across concurrent sessions. Planned time remains separate from recorded activity.</Text>

      <View style={styles.toolbar}>
        <View style={styles.scaleSwitch}>
          <Pressable onPress={() => changeScale("day")} style={[styles.scaleButton, scale === "day" && styles.scaleActive]}><Text style={[styles.scaleText, scale === "day" && styles.scaleTextActive]}>Day</Text></Pressable>
          <Pressable onPress={() => changeScale("week")} style={[styles.scaleButton, scale === "week" && styles.scaleActive]}><Text style={[styles.scaleText, scale === "week" && styles.scaleTextActive]}>Week</Text></Pressable>
        </View>
        <View style={styles.navigation}>
          <Button title="‹" quiet onPress={() => navigate(-1)} />
          <Button title="Today" quiet onPress={today} />
          <Button title="›" quiet onPress={() => navigate(1)} />
        </View>
      </View>
      <View style={styles.viewSwitch}>
        <Pressable onPress={() => setView("actual")} style={[styles.viewButton, view === "actual" && styles.viewButtonActive]}><Text style={[styles.viewText, view === "actual" && styles.viewTextActive]}>Actual</Text></Pressable>
        <Pressable onPress={() => setView("planned")} style={[styles.viewButton, view === "planned" && styles.viewButtonActive]}><Text style={[styles.viewText, view === "planned" && styles.viewTextActive]}>Planned</Text></Pressable>
      </View>
      <Text style={styles.rangeLabel}>{formatRange(new Date(rangeStart), days)}</Text>
      <View style={styles.scopePanel}>
        <Text style={styles.scopeLabel}>CONTEXT</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scopeChoices}>
          <Pressable onPress={() => setScopeNodeId(null)} style={[styles.scopeChip, scopeNodeId === null && styles.scopeChipActive]}><Text style={[styles.scopeChipText, scopeNodeId === null && styles.scopeChipTextActive]}>All activity</Text></Pressable>
          {scopeNodes.map((node) => <Pressable key={node.id} onPress={() => setScopeNodeId(node.id)} style={[styles.scopeChip, scopeNodeId === node.id && styles.scopeChipActive]}><Text style={[styles.scopeChipText, scopeNodeId === node.id && styles.scopeChipTextActive]}>{node.title}</Text></Pressable>)}
        </ScrollView>
        {scopeNodeId ? <Text style={styles.scopeHint}>Includes this item and all primary descendants. Availability remains visible in Planned.</Text> : null}
      </View>
      {view === "actual" ? <>
      <View style={styles.legend}>
        <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: COLORS.focus }]} /><Text style={styles.legendText}>Focus</Text></View>
        <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: COLORS.background }]} /><Text style={styles.legendText}>Background</Text></View>
        <Text style={styles.legendMeta}>{visible.length} session{visible.length === 1 ? "" : "s"}</Text>
      </View>

      {metrics ? <View style={styles.metricsSummary}>
        <Text style={styles.metricsText}>Focus {Math.floor(metrics.focusSeconds / 3600)}h {Math.floor((metrics.focusSeconds % 3600) / 60)}m</Text>
        <Text style={styles.metricsText}>Background {Math.floor(metrics.backgroundSeconds / 3600)}h {Math.floor((metrics.backgroundSeconds % 3600) / 60)}m</Text>
        <Text style={styles.unassignedText}>{scopeNodeId ? "Account-wide · " : ""}Unclassified {Math.floor(metrics.unassignedSeconds / 3600)}h {Math.floor((metrics.unassignedSeconds % 3600) / 60)}m</Text>
      </View> : null}
      </> : <View style={styles.legend}><Text style={styles.legendText}>Planned schedules and occurrences</Text><Text style={styles.legendMeta}>{visiblePlanned.length} items</Text></View>}
      <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar style={styles.horizontalViewport}>
        <View style={{ width: LABEL_WIDTH + timelineWidth }}>
          <View style={styles.axisRow}>
            <View style={styles.axisName}><Text style={styles.axisNameText}>SESSION</Text></View>
            <View style={{ width: timelineWidth, flexDirection: "row" }}>
              {Array.from({ length: days }, (_, index) => {
                const date = new Date(rangeStart + index * DAY_MS);
                const isToday = dateKey(date) === dateKey(new Date());
                return <View key={dateKey(date)} style={[styles.dayHeader, { width: DAY_WIDTH }, isToday && styles.todayHeader]}>
                  <Text style={styles.dayName}>{date.toLocaleDateString([], { weekday: "short" }).toUpperCase()}</Text>
                  <Text style={[styles.dayNumber, isToday && styles.todayText]}>{date.getDate()}</Text>
                </View>;
              })}
            </View>
          </View>

          {view === "actual" ? <>
            {visible.length ? visible.map((session) => (
              <View key={session.id} style={styles.laneRow}>
                <View style={styles.laneName}>
                  <Text numberOfLines={2} style={styles.laneTitle}>{session.title}</Text>
                  <Text style={styles.laneMeta}>{session.status.toUpperCase()} · {session.segments.length} segment{session.segments.length === 1 ? "" : "s"}</Text>
                  <Pressable onPress={() => beginCorrection(session)} hitSlop={8}><Text style={styles.editLink}>Edit history</Text></Pressable>
                </View>
                <View style={[styles.track, { width: timelineWidth }]}>
                  {Array.from({ length: days }, (_, index) => <View key={index} style={[styles.dayGridLine, { left: index * DAY_WIDTH }]} />)}
                  {session.segments.map((segment) => {
                    const start = Math.max(rangeStart, Date.parse(segment.startedAt));
                    const end = Math.min(rangeEnd, segment.endedAt ? Date.parse(segment.endedAt) : now);
                    if (end <= start) return null;
                    const left = ((start - rangeStart) / (days * DAY_MS)) * timelineWidth;
                    const width = Math.max(3, ((end - start) / (days * DAY_MS)) * timelineWidth);
                    return <View key={segment.id} style={[styles.segment, { left, width, backgroundColor: COLORS[segment.mode] }]}>
                      {width > 72 ? <Text numberOfLines={1} style={styles.segmentText}>{timeLabel(segment.startedAt)} – {segment.endedAt ? timeLabel(segment.endedAt) : "Now"}</Text> : null}
                    </View>;
                  })}
                </View>
              </View>
            )) : <View style={styles.emptyState}><Text style={styles.emptyTitle}>No recorded activity in this range</Text><Text style={styles.emptyText}>Sessions will appear here as horizontal intervals when you track work.</Text></View>}
            {metrics?.unassignedIntervals.length ? <View style={styles.laneRow}>
              <View style={styles.laneName}><Text style={styles.laneTitle}>Unclassified time</Text><Text style={styles.laneMeta}>No session assigned</Text></View>
              <View style={[styles.track, { width: timelineWidth }]}>
                {Array.from({ length: days }, (_, index) => <View key={index} style={[styles.dayGridLine, { left: index * DAY_WIDTH }]} />)}
                {metrics.unassignedIntervals.map((interval, index) => {
                  const start = Math.max(rangeStart, Date.parse(interval.start));
                  const end = Math.min(rangeEnd, Date.parse(interval.end));
                  if (end <= start) return null;
                  const left = ((start - rangeStart) / (days * DAY_MS)) * timelineWidth;
                  const width = Math.max(3, ((end - start) / (days * DAY_MS)) * timelineWidth);
                  return <View key={index} style={[styles.segment, styles.unassignedSegment, { left, width }]} />;
                })}
              </View>
            </View> : null}
          </> : <>
            {visiblePlanned.length ? visiblePlanned.map((item) => {
              const start = Math.max(rangeStart, item.startMs);
              const end = Math.min(rangeEnd, item.endMs);
              const left = ((start - rangeStart) / (days * DAY_MS)) * timelineWidth;
              const width = Math.max(item.deadline ? 5 : 3, ((Math.max(end, start + 1) - start) / (days * DAY_MS)) * timelineWidth);
              return <View key={item.id} style={styles.laneRow}>
                <View style={styles.laneName}><Text numberOfLines={2} style={styles.laneTitle}>{item.title}</Text><Text style={styles.laneMeta}>{item.kind} · {item.status}</Text></View>
                <View style={[styles.track, { width: timelineWidth }]}>
                  {Array.from({ length: days }, (_, index) => <View key={index} style={[styles.dayGridLine, { left: index * DAY_WIDTH }]} />)}
                  <View style={[styles.plannedSegment, { left, width }]} />
                </View>
              </View>;
            }) : <View style={styles.emptyState}><Text style={styles.emptyTitle}>No planned items in this range</Text><Text style={styles.emptyText}>Schedules and recurring occurrences will appear here.</Text></View>}
          </>}

        </View>
      </ScrollView>

      <Text style={styles.scrollHint}>Swipe horizontally to move across the time axis. Scroll vertically to move between sessions.</Text>
      {view === "actual" ? <View style={styles.eventSection}>
        <View style={styles.eventHeader}><Text style={styles.eventTitle}>Event history</Text><Text style={styles.eventCount}>{visibleEvents.length}</Text></View>
        {visibleEvents.length ? visibleEvents.slice().reverse().slice(0, 30).map((event) => <View key={event.id} style={styles.eventRow}>
          <View style={styles.eventDot} />
          <View style={{ flex: 1 }}>
            <Text style={styles.eventName}>{event.event_type.replace(/_/g, " ")}</Text>
            <Text style={styles.eventMeta}>{event.entity_type} · {timeLabel(event.occurred_at)}</Text>
          </View>
        </View>) : <Text style={styles.eventEmptyText}>No domain events recorded in this period.</Text>}
      </View> : null}
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {view === "actual" && selected ? <View style={styles.editor}>
        <Text style={styles.editorTitle}>Correct: {selected.title}</Text>
        <Text style={styles.hint}>Times are in this device’s timezone, written as YYYY-MM-DD HH:MM. Segments cannot overlap or end in the future.</Text>
        <Text style={styles.label}>REASON</Text>
        <TextInput value={reason} onChangeText={setReason} placeholder="Why is this history being corrected?" placeholderTextColor="#77757D" style={styles.input} />
        {drafts.map((draft, index) => <View key={index} style={styles.draft}>
          <View style={styles.editorActions}>
            <Button title="Focus" quiet={draft.mode !== "focus"} onPress={() => editDraft(index, { mode: "focus" })} />
            <Button title="Background" quiet={draft.mode !== "background"} onPress={() => editDraft(index, { mode: "background" })} />
            <Button title="Remove" quiet onPress={() => setDrafts((current) => current.filter((_, at) => at !== index))} />
          </View>
          <Text style={styles.label}>START</Text>
          <TextInput accessibilityLabel={`Segment ${index + 1} start`} value={draft.start} onChangeText={(start) => editDraft(index, { start })} style={styles.input} />
          <Text style={styles.label}>END</Text>
          <TextInput accessibilityLabel={`Segment ${index + 1} end`} value={draft.end} onChangeText={(end) => editDraft(index, { end })} style={styles.input} />
        </View>)}
        <Button title="Add segment" quiet onPress={() => setDrafts((current) => [...current, { mode: "focus", start: current.at(-1)?.end ?? "", end: "" }])} />
        <View style={styles.editorActions}><Button title="Save correction" onPress={() => void saveCorrection()} /><Button title="Close" quiet onPress={() => setSelectedId(null)} /></View>
      </View> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 13 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 12, lineHeight: 18 },
  toolbar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  scaleSwitch: { flexDirection: "row", padding: 3, borderRadius: 10, backgroundColor: "#1C1B21" },
  viewSwitch: { flexDirection: "row", backgroundColor: "#1C1B21", borderRadius: 10, padding: 3, alignSelf: "flex-start" },
  viewButton: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 },
  viewButtonActive: { backgroundColor: "#3A352D" },
  viewText: { color: "#8C8992", fontSize: 10, fontWeight: "600" },
  viewTextActive: { color: "#E5C995" },
  plannedSegment: { position: "absolute", height: 25, borderRadius: 6, backgroundColor: "#91A17E", top: 20 },
  scaleButton: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 8 },
  scaleActive: { backgroundColor: "#3A352D" },
  scaleText: { color: "#8C8992", fontSize: 11, fontWeight: "600" },
  scaleTextActive: { color: "#E5C995" },
  navigation: { flexDirection: "row", gap: 6 },
  button: { borderRadius: 9, backgroundColor: "#D9B77E", paddingVertical: 8, paddingHorizontal: 12, alignItems: "center" },
  buttonText: { color: "#17161A", fontWeight: "700", fontSize: 11 },
  quietButton: { backgroundColor: "#302F36", borderWidth: 1, borderColor: "#514B40" },
  quietText: { color: "#D9B77E" },
  rangeLabel: { color: "#EAE5DC", fontSize: 14, fontWeight: "600" },
  scopePanel: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 12, padding: 10, gap: 8 },
  scopeLabel: { color: "#77757D", fontSize: 8, letterSpacing: 1.2, fontWeight: "800" },
  scopeChoices: { gap: 7 },
  scopeChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 18, backgroundColor: "#302F36" },
  scopeChipActive: { backgroundColor: "#D9B77E" },
  scopeChipText: { color: "#B7B3BC", fontSize: 10, fontWeight: "600" },
  scopeChipTextActive: { color: "#201B14" },
  scopeHint: { color: "#85828B", fontSize: 9 },
  legend: { flexDirection: "row", alignItems: "center", gap: 14 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 7 },
  legendText: { color: "#A7A3AB", fontSize: 10 },
  legendMeta: { color: "#77757D", fontSize: 10, marginLeft: "auto" },
  metricsSummary: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingVertical: 3 },
  metricsText: { color: "#A7A3AB", fontSize: 9 },
  unassignedText: { color: "#D6A59B", fontSize: 9 },
  unassignedSegment: { backgroundColor: "#77616B", height: 17 },
  horizontalViewport: { borderRadius: 12, borderWidth: 1, borderColor: "#34323A", backgroundColor: "#17161B", maxHeight: 540 },
  axisRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#34323A", backgroundColor: "#1D1C22" },
  axisName: { width: LABEL_WIDTH, justifyContent: "center", paddingHorizontal: 10 },
  axisNameText: { color: "#77757D", fontSize: 8, letterSpacing: 1.2, fontWeight: "700" },
  dayHeader: { minHeight: 53, borderLeftWidth: 1, borderLeftColor: "#34323A", justifyContent: "center", alignItems: "center", gap: 2 },
  todayHeader: { backgroundColor: "#302B24" },
  dayName: { color: "#8C8992", fontSize: 8, letterSpacing: 1, fontWeight: "700" },
  dayNumber: { color: "#EAE5DC", fontSize: 14, fontWeight: "600" },
  todayText: { color: "#E4C48D" },
  laneRow: { flexDirection: "row", minHeight: 66, borderBottomWidth: 1, borderBottomColor: "#2B2930" },
  laneName: { width: LABEL_WIDTH, justifyContent: "center", paddingHorizontal: 10, gap: 3, borderRightWidth: 1, borderRightColor: "#34323A" },
  laneTitle: { color: "#EAE5DC", fontSize: 10, fontWeight: "600" },
  laneMeta: { color: "#77757D", fontSize: 8 },
  editLink: { color: "#D9B77E", fontSize: 9, fontWeight: "600" },
  track: { height: 66, position: "relative", justifyContent: "center" },
  dayGridLine: { position: "absolute", top: 0, bottom: 0, width: 1, backgroundColor: "#2B2930" },
  segment: { position: "absolute", height: 25, borderRadius: 6, justifyContent: "center", paddingHorizontal: 5, overflow: "hidden" },
  segmentText: { color: "#17161A", fontSize: 8, fontWeight: "700" },
  emptyState: { padding: 22, gap: 7 },
  emptyTitle: { color: "#EAE5DC", fontSize: 13, fontWeight: "600" },
  emptyText: { color: "#89858F", fontSize: 11, lineHeight: 16 },
  scrollHint: { color: "#77757D", fontSize: 9, lineHeight: 14 },
  eventSection: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 13, padding: 13, gap: 9 },
  eventHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  eventTitle: { color: "#EAE5DC", fontSize: 12, fontWeight: "700" },
  eventCount: { color: "#85828B", fontSize: 9 },
  eventRow: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 5, borderTopWidth: 1, borderTopColor: "#302E36" },
  eventDot: { width: 6, height: 6, borderRadius: 6, backgroundColor: "#D9B77E" },
  eventName: { color: "#D6D0C8", fontSize: 10, textTransform: "capitalize" },
  eventMeta: { color: "#77757D", fontSize: 8, marginTop: 3 },
  eventEmptyText: { color: "#85828B", fontSize: 10 },
  success: { color: "#9EC6A7", fontSize: 11 },
  error: { color: "#E7A19A", fontSize: 11 },
  editor: { backgroundColor: "#242329", borderRadius: 16, padding: 15, gap: 10, borderWidth: 1, borderColor: "#514B40" },
  editorTitle: { color: "#F4F1EA", fontSize: 15, fontWeight: "700" },
  hint: { color: "#9A969F", fontSize: 10, lineHeight: 15 },
  label: { color: "#A7A1A9", fontSize: 9, letterSpacing: 1, fontWeight: "700" },
  input: { color: "#F4F1EA", backgroundColor: "#17161B", borderColor: "#3A3841", borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 11 },
  draft: { gap: 7, borderTopWidth: 1, borderTopColor: "#3A3841", paddingTop: 10 },
  editorActions: { flexDirection: "row", gap: 8 },
});
