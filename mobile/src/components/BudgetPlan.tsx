import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { listTransactions, summarise } from "../db/ledger";
import { allocate, listAllocations, listBudgets, removeAllocation, removeBudget, setBudget, parseAmount, spendAllocation, spendDay, spentIn, summariseBudget, type AllocationLine } from "../db/money";
import { formatAmount, type ResourceType } from "../db/resources";
import { loadTree, pathLabel, plannedItems } from "../db/views";
import { periodBounds } from "../timeline/availability";
import { dayFromKey, dayKey } from "../timeline/month";
import { Figure, Gauge } from "./Gauge";
import { shortDay } from "./MoneyRules";
import { NodePicker } from "./NodePicker";
import { Button, Chip, DateTimeField, Input, notifyChanged, Section, Sheet, ui, useData } from "./ui";

/** Asks for one amount, with the reason for it above. */
function AmountSheet({ title, note, initial, action, onSave, onClose }: {
  title: string; note: string; initial: string; action: string; onSave: (amount: number) => Promise<unknown>; onClose: () => void;
}) {
  const [amount, setAmount] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try { await onSave(parseAmount(amount)); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save."); }
  };
  return (
    <Sheet visible title={title} onClose={onClose}>
      <Text style={ui.muted}>{note}</Text>
      <Input autoFocus value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Amount" />
      <Button label={action} disabled={!amount.trim()} onPress={() => void save()} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </Sheet>
  );
}

type Asking = { kind: "budget" } | { kind: "allocate"; nodeId: string; title: string; amount?: number } | { kind: "spend"; line: AllocationLine; title: string };

