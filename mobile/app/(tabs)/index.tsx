import { PopIn, pressed } from "../../src/components/motion";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Ionicons } from "@expo/vector-icons";

import { CaptureSheet } from "../../src/components/CaptureSheet";
import { NotifyPrompt } from "../../src/components/NotifyPrompt";
import { PlannedRow } from "../../src/components/Planned";
import { ReturnFeed } from "../../src/components/ReturnFeed";
import { useJump } from "../../src/components/useJump";
import { ScheduleSheet } from "../../src/components/ScheduleSheet";
import { SleepCard } from "../../src/components/SleepCard";
import { SessionCard } from "../../src/components/Sessions";
import { TimeAxis } from "../../src/components/TimeAxis";
import { color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { areaSummaries, homePlanSections, nextSteps, returnCandidates } from "../../src/db/insights";
import { materializeUpcoming } from "../../src/db/plan";
import { formatAmount, TIME } from "../../src/db/resources";
import { sleepState } from "../../src/db/sleep";
import { listCurrentSessions, startLocalSession, transitionLocalSession } from "../../src/db/repository";
import { loadTree, pathLabel, plannedItems, recentWork } from "../../src/db/views";

/** What is running, today on one line, then what is worth going back to. */
export default function HomeScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [capturing, setCapturing] = useState(false);
  const [scheduling, setScheduling] = useState<{ id: string; title: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const jump = useJump(db, null);
  const { data, error, act, reload } = useData(async () => {
    await materializeUpcoming(db);
    const tree = await loadTree(db);
    const sessions = await listCurrentSessions(db);
    const planSections = homePlanSections(await plannedItems(db, tree, null));
    const running = new Set(sessions.map((session) => session.nodeId));
    const steps = await nextSteps(db, tree, new Set(sessions.flatMap((session) => session.nodeId ? [session.nodeId] : [])));
    const listed = new Set(steps.map((item) => item.nodeId));
    return {
      tree, sessions, steps,
      sleep: await sleepState(db),
      overdue: planSections.overdue,
      plans: planSections.upcoming,
      candidates: await returnCandidates(db, tree),
      areas: await areaSummaries(db, tree),
      recent: (await recentWork(db, tree, null, 10)).filter((item) => !running.has(item.nodeId) && !listed.has(item.nodeId)).slice(0, 8),
    };
  }, [db]);
  const open = (id: string) => router.push(`/node/${id}`);
  const icon = (name: "search" | "calendar-outline" | "settings-outline", label: string, route: string, params?: Record<string, string>) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={() => router.push((params ? { pathname: route, params } : route) as never)} style={{ padding: 6 }}>
      <Ionicons name={name} size={20} color={color.muted} />
    </Pressable>
  );
  // Focus first: it is what the user is doing now.
  const order = { focus: 0, background: 1, paused: 2, completed: 3 };
  // The sleep card stands in for the ordinary card of the sleep session.
  const sessions = (data?.sessions ?? []).filter((session) => session.id !== data?.sleep.active?.id).sort((a, b) => order[a.status] - order[b.status]);
  const together = sessions.filter((session) => session.status === "focus" && session.focusGroupId).length > 1;

  return (
    <Screen title="Today" eyebrow="YOUR SPACE" accent={color.blue} subtitle={new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
      right={<View style={{ flexDirection: "row", gap: 4 }}>
        {icon("search", "Search", "/(tabs)/search", { scopeNodeId: "" })}
        {icon("calendar-outline", "Calendar", "/(tabs)/calendar")}
        {icon("settings-outline", "Settings", "/(tabs)/settings")}
      </View>}
      floating={<PopIn style={{ position: "absolute", right: 18, bottom: 16 }}><Pressable accessibilityRole="button" accessibilityLabel="Quick note" onPress={() => setCapturing(true)}
        style={pressed([ui.button, { flexDirection: "row", gap: 6, borderRadius: 26, minHeight: 52 }])}>
        <Ionicons name="add" size={20} color={color.onAccent} /><Text style={ui.buttonText}>Quick note</Text>
      </Pressable></PopIn>}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      {together ? <Text style={ui.muted}>These Focus sessions are running together.</Text> : null}
      {data ? sessions.map((session) => {
        const node = session.nodeId ? data.tree.get(session.nodeId) : undefined;
        return <SessionCard key={session.id} session={session} act={act}
          context={node ? pathLabel(data.tree, node.id) : undefined}
          titleOverride={node?.status === "deleted" ? `Uncategorised · ${session.title}` : undefined}
          onOpen={node?.status === "active" ? () => open(node.id) : undefined} />;
      }) : null}
      {data ? <SleepCard state={data.sleep} act={act} /> : null}
      <NotifyPrompt running={Boolean(data?.sessions.some((session) => session.status !== "paused"))} />

      {data?.overdue.length ? <>
        <Section urgent title={`Overdue · ${data.overdue.length}`} />
        <Text style={ui.muted}>Done puts the time on your timeline. Skipped leaves it unrecorded.</Text>
        {data.overdue.slice(0, 5).map((item) => <PlannedRow key={item.key} item={item} tree={data.tree} act={act} movable />)}
        {data.overdue.length > 5 ? <Text style={ui.muted}>{data.overdue.length - 5} more appear as these are marked.</Text> : null}
      </> : null}

      {data?.steps.length ? <>
        <Section title="Next steps" />
        {data.steps.map((item) => <Row key={item.nodeId} title={item.title} meta={`${item.text}\n${item.path}`} onPress={() => open(item.nodeId)} />)}
      </> : null}

      <Section title="Today" link="Full timeline" onLink={() => router.push("/(tabs)/timeline")} />
      <TimeAxis compact refreshKey={JSON.stringify(data?.sessions.map((session) => [session.id, session.status]))} />

      {jump.data && (data?.candidates.length || jump.choice !== "recent") ? <ReturnFeed {...jump.data} choice={jump.choice} onChoose={jump.setChoice}
        onOpen={(item) => open(item.nodeId)}
        onSchedule={(item) => setScheduling({ id: item.nodeId, title: item.title })}
        onResume={(item) => void act(async () => {
          if (item.pausedSessionId) await transitionLocalSession(db, item.pausedSessionId, { action: "resume", mode: "focus", at: new Date().toISOString() });
          else await startLocalSession(db, { nodeId: item.nodeId, title: item.title, mode: "focus" });
        })} /> : null}

      {data?.plans.length ? <>
        <Section title="Coming up" link="Calendar" onLink={() => router.push("/(tabs)/calendar")} />
        {data.plans.map((item) => <PlannedRow key={item.key} item={item} tree={data.tree} act={act} />)}
      </> : null}

      {data?.recent.length ? <>
        <Section title="Recent work" />
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {data.recent.map((item) => <Pressable key={item.sessionId} accessibilityRole="button" onPress={() => open(item.nodeId)} style={[ui.card, { width: 210, gap: 3 }]}>
            <Text numberOfLines={2} style={ui.itemTitle}>{item.title}</Text>
            <Text style={ui.muted}>Started {when(item.startedAt)}</Text>
            <Text style={ui.muted}>{item.endedAt ? `Ended ${when(item.endedAt)}` : item.status}</Text>
            {item.checkpoint ? <Text numberOfLines={2} style={ui.muted}>Last checkpoint: {item.checkpoint}</Text> : null}
          </Pressable>)}
        </ScrollView>
      </> : null}

      {data?.areas.length ? <>
        <Section title="Domains" />
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
          {data.areas.slice(0, 12).map((area) => <Pressable key={area.id} accessibilityRole="button" onPress={() => open(area.id)}
            style={{ width: 170, borderTopWidth: 3, borderTopColor: data.tree.get(area.id)?.accent ?? color.accent, paddingTop: 8, gap: 3 }}>
            <Text style={ui.title}>{area.title}</Text>
            <Text style={ui.text}>{formatAmount(undefined, TIME, area.weekSeconds)} this week</Text>
            <Text numberOfLines={1} style={ui.muted}>{area.recent ? `Lately: ${area.recent}` : "Not worked on yet"}</Text>
            <Text style={ui.muted}>{area.ongoing} ongoing{area.nextAt ? ` · next ${when(area.nextAt)}` : ""}</Text>
          </Pressable>)}
        </ScrollView>
      </> : null}

      {data && !data.sessions.length && !data.candidates.length && !data.recent.length && !data.steps.length
        ? <Text style={ui.muted}>Nothing under way yet. Create an action in Explore and start it, or capture a thought.</Text> : null}

      <CaptureSheet visible={capturing} onClose={() => setCapturing(false)} onSaved={() => void reload()} />
      {scheduling ? <ScheduleSheet visible nodeId={scheduling.id} title={scheduling.title} usual={null}
        onClose={() => setScheduling(null)} onSaved={(text) => { setMessage(text); void reload(); }} /> : null}
    </Screen>
  );
}
