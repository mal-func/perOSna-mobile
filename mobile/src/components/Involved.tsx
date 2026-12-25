import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { addPersonToAction, listActionPeople, listPeople, listPersonActions, removePersonFromAction, setPersonNote, type Person } from "../db/people";
import { formatAmount, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../db/resources";
import { loadTree, sharedRelations } from "../db/views";
import { LogResourceSheet } from "./LogResourceSheet";
import { MeasureSheet } from "./MeasureSheet";
import { Button, Chip, Input, Row, Sheet, ui, useData } from "./ui";

/** People and resources involved in an action, and what that connects it to. */
export function Involved({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [sheet, setSheet] = useState<"add" | "resource" | "measure" | null>(null);
  const [name, setName] = useState("");
  const [open, setOpen] = useState<{ person: Person; note: string; actions: Array<{ id: string; title: string }> } | null>(null);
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
  const show = (person: Person) => void act(async () => {
    setOpen({ person, note: person.note ?? "", actions: await listPersonActions(db, person.id) });
  });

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
      {data.shared.length ? <Text style={ui.muted}>Related through shared people, items or resources</Text> : null}
      {data.shared.map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => router.push(`/node/${item.id}`)} />)}
      {error ? <Text style={ui.error}>{error}</Text> : null}

      <Sheet visible={sheet === "add"} title="Add a person" onClose={() => setSheet(null)}>
        <Input autoFocus value={name} onChangeText={setName} placeholder="Name" />
        {matches.map((person) => <Row key={person.id} title={person.name}
          meta={person.where ? `Same person as in ${person.where}` : "Added before"} onPress={() => void add({ personId: person.id })} />)}
        {term ? <Button label={`Add “${name.trim()}” as a new person`} onPress={() => void add({ name })} /> : null}
      </Sheet>
      <Sheet visible={open !== null} title={open?.person.name ?? ""} onClose={() => setOpen(null)}>
        {open ? <>
          <Input multiline value={open.note} onChangeText={(note) => setOpen({ ...open, note })} placeholder="Notes about this person" />
          {open.note !== (open.person.note ?? "") ? <Button label="Save note" onPress={() => void act(() => setPersonNote(db, open.person.id, open.note)).then((ok) => { if (ok) setOpen(null); })} /> : null}
          <Text style={ui.label}>INVOLVED IN</Text>
          {open.actions.map((action) => <Row key={action.id} title={action.title}
            onPress={action.id === nodeId ? undefined : () => { setOpen(null); router.push(`/node/${action.id}`); }} />)}
          {!archived ? <Button subtle label="Remove from this action" onPress={() => void act(() => removePersonFromAction(db, nodeId, open.person.id)).then((ok) => { if (ok) setOpen(null); })} /> : null}
        </> : null}
      </Sheet>
      <MeasureSheet visible={sheet === "measure"} contextId={nodeId} onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <LogResourceSheet visible={sheet === "resource"} contextId={nodeId} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </View>
  );
}
