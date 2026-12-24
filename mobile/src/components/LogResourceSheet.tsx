import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { addResourceType, listResourceTypes, logResource, type ResourceType } from "../db/resources";
import { Button, Chip, Input, Sheet, ui } from "./ui";

export function LogResourceSheet({ visible, contextId, onClose, onSaved }: {
  visible: boolean; contextId?: string | null; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [types, setTypes] = useState<ResourceType[]>([]);
  const [typeId, setTypeId] = useState("resource-money");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (visible) void listResourceTypes(db).then(setTypes).catch(() => setError("Could not load resources.")); }, [db, visible]);

  const save = async () => {
    try {
      let id = typeId;
      if (creating) {
        id = await addResourceType(db, name, unit);
        setTypeId(id); setCreating(false); setName(""); setUnit("");
        setTypes(await listResourceTypes(db));
      }
      await logResource(db, { contextId, typeId: id, amount: Number(amount.replace(",", ".")), note });
      setAmount(""); setNote(""); setError(null);
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  };

  return (
    <Sheet visible={visible} title="Add resource use" onClose={onClose}>
      <View style={ui.row}>
        {types.map((type) => <Chip key={type.id} label={type.name} selected={!creating && typeId === type.id} onPress={() => { setTypeId(type.id); setCreating(false); }} />)}
        <Chip label="+ New kind" selected={creating} onPress={() => setCreating(true)} />
      </View>
      {creating ? <View style={{ gap: 8 }}>
        <Input value={name} onChangeText={setName} placeholder="Name, e.g. Fuel" />
        <Input value={unit} onChangeText={setUnit} placeholder="Unit, e.g. litres" />
      </View> : null}
      <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Amount" />
      <Input value={note} onChangeText={setNote} placeholder="What for? (optional)" />
      <Text style={ui.muted}>Time is counted automatically from your sessions.</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save" disabled={!amount.trim()} onPress={() => void save()} />
    </Sheet>
  );
}
