import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { calculateTrackingMetrics } from "@perosna/domain";

import { ActionCalendar } from "../../src/components/ActionCalendar";
import { ActionHero } from "../../src/components/ActionHero";
import { Attachments } from "../../src/components/Attachments";
import { dayKey } from "../../src/timeline/month";
import { activityPicture } from "../../src/covers/keys";
import { colourOf } from "../../src/colours";
import { ActionCard, ActivityCard, CardRow } from "../../src/components/HierarchyCards";
import { CaptureSheet } from "../../src/components/CaptureSheet";
import { Connections } from "../../src/components/Connections";
import { CoverHeader } from "../../src/components/Cover";
import { DayHistory } from "../../src/components/DayHistory";
import { Breadcrumbs, typeLabel } from "../../src/components/Hierarchy";
import { ItemMenu } from "../../src/components/ItemMenu";
import { EntryEditor, NotesArea } from "../../src/components/NotesArea";
import { RichText } from "../../src/components/RichText";
import { currentRich } from "../../src/richText";
import { glide, PopIn, pressed } from "../../src/components/motion";
import { ReturnFeed } from "../../src/components/ReturnFeed";
import { ScheduleSheet } from "../../src/components/ScheduleSheet";
import { SessionCard } from "../../src/components/Sessions";
import { AddRow, Button, Card, Chip, color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { useJump } from "../../src/components/useJump";
import { saveNote } from "../../src/db/notes";
import { toggleCheck } from "../../src/richText";
import { listCovers } from "../../src/db/covers";
import { nextSteps, returnCandidates } from "../../src/db/insights";
import { currentPlan, materializeUpcoming, planLabel } from "../../src/db/plan";
import { PlannedRow } from "../../src/components/Planned";
import {
  createNode, listCheckpoints, listCurrentSessions, restoreNode, setLifecycle, setTaskStatus, startLocalSession, transitionLocalSession,
} from "../../src/db/repository";
import { formatAmount, TIME } from "../../src/db/resources";
import { allSessions, childrenOf, isDormant, lastWorkedByNode, loadTree, pathOf, plannedEnd, plannedItems, recentWork, subtree } from "../../src/db/views";
import { markOpened } from "../../src/opened";
import { workHere } from "../../src/components/WorkingHere";

const PAGE = 40;

type Record_ = { description: string | null; properties_json: string };

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"capture" | null>(null);
  const [editingNote, setEditingNote] = useState(false);
  /** The day whose notes are shown on an action; null means today. */
  const [picked, setPicked] = useState<{ node: string; day: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const jump = useJump(db, id);
  /** How many children are drawn; a very full domain or activity shows the rest on request. */
  const [paged, setPaged] = useState({ node: "", limit: PAGE });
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
      plan: await currentPlan(db, id),
      overdue: (await plannedItems(db, tree, new Set([id]))).filter((item) => item.status !== "completed" && plannedEnd(item) < Date.now()),
      node, tree, properties, description: record?.description ?? "",
      sessions: (await listCurrentSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)),
      covers: await listCovers(db),
      steps: await nextSteps(db, tree, new Set(), 1000),
      lastDone: (await db.getAllAsync<{ id: string }>(
        "SELECT id FROM memory_nodes WHERE status = 'active' AND json_extract(properties_json, '$.completedAt') IS NOT NULL ORDER BY json_extract(properties_json, '$.completedAt') DESC"))
        .find((item) => item.id !== id && scope.has(item.id)) ?? null,
      checkpoints: await listCheckpoints(db, id),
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

  // Opening an action asks once whether this is what is being worked on now.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const node = data?.node;
    if (!node || node.id !== id || asked.current === id) return;
    asked.current = id;
    if ((node.type !== "action" && node.type !== "task") || node.done || node.status !== "active") return;
    if (data.sessions.some((session) => session.nodeId === id && session.status === "focus")) return;
    Alert.alert("Work on this now?", `"${node.title}" goes into Focus and anything else in Focus moves to Background. It moves to Background when you leave this action.`, [
      { text: "Just looking", style: "cancel" },
      { text: "Yes, work on it", onPress: () => void act(async () => workHere(id, await startLocalSession(db, { nodeId: id, title: node.title, mode: "focus" }))) },
    ]);
  }, [data, id]);

  if (!data?.node) {
    return <Screen back={() => router.back()}><Text style={ui.muted}>{data ? "Item not found." : error ?? "Loading…"}</Text></Screen>;
  }
  const { node, tree, properties } = data;
  const archived = node.status === "archived";
  const level = node.type === "task" ? "action" : node.type;
  const text = (key: string) => typeof properties[key] === "string" ? properties[key] as string : "";
  const childType = level === "life_area" ? "activity" : level === "activity" ? "action" : null;
  const children = childType ? childrenOf(tree, id, childType) : [];
  const lastSeen = new Map(data.recent.map((item) => [item.nodeId, item.startedAt]));
  const next = new Map(data.steps.map((item) => [item.nodeId, item.text]));
  const accent = colourOf(tree, id) ?? color.accent;
  const limit = paged.node === id ? paged.limit : PAGE;
  const inOrder = [...children].sort((a, b) => Number(a.done) - Number(b.done));
  const more = inOrder.length > limit ? <Chip label={`Show more (${inOrder.length - limit} left)`} onPress={() => setPaged({ node: id, limit: limit + PAGE })} /> : null;
  const day = picked?.node === id ? picked.day : dayKey(Date.now());
  const pick = (next: string) => setPicked(next === dayKey(Date.now()) ? null : { node: id, day: next });
  const areaNode = [...pathOf(tree, id), node].find((item) => item.type === "life_area");
  const area = areaNode && { id: areaNode.id, title: areaNode.title, photo: data.covers.get(areaNode.id) };
  const picture = (item: { id: string; title: string }) => activityPicture({ ...item, photo: data.covers.get(item.id) }, area);
  const start = () => void act(async () => { glide(); await startLocalSession(db, { nodeId: id, title: node.title, mode: "focus" }); });

  return (
    <Screen back={() => router.back()} title={node.title} eyebrow={typeLabel(level).toLocaleUpperCase()} accent={accent} right={<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {childType || level === "action" ? <Pressable accessibilityRole="button" accessibilityLabel={`Search inside ${node.title}`} hitSlop={10} style={{ padding: 6 }}
          onPress={() => router.push({ pathname: "/(tabs)/search", params: { scopeNodeId: id } })}><Ionicons name="search" size={21} color={color.accent} /></Pressable> : null}
        {!archived ? <ItemMenu key={id} node={node} description={data.description} accent={accent} hasPhoto={Boolean(data.covers.get(id))} act={act} reload={() => void reload()} /> : null}
      </View>}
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

      {level === "life_area" || level === "activity" ? <CoverHeader id={id} title={node.title} photo={level === "activity" ? picture(node) : data.covers.get(id)} accent={accent}
        summary={`${level === "life_area" ? `${children.length} activit${children.length === 1 ? "y" : "ies"}` : `Activity · ${children.length} action${children.length === 1 ? "" : "s"}`} · ${formatAmount(undefined, TIME, data.time.uniqueElapsedSeconds)} spent`} /> : null}
      {/* Each level leads with what it is for. */}
      {level === "action" ? <>
        <ActionHero accent={accent}
          state={data.sessions.some((item) => item.status === "focus") ? "focus" : data.sessions.some((item) => item.status === "background") ? "background"
            : data.sessions.length ? "paused" : node.done ? "done" : "open"}
          line={data.recent[0] ? `Last worked ${when(data.recent[0].startedAt)}` : "Not worked on yet"}
          next={node.done ? null : text("nextStep") || data.checkpoints.find((item) => !item.completed_at)?.title || null}
          done={data.checkpoints.filter((item) => item.completed_at).length} total={data.checkpoints.length}
          stats={[
            { label: "Focus", value: formatAmount(undefined, TIME, data.time.focusSeconds) },
            { label: "Background", value: formatAmount(undefined, TIME, data.time.backgroundSeconds) },
            { label: data.sessionCount === 1 ? "Session" : "Sessions", value: String(data.sessionCount) },
          ]}
          description={data.description}>
          {!archived ? <View style={ui.row}>
            {!data.sessions.length ? <Button label="Start" onPress={start} /> : null}
            <Button subtle label={node.done ? "✓ Done" : "Mark done"} onPress={() => void act(async () => { glide(); await setTaskStatus(db, id, node.done ? "todo" : "completed"); })} />
            <Button subtle label={data.plan ? "Change schedule" : "Schedule"} onPress={() => setPlanFor({ id, title: node.title })} />
          </View> : null}
          {data.plan ? <Text style={ui.text}>{planLabel(data.plan)}</Text> : null}
        </ActionHero>
        {data.sessions.map((session) => <SessionCard key={session.id} session={session} act={act} />)}
        {data.overdue.slice(0, 3).map((item) => <PlannedRow key={item.key} item={item} tree={tree} act={act} movable />)}
        <ActionCalendar key={id} nodeId={id} day={day} onPick={pick} />
        <NotesArea accent={accent} day={day} onToday={() => setPicked(null)} nodeId={id} nodeTitle={node.title} archived={archived} reentryNote={text("reentryNote")} nextStep={text("nextStep")}
          refreshKey={data} onChanged={() => void reload()} />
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
        <Section title="Actions" />
        {children.length ? <CardRow>
          {inOrder.slice(0, limit).map((child, index) => <ActionCard key={child.id} index={index}
            title={child.title} accent={colourOf(tree, child.id) ?? accent} done={child.done} next={next.get(child.id)}
            meta={lastSeen.has(child.id) ? `Last started ${when(lastSeen.get(child.id)!)}` : undefined} onPress={() => router.push(`/node/${child.id}`)} />)}
        </CardRow> : <Text style={ui.muted}>No actions yet.</Text>}
        {more}
        {!archived ? <AddRow placeholder="New action" onAdd={(title) => act(() => createNode(db, { title, nodeType: "action", parentId: id }))} /> : null}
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
        {children.length ? <CardRow>
          {inOrder.slice(0, limit).map((child, index) => {
            const open = childrenOf(tree, child.id, "action").filter((item) => !item.done).length;
            const latest = data.recent.find((item) => subtree(tree, child.id).has(item.nodeId));
            return <ActivityCard key={child.id} index={index} title={child.title} accent={colourOf(tree, child.id) ?? accent} photo={picture(child)}
              lines={[`${open} open action${open === 1 ? "" : "s"}`, data.dormant.has(child.id) ? "Dormant" : latest ? `Lately ${when(latest.startedAt)}` : "Not started"]}
              onPress={() => router.push(`/node/${child.id}`)} />;
          })}
        </CardRow> : null}
        {more}
      </> : <>
        <Card onPress={(node.type === "note" || node.type === "idea") && !archived ? () => setEditingNote(true) : undefined}>
          {currentRich(text("richBody"), data.description) ? <RichText html={text("richBody")} onToggle={archived || (node.type !== "note" && node.type !== "idea") ? undefined : (index) =>
            void act(() => saveNote(db, { id: node.id, title: node.title, dateTitled: text("dateTitled") === "1" },
              { text: "", date: text("noteDate") || dayKey(Date.now()), rich: toggleCheck(text("richBody"), index) }))} />
            : <Text style={ui.text}>{data.description || "No details yet."}</Text>}</Card>
        {node.type === "note" || node.type === "idea" ? <EntryEditor nodeId={node.parentId ?? id} nodeTitle="" onClose={() => setEditingNote(false)} onChanged={() => void reload()} onRemoved={() => router.back()}
          entry={editingNote ? { kind: node.type, id, title: node.title, details: data.description || null, completedAt: null, createdAt: "",
            date: text("noteDate") || dayKey(Date.now()), dateTitled: text("dateTitled") === "1", rich: currentRich(text("richBody"), data.description) } : null} /> : null}
        <Attachments nodeId={id} archived={archived} />
      </>}

      {childType || level === "action" ? <>
        <Connections nodeId={id} archived={archived} />
        <Row title="More details" meta={level === "action" ? "Schedule, items, people, resources, measurements" : "Summary, plans, resources, usual times"}
          onPress={() => router.push({ pathname: "/node-more/[id]", params: { id } })} />
        {level === "action" ? null : <>
          <Section title={level === "life_area" ? "Timeline of this domain" : "Timeline of this activity"} />
          <DayHistory key={id} nodeId={id} />
        </>}
      </> : null}

      {planFor ? <ScheduleSheet visible nodeId={planFor.id} title={planFor.title} onClose={() => setPlanFor(null)}
        onSaved={(text) => { setMessage(text); void reload(); }} /> : null}
      <CaptureSheet visible={sheet === "capture"} contextId={id} place={node.title} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </Screen>
  );
}
