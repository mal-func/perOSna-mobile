import { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { calculateTrackingMetrics } from "@perosna/domain";

import { Attachments } from "../../src/components/Attachments";
import { typeLabel } from "../../src/components/Hierarchy";
import { Involved } from "../../src/components/Involved";
import { ItemsCard } from "../../src/components/ItemsCard";
import { PlannedRow } from "../../src/components/Planned";
import { ScheduleSheet, type Series } from "../../src/components/ScheduleSheet";
import { Card, Chip, Collapsible, color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { UsualTimes, windowsLabel } from "../../src/components/UsualTimes";
import { adherence, offBy } from "../../src/db/insights";
import { formatMetric, summariseMetrics } from "../../src/db/metrics";
import { materializeUpcoming, stopRepeating } from "../../src/db/plan";
import { windowsOf, type Availability } from "../../src/db/repository";
import { formatAmount, listResourceTypes, resourceReport, TIME } from "../../src/db/resources";
import {
  allSessions, childrenOf, containedWith, history, isDormant, lastWorkedByNode, loadTree, loggedRelations, pathOf, plannedItems, recentWork, sharedRelations, subtree,
  type PlannedItem,
} from "../../src/db/views";

type Record_ = { description: string | null; properties_json: string };

/** Everything about an item that is not needed to get on with it. */
export default function ItemDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const [sheet, setSheet] = useState<"schedule" | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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
    let parentUsual: Availability[] = [];
    for (let parent = node.parentId; parent && !parentUsual.length; parent = tree.get(parent)?.parentId ?? null) {
      const row = await db.getFirstAsync<{ window: string | null }>("SELECT json_extract(properties_json, '$.availability') AS window FROM memory_nodes WHERE id = ?", parent);
      if (row?.window) parentUsual = windowsOf(JSON.parse(row.window));
    }
    return {
      node, tree, properties, parentUsual, description: record?.description ?? "", connections: connections.size,
      metrics: await summariseMetrics(db, scope),
      sessionCount: (await allSessions(db)).filter((session) => session.nodeId && scope.has(session.nodeId)).length,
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
  const allActions = [...subtree(tree, id)].map((item) => tree.get(item)!).filter((item) => item.type === "action" && item.id !== id);
  const resources = Object.entries(data.report.total).filter(([, amount]) => amount > 0)
    .map(([typeId, amount]) => formatAmount(data.types.find((type) => type.id === typeId), typeId, amount));
  const chain = [...pathOf(tree, id), node];
  const accent = chain.find((item) => item.accent)?.accent ?? color.accent;
  const usedItems = [...new Map(data.items.filter((item) => subtree(tree, id).has(item.node_id)).map((item) => [item.id, item])).values()];
  const usual = windowsOf(properties.availability);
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

  return (
    <Screen back={() => router.back()} title="More details" eyebrow={node.title.toLocaleUpperCase()} accent={accent}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      <Section title="Schedule" link={archived ? undefined : "+ Add time"} onLink={() => setSheet("schedule")} />
        {data.planned.map((item) => <PlannedRow key={item.key} item={item} tree={tree} act={act} movable onSeries={editSeries} />)}
        {data.planned.some((item) => item.repeats) ? <Chip label="Stop repeating" onPress={() => void act(() => stopRepeating(db, id))} /> : null}
      {level === "action" ? <>
        <ItemsCard nodeId={id} archived={archived} />
        <Involved nodeId={id} archived={archived} />
      </> : null}
        <Card title="Summary">
          <Text style={ui.text}>{[
            level === "life_area" ? `${children.length} activities${children.some((item) => data.dormant.has(item.id)) ? ` (${children.filter((item) => data.dormant.has(item.id)).length} dormant)` : ""}` : null,
            level !== "action" ? `${allActions.filter((item) => item.done).length} of ${allActions.length} actions done` : null,
          ].filter(Boolean).join(" · ") || (node.done ? "Done" : "Open")}{` · ${data.sessionCount} session${data.sessionCount === 1 ? "" : "s"}`}</Text>
          <Text style={ui.muted}>Focus {formatAmount(undefined, TIME, data.time.focusSeconds)} · background {formatAmount(undefined, TIME, data.time.backgroundSeconds)}{data.recent[0] ? ` · last active ${when(data.recent[0].startedAt)}` : ""}</Text>
          <Text style={ui.muted}>Used: {resources.join(" · ") || "nothing yet"}</Text>
          <View style={ui.row}>
            <Chip label="Resources" onPress={() => router.push({ pathname: "/resource/[id]", params: { id: TIME, scope: id, period: "all" } })} />
            <Chip label={`${data.connections} connected · explore`} onPress={() => router.push({ pathname: "/(tabs)/graph", params: { rootId: id } })} />
          </View>
        </Card>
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

      {childType && !archived ? <Collapsible title={usual.length ? `Usual times: ${windowsLabel(usual)}` : "Usual times"}>
        <UsualTimes nodeId={id} value={usual} act={act} />
      </Collapsible> : null}

      <Collapsible title="History">
        {data.log.map((entry) => <Text key={entry.id} style={ui.muted}>{when(entry.occurredAt)} · {entry.eventType}{entry.title ? ` · ${entry.title}` : ""}</Text>)}
      </Collapsible>

      <ScheduleSheet key={series?.occurrenceId ?? "new"} visible={sheet === "schedule"} nodeId={id} title={node.title} series={series}
        usual={usual.length ? usual : data.parentUsual}
        onClose={() => { setSheet(null); setSeries(null); }} onSaved={(text) => { setMessage(text); void reload(); }} />
    </Screen>
  );
}
