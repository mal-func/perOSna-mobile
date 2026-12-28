import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { calculateTrackingMetrics } from "@perosna/domain";

import { Attachments } from "../../src/components/Attachments";
import { CaptureSheet } from "../../src/components/CaptureSheet";
import { Checkpoints } from "../../src/components/Checkpoints";
import { Connections } from "../../src/components/Connections";
import { CoverHeader } from "../../src/components/Cover";
import { DayHistory } from "../../src/components/DayHistory";
import { Breadcrumbs, typeLabel } from "../../src/components/Hierarchy";
import { ItemMenu } from "../../src/components/ItemMenu";
import { PopIn, pressed } from "../../src/components/motion";
import { ReturnFeed } from "../../src/components/ReturnFeed";
import { ScheduleSheet } from "../../src/components/ScheduleSheet";
import { SessionCard } from "../../src/components/Sessions";
import { AddRow, Button, Card, Chip, color, Input, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { useJump } from "../../src/components/useJump";
import { listCovers } from "../../src/db/covers";
import { returnCandidates } from "../../src/db/insights";
import { materializeUpcoming } from "../../src/db/plan";
import {
  createNode, listCurrentSessions, restoreNode, setLifecycle, setTaskStatus, startLocalSession, transitionLocalSession, updateNode,
} from "../../src/db/repository";
import { formatAmount, TIME } from "../../src/db/resources";
import { allSessions, childrenOf, isDormant, lastWorkedByNode, loadTree, pathOf, recentWork, subtree } from "../../src/db/views";
import { markOpened } from "../../src/opened";

type Record_ = { description: string | null; properties_json: string };

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"capture" | null>(null);
  const [left, setLeft] = useState<{ reentryNote: string; nextStep: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const jump = useJump(db, id);
  const [planFor, setPlanFor] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => { void markOpened(id); }, [id]);
  const { data, error, act, reload } = useData(async () => {
    await materializeUpcoming(db);
    const tree = await loadTree(db);
    const node = tree.get(id);
    if (!node) return { node: null } as const;
    const record = await db.getFirstAsync<Record_>("SELECT description, properties_json FROM memory_nodes WHERE id = ?", id);
    let properties: Record<string, unknown> = {};
    try { properties = JSON.parse(record?.properties_json || "{}") as Record<string, unknown>; } catch { /* show nothing extra */ }
    const scope = subtree(tree, id);
    const worked = await lastWorkedByNode(db);
    return {
      node, tree, properties, description: record?.description ?? "",
      details: Object.fromEntries((await db.getAllAsync<{ id: string; description: string | null }>(
        "SELECT n.id, n.description FROM memory_nodes n JOIN memory_hierarchy_edges h ON h.child_id = n.id WHERE h.parent_id = ?", id)).map((item) => [item.id, item.description])),
      sessions: (await listCurrentSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)),
      cover: (await listCovers(db)).get(id),
      lastDone: (await db.getAllAsync<{ id: string }>(
        "SELECT id FROM memory_nodes WHERE status = 'active' AND json_extract(properties_json, '$.completedAt') IS NOT NULL ORDER BY json_extract(properties_json, '$.completedAt') DESC"))
        .find((item) => item.id !== id && scope.has(item.id)) ?? null,
      sessionCount: (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)).length,
      saved: (await returnCandidates(db, tree, Date.now(), 1000)).find((item) => scope.has(item.nodeId) && (item.nextStep || item.checkpoint)) ?? null,
      recent: await recentWork(db, tree, scope, 5),
      time: calculateTrackingMetrics(
        (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)).flatMap((session) => session.segments),
        { from: "1970-01-01T00:00:00.000Z", to: new Date().toISOString(), trackingStartedAt: null },
      ),
      dormant: new Set([id, ...childrenOf(tree, id, "activity").map((item) => item.id)].filter((item) =>
        tree.get(item)!.type === "activity" && isDormant(tree, item, worked))),
    };
  }, [db, id]);

  if (!data?.node) {
    return <Screen back={() => router.back()}><Text style={ui.muted}>{data ? "Item not found." : error ?? "Loading…"}</Text></Screen>;
  }
  const { node, tree, properties } = data;
  const archived = node.status === "archived";
  const level = node.type === "task" ? "action" : node.type;
  const text = (key: string) => typeof properties[key] === "string" ? properties[key] as string : "";
  const childType = level === "life_area" ? "activity" : level === "activity" ? "action" : null;
  const children = childType ? childrenOf(tree, id, childType) : [];
  const notes = level === "action" ? [...childrenOf(tree, id, "note"), ...childrenOf(tree, id, "idea")] : [];
  const lastSeen = new Map(data.recent.map((item) => [item.nodeId, item.startedAt]));
  const chain = [...pathOf(tree, id), node];
  const accent = chain.find((item) => item.accent)?.accent ?? color.accent;
  const whereLeft = left ?? { reentryNote: text("reentryNote"), nextStep: text("nextStep") };
  const start = (mode: "focus" | "background") => void act(() => startLocalSession(db, { nodeId: id, title: node.title, mode }));

  return (
    <Screen back={() => router.back()} title={node.title} eyebrow={typeLabel(level).toLocaleUpperCase()} accent={accent} right={!archived ? <ItemMenu key={id} node={node} description={data.description} accent={accent} hasPhoto={Boolean(data.cover)} act={act} reload={() => void reload()} /> : undefined}
      subtitle={[data.dormant.has(id) && (properties.lifecycle ?? "ongoing") === "ongoing" ? "Dormant" : "", archived ? "Archived" : ""].filter(Boolean).join(" · ") || undefined}
      floating={!archived && childType ? <PopIn style={{ position: "absolute", right: 18, bottom: insets.bottom + 16 }}><Pressable accessibilityRole="button" accessibilityLabel="Quick note" onPress={() => setSheet("capture")}
        style={pressed([ui.button, { flexDirection: "row", gap: 6, borderRadius: 26, minHeight: 52 }])}>
        <Ionicons name="add" size={20} color={color.onAccent} /><Text style={ui.buttonText}>Quick note</Text>
      </Pressable></PopIn> : null}>
      <Breadcrumbs nodeId={id} refreshKey={node.updatedAt} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      {archived ? <Button label="Restore" onPress={() => void act(() => restoreNode(db, id))} /> : null}

      {level === "activity" && !archived ? <View style={ui.row}>
        {([["ongoing", "Active"], ["paused", "On hold"], ["completed", "Completed"]] as const).map(([state, label]) =>
          <Chip key={state} label={label} selected={(properties.lifecycle ?? "ongoing") === state} onPress={() => void act(() => setLifecycle(db, id, state))} />)}
      </View> : null}

      {level === "life_area" ? <CoverHeader id={id} title={node.title} photo={data.cover} accent={accent}
        summary={`${children.length} activit${children.length === 1 ? "y" : "ies"} · ${formatAmount(undefined, TIME, data.time.uniqueElapsedSeconds)} spent`} /> : null}
      {/* Each level leads with what it is for. */}
      {level === "action" ? <>
        <Card title="Summary">
          <Text style={ui.text}>{node.done ? "Done" : "Open"} · {data.sessionCount} session{data.sessionCount === 1 ? "" : "s"}{data.recent[0] ? ` · last worked ${when(data.recent[0].startedAt)}` : ""}</Text>
          <Text style={ui.muted}>Focus {formatAmount(undefined, TIME, data.time.focusSeconds)} · background {formatAmount(undefined, TIME, data.time.backgroundSeconds)}</Text>
          {data.description ? <Text style={ui.text}>{data.description}</Text> : null}
          {text("nextStep") ? <Text style={[ui.text, { color: color.text }]}>Next step: {text("nextStep")}</Text> : null}
          {!archived ? <View style={ui.row}>
            {!data.sessions.length ? <><Button label="Start" onPress={() => start("focus")} /><Button subtle label="Track planning (background)" onPress={() => start("background")} /></> : null}
            <Button subtle label={node.done ? "✓ Done" : "Mark done"} onPress={() => void act(() => setTaskStatus(db, id, node.done ? "todo" : "completed"))} />
          </View> : null}
        </Card>
        {data.sessions.map((session) => <SessionCard key={session.id} session={session} act={act} />)}
        <Checkpoints nodeId={id} archived={archived} />
        <Card title="Where you left off">
          <Input multiline editable={!archived} value={whereLeft.reentryNote} onChangeText={(reentryNote) => setLeft({ ...whereLeft, reentryNote })} placeholder="What happened, what was on your mind" />
          <Input editable={!archived} value={whereLeft.nextStep} onChangeText={(nextStep) => setLeft({ ...whereLeft, nextStep })} placeholder="Next step" />
          {left ? <Button label="Save" onPress={() => void act(async () => { await updateNode(db, id, { title: node.title, ...left }); setLeft(null); })} /> : null}
        </Card>
        <Section title="Notes and ideas" />
        {!archived ? <AddRow placeholder="New note" onAdd={(title) => act(() => createNode(db, { title, nodeType: "note", parentId: id }))} /> : null}
        {notes.map((note) => <Row key={note.id} title={note.title} meta={data.details[note.id]} onPress={() => router.push(`/node/${note.id}`)} />)}
      </> : level === "activity" ? <>
        {data.sessions.map((session) => <SessionCard key={session.id} session={session} act={act} />)}
        {/* A pursuit: where it stands, then its actions. */}
        <View style={{ borderLeftWidth: 3, borderLeftColor: accent, paddingLeft: 12, gap: 4 }}>
          <Text style={ui.text}>{data.recent[0] ? `Last engaged ${when(data.recent[0].startedAt)} in ${data.recent[0].title}` : "Not worked on yet."}</Text>
          {data.lastDone ? <Text style={ui.muted}>Last completed: {tree.get(data.lastDone.id)!.title}</Text> : null}
          {data.saved ? <Pressable accessibilityRole="button" onPress={() => router.push(`/node/${data.saved!.nodeId}`)}>
            {data.saved.nextStep ? <Text style={[ui.text, { color: color.text }]}>Next step: {data.saved.nextStep}</Text> : null}
            {data.saved.checkpoint ? <Text style={ui.muted}>Checkpoint in {data.saved.title}: {data.saved.checkpoint}</Text> : null}
          </Pressable> : null}
        </View>
        {!archived ? <AddRow placeholder="New action" onAdd={(title) => act(() => createNode(db, { title, nodeType: "action", parentId: id }))} /> : null}
        {[...children].sort((a, b) => Number(a.done) - Number(b.done)).map((child) => <Row key={child.id}
          title={child.title} lead={<Text style={ui.muted}>{child.done ? "☑" : "☐"}</Text>} onPress={() => router.push(`/node/${child.id}`)}
          meta={lastSeen.has(child.id) ? `Last started ${when(lastSeen.get(child.id)!)}` : null} />)}
      </> : level === "life_area" ? <>
        {data.sessions.map((session) => <SessionCard key={session.id} session={session} act={act} />)}
        {/* A region of life: what to go back to, then its pursuits. */}
        {jump.data && (jump.data.candidates.length || jump.choice !== "recent") ? <ReturnFeed {...jump.data} choice={jump.choice} onChoose={jump.setChoice}
          onOpen={(item) => router.push(`/node/${item.nodeId}`)}
          onSchedule={(item) => setPlanFor({ id: item.nodeId, title: item.title })}
          onResume={(item) => void act(async () => {
            if (item.pausedSessionId) await transitionLocalSession(db, item.pausedSessionId, { action: "resume", mode: "focus", at: new Date().toISOString() });
            else await startLocalSession(db, { nodeId: item.nodeId, title: item.title, mode: "focus" });
          })} /> : null}
        {!archived ? <AddRow placeholder="New activity" onAdd={(title) => act(() => createNode(db, { title, nodeType: "activity", parentId: id }))} /> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {[...children].sort((a, b) => Number(a.done) - Number(b.done)).map((child) => {
            const actions = childrenOf(tree, child.id, "action");
            const latest = data.recent.find((item) => subtree(tree, child.id).has(item.nodeId));
            return <Pressable key={child.id} accessibilityRole="button" onPress={() => router.push(`/node/${child.id}`)}
              style={{ width: "47%", flexGrow: 1, minHeight: 92, borderWidth: 1, borderColor: color.line, borderTopWidth: 3, borderTopColor: accent, padding: 10, gap: 3 }}>
              <Text style={[ui.title, { fontSize: 16 }]}>{child.title}</Text>
              <Text style={ui.muted}>{actions.filter((item) => !item.done).length} open actions</Text>
              <Text style={ui.muted}>{data.dormant.has(child.id) ? "Dormant" : latest ? `Lately ${when(latest.startedAt)}` : "Not started"}</Text>
            </Pressable>;
          })}
        </View>
      </> : <>
        <Card><Text style={ui.text}>{data.description || "No details yet."}</Text></Card>
        <Attachments nodeId={id} archived={archived} />
      </>}

      {childType || level === "action" ? <>
        <Connections nodeId={id} archived={archived} />
        <Row title="More details" meta={level === "action" ? "Schedule, items, people, resources, measurements" : "Summary, plans, resources, usual times"}
          onPress={() => router.push({ pathname: "/node-more/[id]", params: { id } })} />
        <Section title={level === "life_area" ? "Timeline of this area" : level === "activity" ? "Timeline of this activity" : "Timeline of this action"} />
        <DayHistory key={id} nodeId={id} />
      </> : null}

      {planFor ? <ScheduleSheet visible nodeId={planFor.id} title={planFor.title} onClose={() => setPlanFor(null)}
        onSaved={(text) => { setMessage(text); void reload(); }} /> : null}
      <CaptureSheet visible={sheet === "capture"} contextId={id} place={node.title} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </Screen>
  );
}
