import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { earlierEntries, listTransactions, recordOpening, recordTransaction, type Earlier, type TransactionInput } from "../db/ledger";
import { addResourceType, formatAmount, listResourceTypes, type ResourceType } from "../db/resources";
import { Button, DateTimeField, Input, Select, Sheet, ui, when } from "./ui";

type Kind = TransactionInput["kind"];
const KINDS: Array<[Kind, string]> = [["consumption", "Used"], ["addition", "Added"], ["adjustment", "Correction"], ["opening", "Opening balance"]];

/** Records a resource ledger entry. `general` entries belong to no action. */
export function LogResourceSheet({ visible, contextId, general, ledger, typeId: fixed, initialKind = "consumption", onClose, onSaved }: {
  visible: boolean; contextId?: string | null; general?: boolean; ledger?: boolean; typeId?: string; initialKind?: Kind; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [types, setTypes] = useState<ResourceType[]>([]);
  const [typeId, setTypeId] = useState(fixed ?? "resource-money");
  const [kind, setKind] = useState<Kind>(initialKind);
  const [earlier, setEarlier] = useState<Earlier | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  /** Null means now. */
  const [date, setDate] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (visible) void listResourceTypes(db).then(setTypes).catch(() => setError("Could not load resources.")); }, [db, visible]);
  useEffect(() => { if (fixed) setTypeId(fixed); }, [fixed]);

  useEffect(() => { if (visible) { setKind(initialKind); setDate(null); } }, [visible, initialKind]);
  useEffect(() => {
    setEarlier(null);
    if (visible && kind === "opening" && !creating) void listTransactions(db, typeId).then((rows) => setEarlier(earlierEntries(rows))).catch(() => setError("Could not load resources."));
  }, [db, visible, kind, typeId, creating]);

  const value = Number(amount.replace(",", "."));
  const type = types.find((item) => item.id === typeId);
  const show = (number: number) => formatAmount(type, typeId, number);
  const reconcile = kind === "opening" && !creating && Boolean(earlier?.count);

  const save = async (basis: "start" | "now" = "now") => {
    try {
      if (kind !== "opening" && date && date.getTime() > Date.now() + 60_000) throw new Error("Choose today or an earlier day.");
      let id = typeId;
      if (creating) {
        id = await addResourceType(db, name, unit);
        setTypeId(id); setCreating(false); setName(""); setUnit("");
        setTypes(await listResourceTypes(db));
      }
      if (kind === "opening") await recordOpening(db, { typeId: id, amount: value, basis, note });
      else await recordTransaction(db, { typeId: id, kind, amount: value, contextId, general, note, occurredAt: date?.toISOString() });
      setAmount(""); setNote(""); setError(null); setKind("consumption");
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  };

  return (
    <Sheet visible={visible} title={kind === "opening" ? "Set opening balance" : "Add resource use"} onClose={onClose}>
      {ledger ? <Select label="Entry" value={kind} onChange={setKind} options={KINDS.map(([value, label]) => ({ value, label }))} /> : null}
      {fixed ? null : <Select label="Resource" value={creating ? "" : typeId} onChange={(next) => { if (next) { setTypeId(next); setCreating(false); } else setCreating(true); }}
        options={[...types.map((type) => ({ value: type.id as string, label: type.name })), { value: "", label: "+ New kind" }]} />}
      {creating ? <View style={{ gap: 8 }}>
        <Input value={name} onChangeText={setName} placeholder="Name, e.g. Fuel" />
        <Input value={unit} onChangeText={setUnit} placeholder="Unit, e.g. litres" />
      </View> : null}
      <Input value={amount} onChangeText={setAmount} keyboardType={kind === "consumption" || kind === "addition" ? "decimal-pad" : "numbers-and-punctuation"} placeholder={kind === "opening" ? "How much you have" : "Amount"} />
      <Input value={note} onChangeText={setNote} placeholder="What for? (optional)" />
      {kind === "opening" ? null : <DateTimeField dateOnly label="DATE" value={date ?? new Date()} onChange={setDate} />}
      {kind === "adjustment" ? <Text style={ui.muted}>Use a minus sign to lower the balance.</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {reconcile && earlier ? <View style={{ gap: 8 }}>
        <Text style={ui.text}>{earlier.count} entr{earlier.count === 1 ? "y is" : "ies are"} already recorded, the first {when(earlier.first!)}. What does this amount mean?</Text>
        {amount.trim() && Number.isFinite(value) ? <>
          <Button label={`What I had before them: balance becomes ${show(value + earlier.net)}`} onPress={() => void save("start")} />
          <Button label={`What I have now: balance becomes ${show(value)}`} onPress={() => void save("now")} />
          <Text style={ui.muted}>“Now” adds a correction that cancels the earlier entries’ total. None of them is changed.</Text>
        </> : <Text style={ui.muted}>Enter the amount to see both results.</Text>}
        <Button subtle label="Cancel" onPress={onClose} />
      </View> : <Button label="Save" disabled={!amount.trim()} onPress={() => void save()} />}
    </Sheet>
  );
}
