import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { formatMetric, listMetrics, listObservations, removeObservation } from "../db/metrics";
import { useSQLiteContext } from "expo-sqlite";

import { addPersonToAction, listActionPeople, listPeople, type Person } from "../db/people";
import { formatAmount, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../db/resources";
import { loadTree, sharedRelations } from "../db/views";
import { LogResourceSheet } from "./LogResourceSheet";
import { MeasureSheet } from "./MeasureSheet";
import { Button, Chip, Input, Row, Sheet, ui, useData, when } from "./ui";

/** People and resources involved in an action, and what that connects it to. */
export function Involved({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [sheet, setSheet] = useState<"add" | "resource" | "measure" | null>(null);
  const [name, setName] = useState("");
  const [limit, setLimit] = useState(8);
  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    return {
      mine: await listActionPeople(db, nodeId), all: await listPeople(db), types: await listResourceTypes(db),
      metrics: await listMetrics(db), measured: (await listObservations(db)).filter((item) => item.node_id === nodeId),
      report: await resourceReport(db, tree, nodeId), shared: await sharedRelations(db, tree, nodeId),
    };
  }, [db, nodeId]);
  if (!data) return error ? <Text style={ui.error}>{error}</Text> : null;

  const term = name.trim().toLocaleLowerCase();
  const added = new Set(data.mine.map((person) => person.id));
  const matches = data.all.filter((person) => !added.has(person.id) && person.name.toLocaleLowerCase().includes(term));
  const add = async (who: { personId: string } | { name: string }) => {
    if (await act(() => addPersonToAction(db, nodeId, who))) { setName(""); setSheet(null); }
  };
  const show = (person: Person) => router.push({ pathname: "/person/[id]", params: { id: person.id, from: nodeId } });

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Involved</Text>
      <View style={ui.row}>
        {data.mine.map((person) => <Chip key={person.id} label={person.name} selected onPress={() => show(person)} />)}
        {!archived ? <Chip label="+ Person" onPress={() => setSheet("add")} /> : null}
        {!archived ? <Chip label="+ Log resource" onPress={() => setSheet("resource")} /> : null}
        {!archived ? <Chip label="+ Measurement" onPress={() => setSheet("measure")} /> : null}
      </View>
      <Text style={ui.muted}>Time tracked: {formatAmount(undefined, TIME, data.report.total[TIME] ?? 0)}</Text>
      {data.report.entries.map((entry) => {
        const type = data.types.find((item) => item.id === entry.resource_type_id);
        return <Row key={entry.id} title={`${type?.name ?? "Resource"}: ${formatAmount(type, entry.resource_type_id, entry.amount)}`} meta={entry.note}
          right={archived ? null : <Chip label="Remove" onPress={() => void act(() => removeResourceEntry(db, entry.id))} />} />;
      })}
      {data.measured.slice(0, 20).map((item) => {
        const metric = data.metrics.find((found) => found.id === item.metric_id);
        return <Row key={item.id} title={metric ? `${metric.name}: ${formatMetric(metric, item.value)}` : String(item.value)}
          meta={[when(item.occurred_at), item.note].filter(Boolean).join(" · ")} onPress={() => router.push({ pathname: "/metric/[id]", params: { id: item.metric_id } })}
          right={archived ? null : <Chip label="Remove" onPress={() => void act(() => removeObservation(db, item.id))} />} />;
      })}
      {data.shared.length ? <Text style={ui.muted}>Related through shared people, items or resources</Text> : null}
      {data.shared.map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => router.push(`/node/${item.id}`)} />)}
      {error ? <Text style={ui.error}>{error}</Text> : null}

      <Sheet visible={sheet === "add"} title="Add a person" onClose={() => setSheet(null)}>
        <Input autoFocus value={name} onChangeText={setName} placeholder="Name" />
        {matches.slice(0, limit).map((person) => <Row key={person.id} title={person.name}
          meta={person.where ? `Same person as in ${person.where}` : "Added before"} onPress={() => void add({ personId: person.id })} />)}
        {matches.length > limit ? <Chip label={`Show more (${matches.length - limit})`} onPress={() => setLimit(limit + 20)} /> : null}
        {term ? <Button label={`Add “${name.trim()}” as a new person`} onPress={() => void add({ name })} /> : null}
      </Sheet>
      <MeasureSheet visible={sheet === "measure"} contextId={nodeId} onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <LogResourceSheet visible={sheet === "resource"} contextId={nodeId} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </View>
  );
}
