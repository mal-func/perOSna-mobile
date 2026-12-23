import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingFocusGroup, TrackingMetrics, TrackingSession, TaskOccurrence } from "@perosna/domain";
import { closeLocalFocusGroup, createLocalFocusGroup, getCurrentFocusGroup, getTodayTrackingMetrics, listCurrentSessions, listExploreAreas, listLocalOccurrences, listLocalSchedules, reviewLocalSession, transitionLocalSession, getInactivityThreshold, setInactivityThreshold, setPersistentBackground, setSessionFocusGroup } from "../../src/db/repository";

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function localDateKey(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return [hours, minutes, remainder].map((part) => String(part).padStart(2, "0")).join(":");
}

function formatTimestamp(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function SessionCard({
  session,
  onTransition,
  onReview,
  onGroup,
  onExempt,
  openGroupId,
  nowMs,
}: {
  session: TrackingSession;
  onTransition: (session: TrackingSession, action: "pause" | "resume" | "complete" | "set-focus" | "set-background") => void;
  onReview: (session: TrackingSession) => void;
  onGroup: (session: TrackingSession, groupId: string | null) => void;
  onExempt: (session: TrackingSession) => void;
  openGroupId: string | null;
  nowMs: number;
}) {
  const elapsedSeconds = session.segments.reduce((total, segment) => {
    const start = Date.parse(segment.startedAt);
    const end = segment.endedAt ? Date.parse(segment.endedAt) : nowMs;
    return total + (Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, (end - start) / 1000) : 0);
  }, 0);
  const active = session.status === "focus" || session.status === "background";
  return (
    <View style={styles.sessionCard}>
      <View style={styles.sessionTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.sessionTitle}>{session.title}</Text>
          <Text style={styles.muted}>
            {session.status.toUpperCase()} · Started {formatTimestamp(session.startedAt)}
          </Text>
          <Text style={styles.sessionElapsed}>{formatElapsed(elapsedSeconds)} elapsed</Text>
        </View>
        <View style={[styles.statusDot, session.status === "focus" ? styles.focusDot : styles.otherDot]} />
      </View>
      <View style={styles.actions}>
        {active ? (
          <>
            <ActionButton label="Pause" onPress={() => onTransition(session, "pause")} />
            <ActionButton
              label={session.status === "focus" ? "Background" : "Focus"}
              subtle
              onPress={() => onTransition(session, session.status === "focus" ? "set-background" : "set-focus")}
            />
          </>
        ) : (
          <ActionButton label="Resume focus" onPress={() => onTransition(session, "resume")} />
        )}
        <ActionButton label="Complete" subtle onPress={() => onTransition(session, "complete")} />
        {session.focusGroupId ? (
          <ActionButton label="Leave group" subtle onPress={() => onGroup(session, null)} />
        ) : openGroupId && session.status === "focus" ? (
          <ActionButton label="Join group" subtle onPress={() => onGroup(session, openGroupId)} />
        ) : null}
        {session.status === "background" ? (
          <ActionButton label={session.persistentBackground ? "Allow reminders to review" : "Long-running: don’t flag"} subtle onPress={() => onExempt(session)} />
        ) : null}
        {session.inactivityReviewRecommended ? (
          <ActionButton label="Still active" subtle onPress={() => onReview(session)} />
        ) : null}
      </View>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  subtle = false,
}: {
  label: string;
  onPress: () => void;
  subtle?: boolean;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.actionButton, subtle && styles.subtleButton]}>
      <Text style={[styles.actionText, subtle && styles.subtleText]}>{label}</Text>
    </Pressable>
  );
}

