import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { calculateTrackingMetrics } from "@perosna/domain";

import { Attachments } from "../../src/components/Attachments";
import { CoverControls, CoverHeader } from "../../src/components/Cover";
import { listCovers } from "../../src/db/covers";
import { DayHistory } from "../../src/components/DayHistory";
import { ReturnFeed } from "../../src/components/ReturnFeed";
import { useJump } from "../../src/components/useJump";
import { markOpened } from "../../src/opened";
import { CaptureSheet } from "../../src/components/CaptureSheet";
import { Checkpoints } from "../../src/components/Checkpoints";
import { Breadcrumbs, MoveControl, typeLabel } from "../../src/components/Hierarchy";
import { Involved } from "../../src/components/Involved";
import { ItemsCard } from "../../src/components/ItemsCard";
import { PlannedRow } from "../../src/components/Planned";
import { ScheduleSheet, type Series } from "../../src/components/ScheduleSheet";
import { UsualTimes, windowLabel } from "../../src/components/UsualTimes";
import { SessionCard } from "../../src/components/Sessions";
import { TimeAxis } from "../../src/components/TimeAxis";
import { AddRow, AREA_ACCENTS, Button, Card, Chip, Collapsible, color, Input, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { adherence, offBy, returnCandidates } from "../../src/db/insights";
import { formatMetric, summariseMetrics } from "../../src/db/metrics";
import { reconcileScheduledReminders } from "../../src/notifications";
import { materializeUpcoming, stopRepeating } from "../../src/db/plan";
import {
  archiveNode, createNode, deleteNode, listCurrentSessions, restoreNode, setLifecycle, setTaskStatus, startLocalSession, transitionLocalSession, updateNode,
  type Availability, setAccent,
} from "../../src/db/repository";
import { formatAmount, listResourceTypes, resourceReport, TIME } from "../../src/db/resources";
import {
  allSessions, childrenOf, containedWith, history, isDormant, lastWorkedByNode, loadTree, loggedRelations, pathOf, plannedItems, recentWork, sharedRelations, subtree,
  type PlannedItem,
} from "../../src/db/views";

type Record_ = { description: string | null; properties_json: string };

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<"capture" | "schedule" | null>(null);
  const [draft, setDraft] = useState<{ title: string; description: string } | null>(null);
  const [left, setLeft] = useState<{ reentryNote: string; nextStep: string } | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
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
    const connections = new Set([
      ...containedWith(tree, id).map((item) => item.id),
      ...(await loggedRelations(db, tree, id)).map((item) => item.id),
      ...(await sharedRelations(db, tree, id)).map((item) => item.id),
    ]);
    // An action follows the usual times of its activity or area.
    let parentUsual: Availability | null = null;
    for (let parent = node.parentId; parent && !parentUsual; parent = tree.get(parent)?.parentId ?? null) {
      const row = await db.getFirstAsync<{ window: string | null }>("SELECT json_extract(properties_json, '$.availability') AS window FROM memory_nodes WHERE id = ?", parent);
      if (row?.window) parentUsual = JSON.parse(row.window) as Availability;
    }
    return {
      node, tree, properties, parentUsual, description: record?.description ?? "", connections: connections.size,
      sessions: (await listCurrentSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)),
      metrics: await summariseMetrics(db, scope),
      cover: (await listCovers(db)).get(id),
      lastDone: (await db.getAllAsync<{ id: string }>(
        "SELECT id FROM memory_nodes WHERE status = 'active' AND json_extract(properties_json, '$.completedAt') IS NOT NULL ORDER BY json_extract(properties_json, '$.completedAt') DESC"))
        .find((item) => item.id !== id && scope.has(item.id)) ?? null,
      sessionCount: (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)).length,
      saved: (await returnCandidates(db, tree, Date.now(), 1000)).find((item) => scope.has(item.nodeId) && (item.nextStep || item.checkpoint)) ?? null,
      items: await db.getAllAsync<{ id: string; name: string; node_id: string }>(
        "SELECT i.id, i.name, a.node_id FROM item_action_links a JOIN items i ON i.id = a.item_id WHERE a.removed_at IS NULL ORDER BY i.name"),
      recent: await recentWork(db, tree, scope, 5),
      planned: (await plannedItems(db, tree, new Set([id]))).filter((item) => item.status !== "completed").slice(0, 4),
      report: await resourceReport(db, tree, id),
      types: await listResourceTypes(db),
      time: calculateTrackingMetrics(
        (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)).flatMap((session) => session.segments),
        { from: "1970-01-01T00:00:00.000Z", to: new Date().toISOString(), trackingStartedAt: null },
      ),
      log: await history(db, tree, scope, 40),
      versus: await adherence(db, tree, id),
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
  const allActions = [...subtree(tree, id)].map((item) => tree.get(item)!).filter((item) => item.type === "action" && item.id !== id);
  const resources = Object.entries(data.report.total).filter(([, amount]) => amount > 0)
    .map(([typeId, amount]) => formatAmount(data.types.find((type) => type.id === typeId), typeId, amount));
  const chain = [...pathOf(tree, id), node];
  const accent = chain.find((item) => item.accent)?.accent ?? color.accent;
  const usedItems = [...new Map(data.items.filter((item) => subtree(tree, id).has(item.node_id)).map((item) => [item.id, item])).values()];
  const whereLeft = left ?? { reentryNote: text("reentryNote"), nextStep: text("nextStep") };
  const usual = (properties.availability as Availability | undefined) ?? null;
  // Starts from how it repeats now, so only what is changed changes.
  const editSeries = (item: PlannedItem) => void act(async () => {
    const rule = await db.getFirstAsync<{ frequency: string; interval: number; duration_seconds: number | null; by_weekday_json: string | null; reminder_offset_seconds: number | null }>(
      "SELECT r.frequency, r.interval, r.duration_seconds, r.by_weekday_json, r.reminder_offset_seconds FROM task_occurrences o JOIN recurrence_rules r ON r.id = o.recurrence_rule_id WHERE o.id = ?", item.id);
    if (!rule) throw new Error("That repeating plan no longer exists.");
    setSeries({
      occurrenceId: item.id, at: item.at, repeat: rule.frequency === "custom" ? "weekly" : rule.frequency as Series["repeat"],
      interval: rule.interval, minutes: Math.round((rule.duration_seconds ?? 3600) / 60),
      weekdays: rule.by_weekday_json ? JSON.parse(rule.by_weekday_json) as number[] : [],
      reminderOffsetSeconds: rule.reminder_offset_seconds,
    });
    setSheet("schedule");
  });
  const start = (mode: "focus" | "background") => void act(() => startLocalSession(db, { nodeId: id, title: node.title, mode }));

  return (
    <Screen back={() => router.back()} title={node.title} eyebrow={typeLabel(level).toLocaleUpperCase()} accent={accent} subtitle={[data.dormant.has(id) && (properties.lifecycle ?? "ongoing") === "ongoing" ? "Dormant" : "", archived ? "Archived" : ""].filter(Boolean).join(" · ") || undefined}
      floating={!archived && childType ? <Pressable accessibilityRole="button" accessibilityLabel="Quick note" onPress={() => setSheet("capture")}
        style={[ui.button, { position: "absolute", right: 18, bottom: insets.bottom + 16, flexDirection: "row", gap: 6, borderRadius: 26, minHeight: 52 }]}>
        <Ionicons name="add" size={20} color={color.onAccent} /><Text style={ui.buttonText}>Quick note</Text>
      </Pressable> : null}>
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
      {data.sessions.map((session) => <SessionCard key={session.id} session={session} act={act} />)}
      {level === "action" ? <>
        {!archived ? <View style={ui.row}>
          {!data.sessions.length ? <><Button label="Start" onPress={() => start("focus")} /><Button subtle label="In background" onPress={() => start("background")} /></> : null}
          <Button subtle label={node.done ? "✓ Done" : "Mark done"} onPress={() => void act(() => setTaskStatus(db, id, node.done ? "todo" : "completed"))} />
        </View> : null}
        <Checkpoints nodeId={id} archived={archived} />
        <Card title="Where you left off">
          <Input multiline editable={!archived} value={whereLeft.reentryNote} onChangeText={(reentryNote) => setLeft({ ...whereLeft, reentryNote })} placeholder="What happened, what was on your mind" />
          <Input editable={!archived} value={whereLeft.nextStep} onChangeText={(nextStep) => setLeft({ ...whereLeft, nextStep })} placeholder="Next step" />
          {left ? <Button label="Save" onPress={() => void act(async () => { await updateNode(db, id, { title: node.title, ...left }); setLeft(null); })} /> : null}
        </Card>
        <Section title="Schedule" link={archived ? undefined : "+ Add time"} onLink={() => setSheet("schedule")} />
        {data.planned.map((item) => <PlannedRow key={item.key} item={item} tree={tree} act={act} movable onSeries={editSeries} />)}
        {data.planned.some((item) => item.repeats) ? <Chip label="Stop repeating" onPress={() => void act(() => stopRepeating(db, id))} /> : null}
        <ItemsCard nodeId={id} archived={archived} />
        <Involved nodeId={id} archived={archived} />
        <Section title="Notes and ideas" />
        {!archived ? <AddRow placeholder="New note" onAdd={(title) => act(() => createNode(db, { title, nodeType: "note", parentId: id }))} /> : null}
        {notes.map((note) => <Row key={note.id} title={note.title} onPress={() => router.push(`/node/${note.id}`)} />)}
      </> : level === "activity" ? <>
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
        {data.planned.map((item) => <PlannedRow key={item.key} item={item} tree={tree} act={act} movable onSeries={editSeries} />)}
        {data.planned.some((item) => item.repeats) ? <Chip label="Stop repeating" onPress={() => void act(() => stopRepeating(db, id))} /> : null}
      </> : level === "life_area" ? <>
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
        {data.recent.length ? <Section title="Recent activity" /> : null}
        {data.recent.slice(0, 3).map((item) => <Row key={item.sessionId} title={item.title} onPress={() => router.push(`/node/${item.nodeId}`)}
          meta={`${when(item.startedAt)} · ${item.status}${item.checkpoint ? `\nLast checkpoint: ${item.checkpoint}` : ""}`} />)}
        {data.planned.map((item) => <PlannedRow key={item.key} item={item} tree={tree} act={act} movable onSeries={editSeries} />)}
        {data.planned.some((item) => item.repeats) ? <Chip label="Stop repeating" onPress={() => void act(() => stopRepeating(db, id))} /> : null}
      </> : <>
        {draft ? null : <Card><Text style={ui.text}>{data.description || "No details yet."}</Text></Card>}
        <Attachments nodeId={id} archived={archived} />
      </>}

      {childType || level === "action" ? <>
        <Section title={level === "life_area" ? "Time spent here" : "Days you worked on this"} />
        <DayHistory key={id} nodeId={id} />
        <Collapsible title="Plans on a time axis"><TimeAxis key={id} nodeId={id} /></Collapsible>
        <Card title="Summary">
          <Text style={ui.text}>{[
            level === "life_area" ? `${children.length} activities${children.some((item) => data.dormant.has(item.id)) ? ` (${children.filter((item) => data.dormant.has(item.id)).length} dormant)` : ""}` : null,
            level !== "action" ? `${allActions.filter((item) => item.done).length} of ${allActions.length} actions done` : null,
          ].filter(Boolean).join(" · ") || (node.done ? "Done" : "Open")}{` · ${data.sessionCount} session${data.sessionCount === 1 ? "" : "s"}`}</Text>
          <Text style={ui.muted}>Focus {formatAmount(undefined, TIME, data.time.focusSeconds)} · background {formatAmount(undefined, TIME, data.time.backgroundSeconds)}{data.recent[0] ? ` · last active ${when(data.recent[0].startedAt)}` : ""}</Text>
          <Text style={ui.muted}>Used: {resources.join(" · ") || "nothing yet"}</Text>
          <View style={ui.row}>
            {childType && !archived ? <Chip label="Schedule" onPress={() => setSheet("schedule")} /> : null}
            <Chip label="Resources" onPress={() => router.push({ pathname: "/resource/[id]", params: { id: TIME, scope: id, period: "all" } })} />
            <Chip label={`${data.connections} connected · explore`} onPress={() => router.push({ pathname: "/(tabs)/graph", params: { rootId: id } })} />
          </View>
        </Card>
      </> : null}

      {data.metrics.length ? <View style={{ gap: 6 }}>
        <Section title="Measurements" />
        {data.metrics.map(({ metric, value, count }) => <Row key={metric.id} title={`${metric.name}: ${formatMetric(metric, value)}`}
          meta={`${count} recorded here`} onPress={() => router.push({ pathname: "/metric/[id]", params: { id: metric.id } })} />)}
      </View> : null}

      {childType && usedItems.length ? <View style={{ gap: 6 }}>
        <Section title="Items" />
        <View style={ui.row}>{usedItems.map((item) => <Chip key={item.id} label={item.name} onPress={() => router.push({ pathname: "/item/[id]", params: { id: item.id } })} />)}</View>
      </View> : null}
      {level === "action" ? <Attachments nodeId={id} archived={archived} /> : null}

      {data.versus.periods.length || data.versus.due ? <Card title="Plan versus actual">
        {data.versus.due ? <Text style={ui.text}>Worked on {data.versus.kept} of {data.versus.due} scheduled times
          {data.versus.plannedSeconds ? ` · ${formatAmount(undefined, TIME, data.versus.trackedSeconds)} tracked on those days, ${formatAmount(undefined, TIME, data.versus.plannedSeconds)} planned` : ""}</Text> : null}
        {data.versus.averageStartMinutes !== null ? <Text style={ui.muted}>Started {offBy(data.versus.averageStartMinutes)} on average, over {data.versus.startedCount} timed block{data.versus.startedCount === 1 ? "" : "s"}</Text> : null}
        {data.versus.periods.map((period) => <View key={period.key} style={{ gap: 2 }}>
          <Text style={ui.itemTitle}>{period.title}: {when(period.start, true)} to {when(new Date(period.end - 1), true)}</Text>
          <Text style={ui.muted}>{formatAmount(undefined, TIME, period.insideSeconds)} in the period{period.targetSeconds ? ` of ${formatAmount(undefined, TIME, period.targetSeconds)} target (${Math.round((period.insideSeconds / period.targetSeconds) * 100)}%)` : ""}{period.outsideSeconds ? ` · ${formatAmount(undefined, TIME, period.outsideSeconds)} outside it` : ""}</Text>
          <Text style={ui.muted}>{period.firstWorked ? `First worked ${when(period.firstWorked)}` : "Not started"}{period.over && period.pending ? ` · ${period.pending} actions still open after the end` : ""}</Text>
        </View>)}
      </Card> : null}

      {childType && !archived ? <Collapsible title={usual ? `Usual times: ${windowLabel(usual)}` : "Usual times"}>
        <UsualTimes nodeId={id} value={usual} act={act} />
      </Collapsible> : null}

      <Collapsible title="History">
        {data.log.map((entry) => <Text key={entry.id} style={ui.muted}>{when(entry.occurredAt)} · {entry.eventType}{entry.title ? ` · ${entry.title}` : ""}</Text>)}
      </Collapsible>

      {!archived ? <Collapsible title="Edit, move, archive or delete">
        {level === "life_area" ? <CoverControls nodeId={id} hasPhoto={Boolean(data.cover)} act={act} /> : null}
        {level === "life_area" ? <View style={ui.row}>
          <Text style={ui.muted}>Colour</Text>
          {AREA_ACCENTS.map((value, index) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`Colour ${index + 1}`} accessibilityState={{ selected: accent === value }}
            onPress={() => void act(() => setAccent(db, id, value))} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: value, borderWidth: accent === value ? 3 : 0, borderColor: color.text }} />)}
        </View> : null}
        <Input value={draft?.title ?? node.title} onChangeText={(title) => setDraft({ description: data.description, ...draft, title })} placeholder="Title" />
        <Input multiline value={draft?.description ?? data.description} onChangeText={(description) => setDraft({ title: node.title, ...draft, description })} placeholder="Details" />
        {draft ? <Button label="Save changes" onPress={() => void act(async () => { await updateNode(db, id, draft); setDraft(null); })} /> : null}
        <MoveControl nodeId={id} nodeType={node.type} onMoved={() => void reload()} />
        {["life_area", "activity", "action", "task"].includes(node.type) ? <Button subtle
          label={node.type === "life_area" || node.type === "activity" ? "Delete category and everything inside it" : "Delete action"}
          onPress={() => Alert.alert(
            node.type === "life_area" || node.type === "activity" ? "Delete this category and its contents?" : "Delete this action?",
            "It will disappear from active views. Its historical tracking time will remain in the timeline as Uncategorised, labelled with the removed category. Future schedules and reminders will be cancelled. This cannot be undone from the app.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Delete", style: "destructive", onPress: () => void act(async () => {
                await deleteNode(db, id);
                router.back();
                await reconcileScheduledReminders(db);
              }) },
            ],
          )} /> : null}
        <Button subtle label="Archive" onPress={() => Alert.alert("Archive this item?", "It is hidden from active views. Its history stays.", [
          { text: "Cancel", style: "cancel" },
          { text: "Archive", style: "destructive", onPress: () => void act(() => archiveNode(db, id)).then((ok) => { if (ok) router.back(); }) },
        ])} />
      </Collapsible> : null}

      {planFor ? <ScheduleSheet visible nodeId={planFor.id} title={planFor.title} onClose={() => setPlanFor(null)}
        onSaved={(text) => { setMessage(text); void reload(); }} /> : null}
      <CaptureSheet visible={sheet === "capture"} contextId={id} place={node.title} onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <ScheduleSheet key={series?.occurrenceId ?? "new"} visible={sheet === "schedule"} nodeId={id} title={node.title} series={series}
        usual={usual ?? data.parentUsual}
        onClose={() => { setSheet(null); setSeries(null); }} onSaved={(text) => { setMessage(text); void reload(); }} />
    </Screen>
  );
}
