import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { createItem, linkItem, listActionItems, listItems } from "../db/items";
import { Button, Chip, Input, Row, Sheet, ui, useData } from "./ui";

/** Items used by an action. Existing ones are offered before creating a new one. */
export function ItemsCard({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(8);
  const { data, error, act } = useData(async () => ({ mine: await listActionItems(db, nodeId), found: await listItems(db, name) }), [db, nodeId, name]);
  if (!data) return error ? <Text style={ui.error}>{error}</Text> : null;

  const added = new Set(data.mine.map((item) => item.id));
  const matches = data.found.filter((item) => !added.has(item.id));
  const done = (ok: boolean) => { if (ok) { setName(""); setCategory(""); setOpen(false); } };
  const exists = data.found.some((item) => item.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Items</Text>
      <View style={ui.row}>
        {data.mine.map((item) => <Chip key={item.id} label={item.name} onPress={() => router.push({ pathname: "/item/[id]", params: { id: item.id, from: nodeId } })} />)}
        {!archived ? <Chip label="+ Item" onPress={() => setOpen(true)} /> : null}
      </View>
      <Sheet visible={open} title="Add an item" onClose={() => setOpen(false)}>
        <Input autoFocus value={name} onChangeText={setName} placeholder="Book, instrument, app…" />
        {matches.slice(0, limit).map((item) => <Row key={item.id} title={item.name} meta={[item.category, `used by ${item.actions} action${item.actions === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
          onPress={() => void act(() => linkItem(db, item.id, nodeId)).then(done)} />)}
        {matches.length > limit ? <Chip label={`Show more (${matches.length - limit})`} onPress={() => setLimit(limit + 20)} /> : null}
        {name.trim() && !exists ? <>
          <Input value={category} onChangeText={setCategory} placeholder="Kind (optional), e.g. Book" />
          <Button label={`Create “${name.trim()}”`} onPress={() => void act(() => createItem(db, nodeId, { name, category })).then(done)} />
        </> : null}
        {error ? <Text style={ui.error}>{error}</Text> : null}
      </Sheet>
    </View>
  );
}
