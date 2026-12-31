import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { confirmOccurrence, editRule, endRule, expectations, listRules, addRule, setRulePaused, skipOccurrence, addDays, parseAmount, ruleDates, type Expected, type Frequency, type MoneyRule } from "../db/money";
import { formatAmount, type ResourceType } from "../db/resources";
import { dayFromKey, dayKey } from "../timeline/month";
import { Button, Chip, DateTimeField, Input, notifyChanged, Section, Sheet, ui, useData } from "./ui";

const FREQUENCIES: Array<[Frequency, string, string]> = [["daily", "Daily", "days"], ["weekly", "Weekly", "weeks"], ["monthly", "Monthly", "months"], ["yearly", "Yearly", "years"]];
export const shortDay = (key: string) => dayFromKey(key).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const every = (rule: MoneyRule) => rule.interval === 1 ? rule.frequency : `every ${rule.interval} ${FREQUENCIES.find(([value]) => value === rule.frequency)![2]}`;

function RuleSheet({ typeId, rule, next, onClose, onSaved }: { typeId: string; rule: MoneyRule | null; next?: string; onClose: () => void; onSaved: () => void }) {
  const db = useSQLiteContext();
  const [direction, setDirection] = useState<"in" | "out">(rule?.direction ?? "out");
  const [label, setLabel] = useState(rule?.label ?? "");
  const [amount, setAmount] = useState(rule ? String(rule.amount) : "");
  const [frequency, setFrequency] = useState<Frequency>(rule?.frequency ?? "monthly");
  const [interval, setEvery] = useState(String(rule?.interval ?? 1));
  const [start, setStart] = useState(() => dayFromKey(next ?? dayKey(Date.now())));
  const [end, setEnd] = useState<Date | null>(rule?.end_date ? dayFromKey(rule.end_date) : null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const input = { typeId, direction, label, amount: parseAmount(amount), frequency, interval: Number(interval), startDate: dayKey(start), endDate: end ? dayKey(end) : null };
    try {
      if (rule) await editRule(db, rule.id, input); else await addRule(db, input);
      onSaved();
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save."); }
  };
  return (
    <Sheet visible title={rule ? "Change repeating entry" : "New repeating entry"} onClose={onClose}>
      <Button label="Save" onPress={() => void save()} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <View style={ui.row}>
        <Chip label="Money out" selected={direction === "out"} onPress={() => setDirection("out")} />
        <Chip label="Money in" selected={direction === "in"} onPress={() => setDirection("in")} />
      </View>
      <Input value={label} onChangeText={setLabel} placeholder={direction === "out" ? "What for, e.g. Rent" : "From what, e.g. Salary"} />
      <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Amount" />
      <View style={ui.row}>{FREQUENCIES.map(([value, name]) => <Chip key={value} label={name} selected={frequency === value} onPress={() => setFrequency(value)} />)}</View>
      <Text style={ui.label}>EVERY HOW MANY {FREQUENCIES.find(([value]) => value === frequency)![2].toLocaleUpperCase()}</Text>
      <Input value={interval} onChangeText={setEvery} keyboardType="number-pad" />
      <DateTimeField dateOnly label={rule ? "NEXT DATE ON THE NEW TERMS" : "FIRST DATE"} value={start} onChange={setStart} />
      <View style={ui.row}>
        <Chip label="No end" selected={!end} onPress={() => setEnd(null)} />
        <Chip label="Ends on a date" selected={Boolean(end)} onPress={() => setEnd(end ?? dayFromKey(addDays(dayKey(start), 365)))} />
      </View>
      {end ? <DateTimeField dateOnly label="LAST DATE" value={end} onChange={setEnd} /> : null}
      {rule ? <Text style={ui.muted}>Entries already recorded do not change. Earlier dates still waiting keep the old amount.</Text> : null}
    </Sheet>
  );
}

/** The next date on the rule's own day of the month, so a change to the amount does not move a 31st to a 28th. */
function nextAnchor(rule: MoneyRule, fallback?: string): string | undefined {
  if (rule.frequency !== "monthly" && rule.frequency !== "yearly") return fallback;
  const from = addDays(dayKey(Date.now()), 1);
  return ruleDates(rule, from, addDays(from, 366 * Math.min(rule.interval, 4) * 4))
    .find((date) => date.slice(8) === rule.start_date.slice(8)) ?? fallback;
}

/** Confirms one expected date, with the amount that really moved. */
function ConfirmSheet({ item, onClose, onSaved }: { item: Expected; onClose: () => void; onSaved: () => void }) {
  const db = useSQLiteContext();
  const [amount, setAmount] = useState(String(item.rule.amount));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try { await confirmOccurrence(db, item.rule.id, item.date, parseAmount(amount)); onSaved(); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save."); }
  };
  return (
    <Sheet visible title={`${item.rule.label}, ${shortDay(item.date)}`} onClose={onClose}>
      <Text style={ui.label}>{item.rule.direction === "in" ? "AMOUNT RECEIVED" : "AMOUNT PAID"}</Text>
      <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Button label="Record it" onPress={() => void save()} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </Sheet>
  );
}

/** Salary, rent and the like: what is expected, never counted until confirmed. */
export function MoneyRules({ type, onChanged }: { type: ResourceType; onChanged: () => void }) {
  const db = useSQLiteContext();
  const [form, setForm] = useState<{ rule: MoneyRule | null; next?: string } | null>(null);
  const [confirming, setConfirming] = useState<Expected | null>(null);
  const { data, error, act, reload } = useData(async () => ({ rules: await listRules(db, type.id), ...await expectations(db, type.id) }), [db, type.id]);
  const changed = () => { void reload(); onChanged(); notifyChanged(); };
  const run = (work: () => Promise<unknown>) => void act(async () => { await work(); onChanged(); notifyChanged(); });
  const money = (value: number) => formatAmount(type, type.id, value);
  const signed = (item: Expected) => `${item.rule.direction === "in" ? "+" : "−"}${money(item.rule.amount)}`;
  const link = (label: string, onPress: () => void) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={onPress}><Text style={ui.link}>{label}</Text></Pressable>;
  const dashed = [ui.card, { borderStyle: "dashed" as const, gap: 6 }];

  return (
    <View style={{ gap: 9 }}>
      <Section title="Repeating money" link="+ Add" onLink={() => setForm({ rule: null })} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {data?.due.slice(0, 12).map((item) => <View key={item.id} style={dashed}>
        <Text style={ui.label}>DUE · NOT YET RECORDED</Text>
        <Text style={ui.itemTitle}>{item.rule.label} {signed(item)}</Text>
        <Text style={ui.muted}>{shortDay(item.date)}. Did it happen?</Text>
        <View style={[ui.row, { gap: 18 }]}>
          {link("Confirm", () => setConfirming(item))}
          {link("Skip", () => run(() => skipOccurrence(db, item.rule.id, item.date)))}
        </View>
      </View>)}
      {data && data.due.length > 12 ? <Text style={ui.muted}>{data.due.length - 12} more waiting; they appear as these are answered.</Text> : null}
      {data?.upcoming.map((item) => <View key={item.id} style={dashed}>
        <Text style={ui.label}>EXPECTED</Text>
        <Text style={ui.text}>{item.rule.label} {signed(item)} on {shortDay(item.date)}</Text>
        {link("Already happened", () => setConfirming(item))}
      </View>)}
      {data?.rules.filter((rule) => rule.status !== "ended").map((rule) => <View key={rule.id} style={[ui.card, { gap: 6 }]}>
        <Text style={ui.itemTitle}>{rule.label} {rule.direction === "in" ? "+" : "−"}{money(rule.amount)}</Text>
        <Text style={ui.muted}>{every(rule)} from {shortDay(rule.start_date)}{rule.end_date ? ` to ${shortDay(rule.end_date)}` : ""}{rule.status === "paused" ? " · Paused" : ""}</Text>
        <View style={[ui.row, { gap: 18 }]}>
          {link("Change", () => setForm({ rule, next: nextAnchor(rule, data.upcoming.find((item) => item.rule.id === rule.id)?.date) }))}
          {link(rule.status === "paused" ? "Resume" : "Pause", () => run(() => setRulePaused(db, rule.id, rule.status !== "paused")))}
          {link("End", () => Alert.alert("End this repeating entry?", "What is already recorded stays. Dates already due still wait for an answer.", [
            { text: "Keep", style: "cancel" },
            { text: "End", style: "destructive", onPress: () => run(() => endRule(db, rule.id)) },
          ]))}
        </View>
      </View>)}
      {data && !data.rules.some((rule) => rule.status !== "ended") ? <Text style={ui.muted}>Salary, allowance, rent, subscriptions and bills.</Text> : null}
      {form ? <RuleSheet typeId={type.id} rule={form.rule} next={form.next} onClose={() => setForm(null)} onSaved={changed} /> : null}
      {confirming ? <ConfirmSheet item={confirming} onClose={() => setConfirming(null)} onSaved={changed} /> : null}
    </View>
  );
}
