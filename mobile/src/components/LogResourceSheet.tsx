import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { recordTransaction, type TransactionInput } from "../db/ledger";
import { addResourceType, listResourceTypes, type ResourceType } from "../db/resources";
import { Button, Chip, Input, Sheet, ui } from "./ui";

type Kind = TransactionInput["kind"];
const KINDS: Array<[Kind, string]> = [["consumption", "Used"], ["addition", "Added"], ["adjustment", "Correction"], ["opening", "Opening balance"]];

/** Records a resource ledger entry. `general` entries belong to no action. */
export function LogResourceSheet({ visible, contextId, general, ledger, typeId: fixed, onClose, onSaved }: {
  visible: boolean; contextId?: string | null; general?: boolean; ledger?: boolean; typeId?: string; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [types, setTypes] = useState<ResourceType[]>([]);
  const [typeId, setTypeId] = useState(fixed ?? "resource-money");
  const [kind, setKind] = useState<Kind>("consumption");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (visible) void listResourceTypes(db).then(setTypes).catch(() => setError("Could not load resources.")); }, [db, visible]);
  useEffect(() => { if (fixed) setTypeId(fixed); }, [fixed]);

  const save = async () => {
    try {
      let id = typeId;
      if (creating) {
        id = await addResourceType(db, name, unit);
        setTypeId(id); setCreating(false); setName(""); setUnit("");
        setTypes(await listResourceTypes(db));
      }
      await recordTransaction(db, { typeId: id, kind, amount: Number(amount.replace(",", ".")), contextId, general, note });
      setAmount(""); setNote(""); setError(null); setKind("consumption");
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  };

  return (
    <Sheet visible={visible} title="Add resource use" onClose={onClose}>
      {ledger ? <View style={ui.row}>{KINDS.map(([value, label]) => <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View> : null}
      {fixed ? null : <View style={ui.row}>
        {types.map((type) => <Chip key={type.id} label={type.name} selected={!creating && typeId === type.id} onPress={() => { setTypeId(type.id); setCreating(false); }} />)}
        <Chip label="+ New kind" selected={creating} onPress={() => setCreating(true)} />
      </View>}
      {creating ? <View style={{ gap: 8 }}>
        <Input value={name} onChangeText={setName} placeholder="Name, e.g. Fuel" />
        <Input value={unit} onChangeText={setUnit} placeholder="Unit, e.g. litres" />
      </View> : null}
      <Input value={amount} onChangeText={setAmount} keyboardType={kind === "consumption" || kind === "addition" ? "decimal-pad" : "numbers-and-punctuation"} placeholder="Amount" />
      <Input value={note} onChangeText={setNote} placeholder="What for? (optional)" />
      {kind === "adjustment" ? <Text style={ui.muted}>Use a minus sign to lower the balance.</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Button label="Save" disabled={!amount.trim()} onPress={() => void save()} />
    </Sheet>
  );
}
