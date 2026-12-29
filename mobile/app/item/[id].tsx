import { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { Button, Input, Row, Screen, Section, ui, useData, when } from "../../src/components/ui";
import { itemDetail, logItemUse, unlinkItem, updateItem } from "../../src/db/items";
import { loadTree, pathLabel } from "../../src/db/views";

export default function ItemScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const [draft, setDraft] = useState<{ category: string; description: string } | null>(null);
  const { data, error, act } = useData(async () => ({ tree: await loadTree(db), detail: await itemDetail(db, id) }), [db, id]);
  if (!data?.detail) return <Screen back={() => router.back()}><Text style={ui.muted}>{data ? "Item not found." : error ?? "Loading…"}</Text></Screen>;

  const { tree, detail: { item, actionIds, uses } } = data;
  const place = (nodeId: string) => {
    const node = tree.get(nodeId);
    return !node || node.status === "deleted" ? "Removed action" : [pathLabel(tree, nodeId), node.title].filter(Boolean).join(" › ");
  };
  const open = (nodeId: string) => tree.get(nodeId)?.status === "deleted" || !tree.has(nodeId) ? undefined : () => router.push(`/node/${nodeId}`);
  const here = from && actionIds.includes(from) ? from : null;
  const fields = draft ?? { category: item.category ?? "", description: item.description ?? "" };
  const use = () => void act(() => logItemUse(db, {
    itemId: id, nodeId: here!, note, durationSeconds: minutes.trim() ? Number(minutes) * 60 : null,
  })).then((ok) => { if (ok) { setNote(""); setMinutes(""); } });

  return (
    <Screen back={() => router.back()} title={item.name} subtitle={[item.category ?? "Item", item.last_used ? `last used ${when(item.last_used)}` : "no use recorded"].join(" · ")}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {here ? <View style={ui.card}>
        <Text style={ui.title}>Record use in {tree.get(here)?.title}</Text>
        <Input value={note} onChangeText={setNote} placeholder="What happened (optional)" />
        <Input value={minutes} onChangeText={setMinutes} keyboardType="decimal-pad" placeholder="Minutes (optional)" />
        <Button label="Record use" onPress={use} />
      </View> : null}
      <Section title="Used in" />
      {actionIds.map((nodeId) => <Row key={nodeId} title={tree.get(nodeId)?.title ?? "Removed action"} meta={place(nodeId)} onPress={open(nodeId)} />)}
      {!actionIds.length ? <Text style={ui.muted}>No action uses it at the moment.</Text> : null}
      <Text style={ui.muted}>First added {when(item.created_at)} from {place(item.origin_node_id)}</Text>
      <Section title="Usage history" />
      {uses.map((entry) => <Row key={entry.id} title={entry.note ?? entry.title} onPress={open(entry.node_id)}
        meta={[when(entry.occurred_at), entry.title, entry.duration_seconds ? `${Math.round(entry.duration_seconds / 60)}m` : null].filter(Boolean).join(" · ")} />)}
      {!uses.length ? <Text style={ui.muted}>Open the item from an action to record a use.</Text> : null}
      <Section title="About" />
      <Input value={fields.category} onChangeText={(category) => setDraft({ ...fields, category })} placeholder="Kind" />
      <Input multiline value={fields.description} onChangeText={(description) => setDraft({ ...fields, description })} placeholder="Description" />
      {draft ? <Button label="Save" onPress={() => void act(() => updateItem(db, id, draft)).then((ok) => { if (ok) setDraft(null); })} /> : null}
      {here ? <Button subtle label="Stop using it in this action" onPress={() => void act(() => unlinkItem(db, id, here))} /> : null}
    </Screen>
  );
}