export default function HomeScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  const [focusGroup, setFocusGroup] = useState<TrackingFocusGroup | null>(null);
  const [metrics, setMetrics] = useState<TrackingMetrics | null>(null);
  const [todayPlan, setTodayPlan] = useState<Array<{ id: string; title: string; time: string; status: string }>>([]);
  const [activeAreas, setActiveAreas] = useState<Array<{ id: string; title: string; activityCount: number; sessionCount: number; lastActivityAt: string | null }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(3600);

  const refresh = useCallback(async () => {
    try {
      const [nextSessions, nextGroup, todayMetrics, schedules, occurrences, areas, allNodes] = await Promise.all([
        listCurrentSessions(db), getCurrentFocusGroup(db), getTodayTrackingMetrics(db),
        listLocalSchedules(db), listLocalOccurrences(db), listExploreAreas(db),
        db.getAllAsync<{ id: string; title: string }>("SELECT id, title FROM memory_nodes WHERE status = 'active'"),
      ]);
      const todayKey = localDateKey(new Date().toISOString());
      const scheduleItems = schedules.filter((item) => {
        const value = item.plannedStartAt ?? item.plannedStartDate ?? item.deadlineAt;
        return value ? localDateKey(value) === todayKey : false;
      }).map((item) => ({
        id: item.id,
        title: allNodes.find((node) => node.id === item.nodeId)?.title ?? "Scheduled time",
        time: item.plannedStartAt ? formatTimestamp(item.plannedStartAt) : item.deadlineAt ? "Deadline" : "All day",
        status: item.scheduleKind.replace(/_/g, " "),
      }));
      const occurrenceItems = occurrences.filter((item: TaskOccurrence) => {
        const value = item.scheduledStartAt ?? item.scheduledDate ?? item.deadlineAt;
        return value ? localDateKey(value) === todayKey : false;
      }).map((item) => ({
        id: item.id,
        title: areas.flatMap((area) => [{ id: area.id, title: area.title }, ...area.activities]).find((node) => node.id === item.nodeId)?.title ?? "Recurring item",
        time: item.scheduledStartAt ? formatTimestamp(item.scheduledStartAt) : item.deadlineAt ? "Deadline" : "All day",
        status: item.status.replace(/_/g, " "),
      }));
      const combined = [...scheduleItems, ...occurrenceItems].sort((a, b) => a.time.localeCompare(b.time));
      setTodayPlan(combined.slice(0, 6));
      setActiveAreas(areas.slice(0, 4).map((area) => ({ id: area.id, title: area.title, activityCount: area.activities.length, sessionCount: area.sessionCount, lastActivityAt: area.lastActivityAt })));
      setThreshold(await getInactivityThreshold(db));
      setSessions(nextSessions);
      setFocusGroup(nextGroup);
      setMetrics(todayMetrics);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tracking sessions.");
    }
  }, [db]);

  useFocusEffect(useCallback(() => {
    // The phone is the complete operating environment for this milestone.
    // Keep startup and screen focus entirely local; sync remains a separate,
    // optional adapter that can be enabled in a later product phase.
    void refresh();
  }, [refresh]));

  const transition = async (
    session: TrackingSession,
    action: "pause" | "resume" | "complete" | "set-focus" | "set-background",
  ) => {
    try {
      const at = new Date().toISOString();
      if (action === "resume") {
        await transitionLocalSession(db, session.id, { action: "resume", mode: "focus", at });
      } else if (action === "set-focus" || action === "set-background") {
        await transitionLocalSession(db, session.id, {
          action: "set-mode",
          mode: action === "set-focus" ? "focus" : "background",
          at,
        });
      } else {
        await transitionLocalSession(db, session.id, { action, at });
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the session.");
    }
  };

  const review = async (session: TrackingSession) => {
    try {
      await reviewLocalSession(db, session.id, new Date().toISOString());
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the inactivity review.");
    }
  };

  const change = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update tracking.");
    }
  };
  const groupProps = {
    openGroupId: focusGroup?.id ?? null,
    onGroup: (session: TrackingSession, groupId: string | null) => void change(() => setSessionFocusGroup(db, session.id, groupId)),
    onExempt: (session: TrackingSession) => void change(() => setPersistentBackground(db, session.id, !session.persistentBackground)),
  };

  const focused = sessions.filter((session) => session.status === "focus");
  const background = sessions.filter((session) => session.status === "background");
  const paused = sessions.filter((session) => session.status === "paused");

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>PEROSNA</Text>
          <Text style={styles.heading}>Home</Text>
        </View>
        <View style={{ alignItems: "flex-end", gap: 5 }}>
          <Text style={styles.date}>{new Date().toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</Text>
          <Text style={{ color: "#85858C", fontSize: 10 }}>On-device mode</Text>
        </View>
      </View>

      <View style={styles.groupRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.groupLabel}>FOCUS GROUP</Text>
          <Text style={styles.groupTitle}>{focusGroup?.title || (focusGroup ? "Concurrent work" : "No active group")}</Text>
          <Text style={styles.groupMeta}>{focusGroup ? focusGroup.sessionIds.length + " sessions grouped" : "Group related focus sessions together."}</Text>
        </View>
        <Pressable
          style={styles.groupButton}
          onPress={() => void (async () => {
            try {
              if (focusGroup) await closeLocalFocusGroup(db, focusGroup.id);
              else await createLocalFocusGroup(db, "Focus group");
              await refresh();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Could not update focus group.");
            }
          })()}
        >
          <Text style={styles.groupButtonText}>{focusGroup ? "End group" : "Create group"}</Text>
        </Pressable>
      </View>

      <View style={styles.summaryCard}>
        <Text style={styles.summaryLabel}>CURRENTLY IN FOCUS</Text>
        <Text style={styles.summaryValue}>{focused.length}</Text>
        <Text style={styles.summaryFoot}>
          {focused.length === 1 ? "one active focus session" : "concurrent focus sessions"}
          {background.length > 0 ? ` · ${background.length} background` : ""}
        </Text>
      </View>

      {metrics ? (
        <View style={styles.metricsGrid}>
          <Metric label="FOCUS" value={formatDuration(metrics.focusSeconds)} />
          <Metric label="BACKGROUND" value={formatDuration(metrics.backgroundSeconds)} />
          <Metric label="GROSS" value={formatDuration(metrics.grossTrackedSeconds)} />
          <Metric label="UNIQUE" value={formatDuration(metrics.uniqueElapsedSeconds)} />
          <Metric label="UNASSIGNED" value={formatDuration(metrics.unassignedSeconds)} />
        </View>
      ) : null}

      <View style={styles.dashboardSection}>
        <SectionTitle title="Today's schedule" count={todayPlan.length} />
        {todayPlan.length ? todayPlan.map((item) => <View key={item.id} style={styles.planRow}>
          <Text style={styles.planTime}>{item.time}</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.planTitle}>{item.title}</Text>
            <Text style={styles.planMeta}>{item.status}</Text>
          </View>
        </View>) : <EmptyText text="Nothing scheduled for today." />}
      </View>

      <View style={styles.dashboardSection}>
        <SectionTitle title="Active life areas" count={activeAreas.length} />
        {activeAreas.length ? <View style={styles.areaChips}>
          {activeAreas.map((area) => <View key={area.id} style={styles.areaChip}>
            <Text style={styles.areaTitle}>{area.title}</Text>
            <Text style={styles.areaMeta}>{area.activityCount} activities · {area.sessionCount} sessions</Text>
            <Text style={styles.areaMeta}>{area.lastActivityAt ? `Last used ${new Date(area.lastActivityAt).toLocaleDateString()}` : "Not used yet"}</Text>
          </View>)}
        </View> : <EmptyText text="Create life areas in Explore to organize your activities." />}
      </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.dashboardSection}>
        <SectionTitle title="Workspaces" count={11} />
        <View style={styles.workspaceGrid}>
          {[
            ["Tasks", "/(tabs)/tasks"], ["Activities", "/(tabs)/activities"], ["Library", "/(tabs)/library"], ["Search", "/(tabs)/search"], ["Connections", "/(tabs)/graph"],
            ["People", "/(tabs)/people"], ["Milestones", "/(tabs)/milestones"], ["Resources", "/(tabs)/resources"],
            ["Plan", "/(tabs)/plan"], ["Calendar", "/(tabs)/calendar"], ["Backup", "/(tabs)/data"],
          ].map(([label, route]) => (
            <Pressable key={route} onPress={() => router.push(route as never)} style={styles.workspaceButton}>
              <Text style={styles.workspaceText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <SectionTitle title="Focus" count={focused.length} />
      {focused.length ? focused.map((session) => (
        <SessionCard {...groupProps} key={session.id} session={session} nowMs={nowMs} onTransition={transition} onReview={review} />
      )) : <EmptyText text="No active focus sessions." />}

      <SectionTitle title="Background" count={background.length} />
      {background.length ? background.map((session) => (
        <SessionCard {...groupProps} key={session.id} session={session} nowMs={nowMs} onTransition={transition} onReview={review} />
      )) : <EmptyText text="No background sessions." />}

      <SectionTitle title="Paused" count={paused.length} />
      {paused.length ? paused.map((session) => (
        <SessionCard {...groupProps} key={session.id} session={session} nowMs={nowMs} onTransition={transition} onReview={review} />
      )) : <EmptyText text="No paused sessions." />}

      <Text style={styles.hint}>Start tracking from an activity in Explore. Sessions are stored on this device.</Text>
      <Text style={styles.groupLabel}>ASK IF I’M STILL ACTIVE AFTER</Text>
      <View style={styles.actions}>
        {([[1800, "30 min"], [3600, "1 hour"], [7200, "2 hours"], [14400, "4 hours"]] as const).map(([seconds, label]) => (
          <ActionButton key={seconds} label={threshold === seconds ? `✓ ${label}` : label} subtle={threshold !== seconds} onPress={() => void change(() => setInactivityThreshold(db, seconds))} />
        ))}
      </View>
    </ScrollView>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.sectionText}>{title}</Text>
      <Text style={styles.count}>{count}</Text>
    </View>
  );
}

function EmptyText({ text }: { text: string }) {
  return <Text style={styles.empty}>{text}</Text>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  header: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 10 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700", marginTop: 5 },
  date: { color: "#A5A2A0", fontSize: 12, paddingBottom: 5 },
  groupRow: { flexDirection: "row", alignItems: "center", backgroundColor: "#1C1B21", borderRadius: 15, borderWidth: 1, borderColor: "#34323A", padding: 14, gap: 10 },
  groupLabel: { color: "#B5A98F", fontSize: 9, letterSpacing: 1.4, fontWeight: "700" },
  groupTitle: { color: "#F4F1EA", fontSize: 13, fontWeight: "600", marginTop: 4 },
  groupMeta: { color: "#85828B", fontSize: 10, marginTop: 3 },
  groupButton: { backgroundColor: "#302F36", paddingHorizontal: 11, paddingVertical: 9, borderRadius: 9 },
  groupButtonText: { color: "#D9B77E", fontSize: 10, fontWeight: "700" },
  summaryCard: { backgroundColor: "#242329", borderRadius: 20, padding: 20, borderWidth: 1, borderColor: "#3B3940" },
  summaryLabel: { color: "#B5A98F", fontSize: 10, letterSpacing: 1.5, fontWeight: "700" },
  summaryValue: { color: "#F4F1EA", fontSize: 48, fontWeight: "700", marginTop: 8 },
  summaryFoot: { color: "#A5A2A0", fontSize: 12, marginTop: 2 },
  metricsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metricCard: { flexGrow: 1, minWidth: "30%", backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 12, padding: 11, gap: 6 },
  metricLabel: { color: "#85828B", fontSize: 8, letterSpacing: 1, fontWeight: "700" },
  metricValue: { color: "#EAE5DC", fontSize: 15, fontWeight: "600" },
  sectionTitle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 },
  sectionText: { color: "#EAE5DC", fontSize: 17, fontWeight: "600" },
  count: { color: "#A5A2A0", fontSize: 12, backgroundColor: "#25242A", paddingHorizontal: 9, paddingVertical: 4, borderRadius: 20 },
  empty: { color: "#77757D", fontSize: 13, paddingVertical: 8 },
  sessionCard: { backgroundColor: "#1C1B21", borderColor: "#333139", borderWidth: 1, borderRadius: 16, padding: 15, gap: 13 },
  sessionTop: { flexDirection: "row", alignItems: "center" },
  sessionTitle: { color: "#F4F1EA", fontSize: 15, fontWeight: "600" },
  muted: { color: "#918F97", fontSize: 11, marginTop: 5 },
  sessionElapsed: { color: "#D9B77E", fontSize: 12, fontWeight: "700", marginTop: 7, fontVariant: ["tabular-nums"] },
  workspaceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  workspaceButton: { width: "31%", minHeight: 42, backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 10, justifyContent: "center", alignItems: "center", paddingHorizontal: 5 },
  workspaceText: { color: "#D6D0C8", fontSize: 10, fontWeight: "600" },
  statusDot: { width: 8, height: 8, borderRadius: 8, marginLeft: 10 },
  focusDot: { backgroundColor: "#D9B77E" },
  otherDot: { backgroundColor: "#8296A8" },
  actions: { flexDirection: "row", gap: 8 },
  actionButton: { borderRadius: 10, backgroundColor: "#D9B77E", paddingVertical: 9, paddingHorizontal: 13 },
  actionText: { color: "#17161A", fontWeight: "700", fontSize: 11 },
  subtleButton: { backgroundColor: "#302F36" },
  subtleText: { color: "#D5D0C8" },
  error: { color: "#F29C9C", fontSize: 12 },
  dashboardSection: { gap: 9, marginTop: 6 },
  planRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 11, padding: 11 },
  planTime: { color: "#D9B77E", fontSize: 10, fontWeight: "700", width: 62 },
  planTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600" },
  planMeta: { color: "#77757D", fontSize: 8, marginTop: 3, textTransform: "capitalize" },
  areaChips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  areaChip: { minWidth: "46%", flexGrow: 1, backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 11, padding: 11, gap: 4 },
  areaTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600" },
  areaMeta: { color: "#85828B", fontSize: 8 },
  hint: { color: "#77757D", fontSize: 11, lineHeight: 17, marginTop: 14 },
});
