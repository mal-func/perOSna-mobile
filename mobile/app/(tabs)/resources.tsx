import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { LogResourceSheet } from "../../src/components/LogResourceSheet";
import { Button, Chip, color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { formatAmount, IDLE, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../../src/db/resources";
import { loadTree, pathOf } from "../../src/db/views";

const PERIODS = [["today", "Today", 1], ["week", "7 days", 7], ["month", "30 days", 30], ["all", "All time", 0]] as const;
type Period = typeof PERIODS[number][0];
/** Local midnight at the start of the period. */
const startOf = (days: number) => {
  if (!days) return null;
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (days - 1));
  return date.toISOString();
};

export default function ResourcesScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ scope?: string }>();
  const [scope, setScope] = useState<string | null>(null);
  const [typeId, setTypeId] = useState(TIME);
  const [adding, setAdding] = useState(false);
  const [period, setPeriod] = useState<Period>("today");
  useEffect(() => { setScope(params.scope ?? null); }, [params.scope]);

  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    const current = scope && tree.has(scope) ? scope : null;
    return { tree, current, types: await listResourceTypes(db), report: await resourceReport(db, tree, current, startOf(PERIODS.find(([key]) => key === period)![2])) };
  }, [db, scope, period]);
  if (!data) return <Screen title="Resources"><Text style={ui.muted}>{error ?? "Loading…"}</Text></Screen>;

  const { tree, current, types, report } = data;
  const kinds = [{ id: TIME, name: "Time", unit: "" }, ...(current ? [] : [{ id: IDLE, name: "Idle", unit: "" }]), ...types];
  const selected = current && typeId === IDLE ? TIME : typeId;
  const amount = (id: string, value: number) => formatAmount(types.find((type) => type.id === id), id, value);
  const rows = [...report.rows].sort((a, b) => (b.usage[selected] ?? 0) - (a.usage[selected] ?? 0));
  const peak = Math.max(1, ...rows.map((row) => row.usage[selected] ?? 0));
  const tracked = report.total[TIME] ?? 0;
  const idle = report.total[IDLE] ?? 0;
  const node = current ? tree.get(current)! : null;
  const childName = !node ? "life area" : node.type === "life_area" ? "activity" : "action";

  return (
    <Screen title="Resources" subtitle={node ? [...pathOf(tree, node.id), node].map((item) => item.title).join(" › ") : "Everything"}>
      {node ? <Chip label="‹ Up a level" onPress={() => setScope(node.parentId)} /> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <View style={ui.row}>{PERIODS.map(([key, label]) => <Chip key={key} label={label} selected={period === key} onPress={() => setPeriod(key)} />)}</View>
      <View style={ui.row}>
        {kinds.map((kind) => <Pressable key={kind.id} accessibilityRole="button" accessibilityState={{ selected: selected === kind.id }} onPress={() => setTypeId(kind.id)}
          style={[ui.card, { minWidth: "30%", flexGrow: 1, gap: 2 }, selected === kind.id && { borderColor: color.accent }]}>
          <Text style={ui.muted}>{kind.name}</Text>
          <Text style={[ui.title, { fontSize: 18 }]}>{amount(kind.id, report.total[kind.id] ?? 0)}</Text>
        </Pressable>)}
      </View>
      <Button label="Add resource use" onPress={() => setAdding(true)} />

      {selected === IDLE ? <>
        <Section title="Tracked and idle" />
        <View accessibilityLabel={`${amount(TIME, tracked)} tracked, ${amount(IDLE, idle)} idle`} style={{ flexDirection: "row", height: 14, borderRadius: 7, overflow: "hidden", backgroundColor: color.raised }}>
          <View style={{ flex: tracked, backgroundColor: color.accent }} />
          <View style={{ flex: idle, backgroundColor: color.blue }} />
        </View>
        <Text style={ui.muted}>{report.total[IDLE] === undefined ? "Idle time is counted from the first session you start."
          : `${amount(TIME, tracked)} tracked (gold) · ${amount(IDLE, idle)} idle or unrecorded (blue). Counted from your first session; paused time is idle.`}</Text>
        {report.idle.slice(0, 20).map((gap) => {
          const seconds = (Date.parse(gap.end) - Date.parse(gap.start)) / 1000;
          return seconds < 60 ? null : <Row key={gap.start} title={`${when(gap.start)} to ${when(gap.end)}`} meta={amount(IDLE, seconds)} />;
        })}
        <Button subtle label="Fill gaps in Timeline" onPress={() => router.push("/(tabs)/timeline")} />
      </> : node?.type !== "action" ? <>
        <Section title={`By ${childName}`} />
        {rows.map((row) => {
          const value = row.usage[selected] ?? 0;
          return <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`${row.title}, ${amount(selected, value)}`} disabled={row.type === "uncategorised"} onPress={row.type === "uncategorised" ? undefined : () => setScope(row.id)} style={{ gap: 4, paddingVertical: 4 }}>
            <View style={ui.header}>
              <Text style={[ui.text, { flex: 1 }]}>{row.title}{row.type === "uncategorised" ? "" : " ›"}</Text>
              <Text style={ui.muted}>{amount(selected, value)}</Text>
            </View>
            <View style={{ height: 10, borderRadius: 5, backgroundColor: color.raised }}>
              <View style={{ height: 10, borderRadius: 5, width: `${(value / peak) * 100}%`, backgroundColor: color.accent }} />
            </View>
          </Pressable>;
        })}
        {!rows.length ? <Text style={ui.muted}>Nothing to compare yet.</Text> : null}
      </> : <Button subtle label="Open this action" onPress={() => router.push(`/node/${node.id}`)} />}

      <Section title="Logged" />
      {report.entries.slice(0, 50).map((entry) => {
        const type = types.find((item) => item.id === entry.resource_type_id);
        const entryNode = entry.node_id ? tree.get(entry.node_id) : undefined;
        const removedAncestor = [...(entry.node_id ? pathOf(tree, entry.node_id) : []), ...(entryNode ? [entryNode] : [])].find((item) => item.status === "deleted");
        const context = removedAncestor ? `Uncategorised · removed ${removedAncestor.type.replace(/_/g, " ")}: ${removedAncestor.title}` : entryNode?.title;
        return <Row key={entry.id} title={`${type?.name ?? "Resource"}: ${amount(entry.resource_type_id, entry.amount)}`}
          meta={[when(entry.occurred_at), context, entry.note].filter(Boolean).join(" · ")}
          onPress={!entryNode || entryNode.status === "deleted" ? undefined : () => router.push(`/node/${entry.node_id}`)}
          right={<Chip label="Remove" onPress={() => Alert.alert("Remove this entry?", undefined, [
            { text: "Keep", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => void act(() => removeResourceEntry(db, entry.id)) },
          ])} />} />;
      })}
      {!report.entries.length ? <Text style={ui.muted}>Money and other amounts you add appear here.</Text> : null}
      <LogResourceSheet visible={adding} contextId={current} onClose={() => setAdding(false)} onSaved={() => void reload()} />
    </Screen>
  );
}
