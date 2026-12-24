import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { addPersonToAction, listActionPeople, listPeople, removePersonFromAction } from "../db/people";
import { formatAmount, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../db/resources";
import { loadTree, sharedRelations } from "../db/views";
import { LogResourceSheet } from "./LogResourceSheet";
import { Button, Chip, Input, Row, Sheet, ui, useData } from "./ui";

/** People and resources involved in an action, and what that connects it to. */
export function Involved({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [sheet, setSheet] = useState<"person" | "resource" | null>(null);
  const [name, setName] = useState("");
  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    return {
      mine: await listActionPeople(db, nodeId), all: await listPeople(db), types: await listResourceTypes(db),
      report: await resourceReport(db, tree, nodeId), shared: await sharedRelations(db, tree, nodeId),
    };
  }, [db, nodeId]);
  if (!data) return error ? <Text style={ui.error}>{error}</Text> : null;

  const term = name.trim().toLocaleLowerCase();
  const added = new Set(data.mine.map((person) => person.id));
  const matches = data.all.filter((person) => !added.has(person.id) && person.name.toLocaleLowerCase().includes(term)).slice(0, 8);
  const add = async (who: { personId: string } | { name: string }) => {
    if (await act(() => addPersonToAction(db, nodeId, who))) { setName(""); setSheet(null); }
  };

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Involved</Text>
      <View style={ui.row}>
        {data.mine.map((person) => <Chip key={person.id} label={person.name} selected onPress={() => Alert.alert(person.name,
          `Involved in ${person.actions} action${person.actions === 1 ? "" : "s"}.`, [
            { text: "Keep", style: "cancel" },
            { text: "Remove from this action", style: "destructive", onPress: () => void act(() => removePersonFromAction(db, nodeId, person.id)) },
          ])} />)}
        {!archived ? <Chip label="+ Person" onPress={() => setSheet("person")} /> : null}
        {!archived ? <Chip label="+ Resource" onPress={() => setSheet("resource")} /> : null}
      </View>
      <Text style={ui.muted}>Time tracked: {formatAmount(undefined, TIME, data.report.total[TIME] ?? 0)}</Text>
      {data.report.entries.map((entry) => {
        const type = data.types.find((item) => item.id === entry.resource_type_id);
        return <Row key={entry.id} title={`${type?.name ?? "Resource"}: ${formatAmount(type, entry.resource_type_id, entry.amount)}`} meta={entry.note}
          right={archived ? null : <Chip label="Remove" onPress={() => void act(() => removeResourceEntry(db, entry.id))} />} />;
      })}
      {data.shared.map((item) => <Row key={item.id} title={item.title} meta={`Related: ${item.reason}`} onPress={() => router.push(`/node/${item.id}`)} />)}
      {error ? <Text style={ui.error}>{error}</Text> : null}

      <Sheet visible={sheet === "person"} title="Add a person" onClose={() => setSheet(null)}>
        <Input autoFocus value={name} onChangeText={setName} placeholder="Name" />
        {matches.map((person) => <Row key={person.id} title={person.name}
          meta={`Same person · in ${person.actions} action${person.actions === 1 ? "" : "s"}`} onPress={() => void add({ personId: person.id })} />)}
        {term ? <Button label={`Add “${name.trim()}” as a new person`} onPress={() => void add({ name })} /> : null}
      </Sheet>
      <LogResourceSheet visible={sheet === "resource"} contextId={nodeId} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </View>
  );
}
