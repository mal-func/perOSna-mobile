import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { BudgetPlan } from "../../src/components/BudgetPlan";
import { MoneyRules } from "../../src/components/MoneyRules";
import { TimeCapacity } from "../../src/components/TimeCapacity";
import { LogResourceSheet } from "../../src/components/LogResourceSheet";
import { Bars, Button, Chip, Collapsible, PeriodSelect, periodStart, PERIODS, Row, Screen, Section, ui, useData, when, type Period } from "../../src/components/ui";
import { listTransactions, reverseTransaction, summarise, type TransactionKind } from "../../src/db/ledger";
import { formatAmount, IDLE, listResourceTypes, resourceReport, TIME } from "../../src/db/resources";
import { adherence } from "../../src/db/insights";
import { loadTree, pathOf, subtree } from "../../src/db/views";
import { typeName } from "../../src/labels";

const KIND: Record<TransactionKind, string> = { opening: "Opening balance", addition: "Added", consumption: "Used", adjustment: "Correction", reversal: "Reversal" };

/** One resource (or time): balance, where it went, and its history. */
export default function ResourceScreen() {
  const params = useLocalSearchParams<{ id: string; period?: string; scope?: string }>();
  const id = params.id;
  const db = useSQLiteContext();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>(PERIODS.some(([key]) => key === params.period) ? params.period as Period : "month");
  const [scope, setScope] = useState<string | null>(params.scope ?? null);
  const [adding, setAdding] = useState(false);
  const isTime = id === TIME;
  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    const current = scope && tree.has(scope) ? scope : null;
    const since = periodStart(period);
    let plan: { planned: number; tracked: number; due: number; kept: number } | null = null;
    if (isTime) {
      const roots = current ? [current] : [...tree.values()].filter((node) => !node.parentId && node.status === "active").map((node) => node.id);
      plan = { planned: 0, tracked: 0, due: 0, kept: 0 };
      for (const root of roots) {
        const found = await adherence(db, tree, root);
        plan.planned += found.plannedSeconds; plan.tracked += found.trackedSeconds; plan.due += found.due; plan.kept += found.kept;
      }
    }
    return {
      tree, current, since, plan, type: (await listResourceTypes(db)).find((item) => item.id === id),
      report: await resourceReport(db, tree, current, since), transactions: isTime ? [] : await listTransactions(db, id),
    };
  }, [db, id, scope, period]);
  if (!data) return <Screen back={() => router.back()}><Text style={ui.muted}>{error ?? "Loading…"}</Text></Screen>;

  const { tree, current, since, plan, type, report, transactions } = data;
  const amount = (value: number) => formatAmount(type, id, value);
  const node = current ? tree.get(current)! : null;
  const inScope = current ? subtree(tree, current) : null;
  const sum = summarise(transactions, since);
  const history = transactions.filter((row) => (!since || row.occurred_at >= since) && (!inScope || (row.node_id && inScope.has(row.node_id))) && row.kind !== "reversal" && !row.reversed);
  const rows = report.rows.map((row) => ({
    id: row.id, title: row.title, value: row.usage[id] ?? 0,
    onPress: row.type === "uncategorised" || row.type === "action" ? undefined : () => setScope(row.id),
  })).filter((row) => row.value > 0);
  const place = (nodeId: string | null) => {
    if (!nodeId) return "General";
    const found = tree.get(nodeId);
    const removed = [...pathOf(tree, nodeId), ...(found ? [found] : [])].find((item) => item.status === "deleted");
    return removed ? `Uncategorised · removed ${typeName(removed.type)}: ${removed.title}` : found?.title ?? "Uncategorised";
  };

  return (
    <Screen back={() => router.back()} title={isTime ? "Time" : type?.name ?? "Resource"}
      subtitle={node ? [...pathOf(tree, node.id), node].map((item) => item.title).join(" › ") : "Everything"}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {/* Looking ahead comes first; the history below has its own period. */}
      {!current && isTime ? <TimeCapacity /> : null}
      {!current && !isTime && type ? <>
        <BudgetPlan type={type} refreshKey={data} onChanged={() => void reload()} />
        <MoneyRules type={type} onChanged={() => void reload()} />
        <Section title="Balance and history" />
      </> : null}
      <PeriodSelect value={period} onChange={setPeriod} />
      {node ? <Chip label="‹ Up a level" onPress={() => setScope(node.parentId)} /> : null}

      {isTime ? <View style={ui.card}>
        <Text style={ui.heading}>{amount(report.time.unique)}</Text>
        <Text style={ui.muted}>Clock time with something running</Text>
        <Row title="Focus" right={<Text style={ui.text}>{amount(report.time.focus)}</Text>} />
        <Row title="Background" right={<Text style={ui.text}>{amount(report.time.background)}</Text>} />
        <Row title="All sessions added together" right={<Text style={ui.text}>{amount(report.time.gross)}</Text>} />
        {report.total[IDLE] !== undefined ? <Row title="Idle / unrecorded" right={<Text style={ui.text}>{amount(report.total[IDLE]!)}</Text>} /> : null}
      </View> : <View style={ui.card}>
        {current ? null : <><Text style={ui.label}>BALANCE</Text><Text style={ui.heading}>{amount(sum.balance)}</Text></>}
        <Text style={ui.muted}>{current ? `Used here: ${amount(report.total[id] ?? 0)}`
          : `Opening ${amount(sum.opening)} · added ${amount(sum.added)} · used ${amount(sum.consumed)}${sum.adjusted ? ` · corrections ${amount(sum.adjusted)}` : ""}`}</Text>
      </View>}
      {!isTime ? <Button label="Add an entry" onPress={() => setAdding(true)} /> : <Button subtle label="Open Timeline" onPress={() => router.push("/(tabs)/timeline")} />}

      {plan && plan.due ? <View style={ui.card}>
        <Text style={ui.title}>Planned versus actual, all time</Text>
        <Text style={ui.text}>Worked on {plan.kept} of {plan.due} scheduled times{plan.planned ? ` · ${amount(plan.tracked)} tracked on those days, ${amount(plan.planned)} planned` : ""}</Text>
      </View> : null}

      {node?.type !== "action" && rows.length ? <>
        <Section title={`By ${!node ? "domain" : node.type === "life_area" ? "activity" : "action"}`} />
        <Bars rows={rows} format={amount} />
      </> : null}

      {isTime ? (report.idle.length ? <>
        <Collapsible title="Idle stretches">
        {report.idle.slice(0, 20).map((gap) => {
          const seconds = (Date.parse(gap.end) - Date.parse(gap.start)) / 1000;
          return seconds < 60 ? null : <Row key={gap.start} title={`${when(gap.start)} to ${when(gap.end)}`} meta={amount(seconds)} />;
        })}
        </Collapsible>
      </> : null) : <>
        <Section title="History" />
        {history.slice(0, 100).map((entry) => <Row key={entry.id} title={`${KIND[entry.kind]} ${amount(Math.abs(entry.delta) * (entry.kind === "adjustment" || entry.kind === "opening" ? Math.sign(entry.delta) : 1))}`}
          meta={[when(entry.occurred_at), place(entry.node_id), entry.note].filter(Boolean).join(" · ")}
          onPress={entry.node_id && tree.get(entry.node_id)?.status !== "deleted" ? () => router.push(`/node/${entry.node_id}`) : undefined}
          right={<Chip label="Reverse" onPress={() => Alert.alert("Reverse this entry?", "It stays in the record, cancelled out.", [
            { text: "Keep", style: "cancel" },
            { text: "Reverse", style: "destructive", onPress: () => void act(() => reverseTransaction(db, entry.id)) },
          ])} />} />)}
        {!history.length ? <Text style={ui.muted}>No entries in this period.</Text> : null}
      </>}
      <LogResourceSheet visible={adding} typeId={isTime ? undefined : id} contextId={current} general={!current} ledger onClose={() => setAdding(false)} onSaved={() => void reload()} />
    </Screen>
  );
}