/** A budget for exact dates, what was really spent in them and what is earmarked. */
export function BudgetPlan({ type, refreshKey, onChanged }: { type: ResourceType; refreshKey: unknown; onChanged: () => void }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [kind, setKind] = useState<"week" | "month" | "custom">("month");
  const [first, setFirst] = useState(() => new Date());
  const [last, setLast] = useState(() => new Date());
  const [view, setView] = useState<"consumed" | "remaining">("consumed");
  const [asking, setAsking] = useState<Asking | null>(null);
  const [picking, setPicking] = useState(false);
  const bounds = periodBounds(kind, new Date(), { first, last });
  const start = dayKey(bounds.from);
  const end = dayKey(bounds.to.getTime() - 1);
  const { data, error, act, reload } = useData(async () => {
    const rows = await listTransactions(db, type.id);
    const budgets = await listBudgets(db, type.id);
    const budget = budgets.find((item) => item.start_date === start && item.end_date === end) ?? null;
    const tree = await loadTree(db);
    return { rows, budgets, budget, tree, planned: await plannedItems(db, tree, null), allocations: budget ? await listAllocations(db, budget.id) : [] };
  }, [db, type.id, start, end, refreshKey]);
  const money = (value: number) => formatAmount(type, type.id, value);
  const changed = async () => { await reload(); onChanged(); notifyChanged(); };
  const run = (work: () => Promise<unknown>) => void act(async () => { await work(); onChanged(); notifyChanged(); });
  const link = (label: string, onPress: () => void, spoken = label) => <Pressable accessibilityRole="button" accessibilityLabel={spoken} hitSlop={10} onPress={onPress}><Text style={ui.link}>{label}</Text></Pressable>;
  const choose = (from: string, to: string) => { setKind("custom"); setFirst(dayFromKey(from)); setLast(dayFromKey(to)); };

  const budget = data?.budget ?? null;
  const summary = data && budget ? summariseBudget(budget, data.rows, data.allocations) : null;
  const spent = data ? spentIn(data.rows, start, end).reduce((sum, row) => sum - row.delta, 0) : 0;
  const received = data ? data.rows.filter((row) => row.kind === "addition" && !row.reversed && dayKey(Date.parse(row.occurred_at)) >= start && dayKey(Date.parse(row.occurred_at)) <= end)
    .reduce((sum, row) => sum + row.delta, 0) : 0;
  const balance = data ? summarise(data.rows).balance : 0;

  /** Why an earmark may need a second look. Nothing moves or disappears by itself. */
  const review = (nodeId: string): string | null => {
    const node = data!.tree.get(nodeId);
    if (!node || node.status === "deleted") return "This action was removed. Remove the earmark or keep it for the record.";
    if (node.status === "archived") return "This action is archived.";
    const times = data!.planned.filter((item) => item.nodeId === nodeId);
    const inside = times.some((item) => Date.parse(item.at) < bounds.to.getTime() && Date.parse(item.end ?? item.at) >= bounds.from.getTime());
    return times.length && !inside ? "Now scheduled outside this period. The earmark stays here until you change it." : null;
  };

  return (
    <View style={{ gap: 9 }}>
      <Section title="Budget" />
      <View style={ui.row}>
        <Chip label="This week" selected={kind === "week"} onPress={() => setKind("week")} />
        <Chip label="This month" selected={kind === "month"} onPress={() => setKind("month")} />
        <Chip label="Custom" selected={kind === "custom"} onPress={() => setKind("custom")} />
      </View>
      {kind === "custom" ? <View style={ui.row}>
        <DateTimeField dateOnly label="FIRST DAY" value={first} onChange={setFirst} />
        <DateTimeField dateOnly label="LAST DAY" value={last} onChange={setLast} />
      </View> : null}
      <Text style={ui.muted}>{shortDay(start)} to {shortDay(end)}, both days included</Text>
      {data?.budgets.filter((item) => item.id !== budget?.id).slice(0, 4).map((item) => <View key={item.id}>
        {link(`Budget ${money(item.amount)}: ${shortDay(item.start_date)} to ${shortDay(item.end_date)}`, () => choose(item.start_date, item.end_date))}
      </View>)}
      {error ? <Text style={ui.error}>{error}</Text> : null}

      {summary && budget ? <View style={[ui.card, { gap: 10 }]}>
        <View style={ui.row}>
          <Chip label="Consumed" selected={view === "consumed"} onPress={() => setView("consumed")} />
          <Chip label="Remaining" selected={view === "remaining"} onPress={() => setView("remaining")} />
        </View>
        {view === "consumed" ? <Gauge over={summary.overspend > 0} share={summary.budget ? summary.consumed / summary.budget : summary.consumed ? 1 : 0}
          centre={money(summary.consumed)} label={summary.budget ? `spent, ${Math.round(summary.consumed / summary.budget * 100)}% of ${money(summary.budget)}` : "spent against a zero budget"} />
          : <Gauge over={summary.remaining < 0} share={summary.budget ? Math.max(0, summary.remaining) / summary.budget : 0}
            centre={money(summary.remaining)} label={`left of ${money(summary.budget)}`} />}
        {summary.overspend ? <Text style={ui.error}>Over budget by {money(summary.overspend)}</Text> : null}
        <Figure label="Budget" value={money(summary.budget)} />
        <Figure label="Actually spent" value={money(summary.consumed)} />
        <Figure label="Remaining (budget less spent)" value={money(summary.remaining)} warn={summary.remaining < 0} />
        <Figure label="Earmarked for actions" value={money(summary.allocated)} />
        <Figure label="Earmarked, not yet spent" value={money(summary.committed)} />
        <Figure label="Remaining after earmarks" value={money(summary.remainingAfterAllocations)} warn={summary.remainingAfterAllocations < 0} />
        <Figure label="Received in these dates" value={money(summary.received)} />
        <Figure label="Balance today, all entries" value={money(balance)} warn={balance < 0} />
        <View style={[ui.row, { gap: 18 }]}>
          {link("Change budget", () => setAsking({ kind: "budget" }))}
          {link("Remove budget", () => Alert.alert("Remove this budget?", "Recorded spending is not touched. Its earmarks are no longer counted.", [
            { text: "Keep", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => run(() => removeBudget(db, budget.id)) },
          ]))}
        </View>
      </View> : <View style={[ui.card, { gap: 8 }]}>
        <Text style={ui.muted}>No budget for these dates.</Text>
        <Figure label="Spent in these dates" value={money(spent)} />
        <Figure label="Received in these dates" value={money(received)} />
        <Figure label="Balance today, all entries" value={money(balance)} warn={balance < 0} />
        <Button subtle label="Set a budget" onPress={() => setAsking({ kind: "budget" })} />
      </View>}

      {summary && budget ? <>
        {summary.lines.map((line) => {
          const title = data!.tree.get(line.node_id)?.title ?? "Removed action";
          const warning = review(line.node_id);
          return <View key={line.id} style={[ui.card, { gap: 6, borderStyle: "dashed" }]}>
            {link(title, () => router.push(`/node/${line.node_id}`))}
            <Figure label="Earmarked" value={money(line.amount)} />
            <Figure label="Spent on it in these dates" value={money(line.spent)} warn={line.spent > line.amount} />
            {warning ? <Text style={ui.error}>{warning}</Text> : null}
            <View style={[ui.row, { gap: 18 }]}>
              {!line.recorded && start <= dayKey(Date.now()) && data!.tree.get(line.node_id)?.status === "active" ? link("Record spending", () => setAsking({ kind: "spend", line, title }), `Record spending for ${title}`) : null}
              {data!.tree.get(line.node_id)?.status === "active" ? link("Change", () => setAsking({ kind: "allocate", nodeId: line.node_id, title, amount: line.amount }), `Change the earmark for ${title}`) : null}
              {link("Remove", () => run(() => removeAllocation(db, line.id)), `Remove the earmark for ${title}`)}
            </View>
          </View>;
        })}
        <Button subtle label="Earmark for an action" onPress={() => setPicking(true)} />
      </> : null}

      {data ? <NodePicker visible={picking} title="Earmark for which action?" onClose={() => setPicking(false)}
        options={[...data.tree.values()].filter((node) => node.status === "active" && (node.type === "action" || node.type === "task"))
          .map((node) => ({ id: node.id, title: node.title, meta: pathLabel(data.tree, node.id) }))}
        onPick={(id) => { setPicking(false); setAsking({ kind: "allocate", nodeId: id, title: data.tree.get(id)!.title }); }} /> : null}
      {asking?.kind === "budget" ? <AmountSheet title={budget ? "Change budget" : "Set a budget"} note={`For ${shortDay(start)} to ${shortDay(end)}.`}
        initial={budget ? String(budget.amount) : ""} action="Save budget" onClose={() => setAsking(null)}
        onSave={async (amount) => { await setBudget(db, { typeId: type.id, startDate: start, endDate: end, amount }); await changed(); }} /> : null}
      {asking?.kind === "allocate" && budget ? <AmountSheet title={`Earmark for ${asking.title}`} note="A plan only. No money moves until spending is recorded."
        initial={asking.amount ? String(asking.amount) : ""} action="Save earmark" onClose={() => setAsking(null)}
        onSave={async (amount) => { await allocate(db, budget.id, asking.nodeId, amount); await changed(); }} /> : null}
      {asking?.kind === "spend" ? <AmountSheet title={`Spent on ${asking.title}`}
        note={`${asking.line.spent ? `${money(asking.line.spent)} is already recorded for this action in these dates. Enter only what is not in that figure.` : "Recorded once, as real spending on this action."} It will be dated ${shortDay(spendDay({ start_date: start, end_date: end }))}.`}
        initial={asking.line.unspent ? String(asking.line.unspent) : ""} action="Record as spent" onClose={() => setAsking(null)}
        onSave={async (amount) => { await spendAllocation(db, asking.line.id, amount); await changed(); }} /> : null}
    </View>
  );
}
