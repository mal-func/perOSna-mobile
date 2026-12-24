import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { LogResourceSheet } from "../../src/components/LogResourceSheet";
import { Button, Chip, color, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { formatAmount, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../../src/db/resources";
import { loadTree, pathOf } from "../../src/db/views";

export default function ResourcesScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ scope?: string }>();
  const [scope, setScope] = useState<string | null>(null);
  const [typeId, setTypeId] = useState(TIME);
  const [adding, setAdding] = useState(false);
  useEffect(() => { setScope(params.scope ?? null); }, [params.scope]);

  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    const current = scope && tree.has(scope) ? scope : null;
    return { tree, current, types: await listResourceTypes(db), report: await resourceReport(db, tree, current) };
  }, [db, scope]);
  if (!data) return <Screen title="Resources"><Text style={ui.muted}>{error ?? "Loading…"}</Text></Screen>;

  const { tree, current, types, report } = data;
  const kinds = [{ id: TIME, name: "Time", unit: "" }, ...types];
  const amount = (id: string, value: number) => formatAmount(types.find((type) => type.id === id), id, value);
  const rows = [...report.rows].sort((a, b) => (b.usage[typeId] ?? 0) - (a.usage[typeId] ?? 0));
  const peak = Math.max(1, ...rows.map((row) => row.usage[typeId] ?? 0));
  const node = current ? tree.get(current)! : null;
  const childName = !node ? "life area" : node.type === "life_area" ? "activity" : "action";

  return (
    <Screen title="Resources" subtitle={node ? [...pathOf(tree, node.id), node].map((item) => item.title).join(" › ") : "Everything"}>
      {node ? <Chip label="‹ Up a level" onPress={() => setScope(node.parentId)} /> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <View style={ui.row}>
        {kinds.map((kind) => <Pressable key={kind.id} accessibilityRole="button" accessibilityState={{ selected: typeId === kind.id }} onPress={() => setTypeId(kind.id)}
          style={[ui.card, { minWidth: "30%", flexGrow: 1, gap: 2 }, typeId === kind.id && { borderColor: color.accent }]}>
          <Text style={ui.muted}>{kind.name}</Text>
          <Text style={[ui.title, { fontSize: 18 }]}>{amount(kind.id, report.total[kind.id] ?? 0)}</Text>
        </Pressable>)}
      </View>
      <Button label="Add resource use" onPress={() => setAdding(true)} />

      {node?.type !== "action" ? <>
        <Section title={`By ${childName}`} />
        {rows.map((row) => {
          const value = row.usage[typeId] ?? 0;
          return <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`${row.title}, ${amount(typeId, value)}`} disabled={row.type === "uncategorised"} onPress={row.type === "uncategorised" ? undefined : () => setScope(row.id)} style={{ gap: 4, paddingVertical: 4 }}>
            <View style={ui.header}>
              <Text style={[ui.text, { flex: 1 }]}>{row.title}{row.type === "uncategorised" ? "" : " ›"}</Text>
              <Text style={ui.muted}>{amount(typeId, value)}</Text>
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
        const entryNode = tree.get(entry.node_id);
        const removedAncestor = [...pathOf(tree, entry.node_id), ...(entryNode ? [entryNode] : [])].find((item) => item.status === "deleted");
        const context = removedAncestor ? `Uncategorised · removed ${removedAncestor.type.replace(/_/g, " ")}: ${removedAncestor.title}` : entryNode?.title;
        return <Row key={entry.id} title={`${type?.name ?? "Resource"}: ${amount(entry.resource_type_id, entry.amount)}`}
          meta={[when(entry.occurred_at), context, entry.note].filter(Boolean).join(" · ")}
          onPress={entryNode?.status === "deleted" ? undefined : () => router.push(`/node/${entry.node_id}`)}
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
