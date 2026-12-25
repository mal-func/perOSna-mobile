import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { LogResourceSheet } from "../../src/components/LogResourceSheet";
import { MeasureSheet } from "../../src/components/MeasureSheet";
import { Bars, Button, color, PeriodChips, periodStart, Screen, Section, ui, useData, type Period } from "../../src/components/ui";
import { listItems } from "../../src/db/items";
import { listTransactions, summarise } from "../../src/db/ledger";
import { aggregate, AGGREGATION_LABEL, formatMetric, listMetrics, listObservations } from "../../src/db/metrics";
import { formatAmount, IDLE, listResourceTypes, resourceReport, TIME } from "../../src/db/resources";
import { loadTree } from "../../src/db/views";

/** Balances first, then time and the measurements the user keeps. */
export default function ResourcesScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("month");
  const [sheet, setSheet] = useState<"resource" | "measure" | null>(null);
  const { data, error, reload } = useData(async () => {
    const since = periodStart(period);
    const transactions = await listTransactions(db);
    const observations = (await listObservations(db)).filter((item) => !since || item.occurred_at >= since);
    return {
      since, transactions, observations,
      types: await listResourceTypes(db), report: await resourceReport(db, await loadTree(db), null, since),
      metrics: await listMetrics(db), items: (await listItems(db)).length,
    };
  }, [db, period]);
  if (!data) return <Screen title="Resources"><Text style={ui.muted}>{error ?? "Loading…"}</Text></Screen>;

  const { since, transactions, observations, types, report, metrics } = data;
  const time = (seconds: number) => formatAmount(undefined, TIME, seconds);
  const open = (id: string) => router.push({ pathname: "/resource/[id]", params: { id, period } });
  const areas = report.rows.filter((row) => (row.usage["resource-money"] ?? 0) > 0);

  return (
    <Screen title="Resources">
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <PeriodChips value={period} onChange={setPeriod} />
      {types.map((type) => {
        const amount = (value: number) => formatAmount(type, type.id, value);
        const sum = summarise(transactions.filter((row) => row.resource_type_id === type.id), since);
        const funded = sum.opening !== 0 || transactions.some((row) => row.resource_type_id === type.id && row.kind === "addition" && !row.reversed);
        return <Pressable key={type.id} accessibilityRole="button" onPress={() => open(type.id)} style={[ui.card, { gap: 4 }]}>
          <Text style={ui.label}>{type.name.toLocaleUpperCase()}{funded ? " BALANCE" : ""}</Text>
          <Text style={[ui.heading, !funded && { fontSize: 16, color: color.soft }]}>{funded ? amount(sum.balance) : "Set an opening balance ›"}</Text>
          <View style={ui.row}>
            <Text style={ui.muted}>Used</Text><Text style={ui.text}>{amount(sum.consumed)}</Text>
            {sum.added ? <><Text style={ui.muted}>· added</Text><Text style={ui.text}>{amount(sum.added)}</Text></> : null}
          </View>
        </Pressable>;
      })}
      <Button label="Add resource use" onPress={() => setSheet("resource")} />

      <Pressable accessibilityRole="button" onPress={() => open(TIME)} style={[ui.card, { gap: 4 }]}>
        <Text style={ui.label}>TIME</Text>
        <Text style={ui.heading}>{time(report.time.unique)}</Text>
        <Text style={ui.muted}>Focus {time(report.time.focus)} · background {time(report.time.background)}</Text>
        {report.total[IDLE] !== undefined ? <>
          <View style={{ flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: color.raised }}>
            <View style={{ flex: report.time.unique, backgroundColor: color.accent }} />
            <View style={{ flex: report.total[IDLE]!, backgroundColor: color.blue }} />
          </View>
          <View style={ui.row}><Text style={ui.muted}>Idle / unrecorded</Text><Text style={ui.text}>{time(report.total[IDLE]!)}</Text></View>
        </> : <Text style={ui.muted}>Idle time is counted from the first session you start.</Text>}
      </Pressable>

      <Section title="Measurements" link="+ Record" onLink={() => setSheet("measure")} />
      <View style={ui.row}>
        {metrics.filter((metric) => metric.pinned).map((metric) => <Pressable key={metric.id} accessibilityRole="button"
          onPress={() => router.push({ pathname: "/metric/[id]", params: { id: metric.id } })} style={[ui.card, { minWidth: "45%", flexGrow: 1, gap: 2 }]}>
          <Text style={ui.muted}>{metric.name}</Text>
          <Text style={[ui.title, { fontSize: 20 }]}>{formatMetric(metric, aggregate(metric.aggregation, observations.filter((item) => item.metric_id === metric.id)))}</Text>
          <Text style={ui.muted}>{AGGREGATION_LABEL[metric.aggregation]}</Text>
        </Pressable>)}
      </View>
      {metrics.some((metric) => !metric.pinned) ? <View style={ui.row}>{metrics.filter((metric) => !metric.pinned).map((metric) =>
        <Text key={metric.id} style={ui.link} onPress={() => router.push({ pathname: "/metric/[id]", params: { id: metric.id } })}>{metric.name}</Text>)}</View> : null}
      {!metrics.length ? <Text style={ui.muted}>Steps, weight, sleep or anything else you want to keep an eye on.</Text> : null}

      {areas.length ? <>
        <Section title="Money by life area" />
        <Bars format={(value) => formatAmount(types.find((type) => type.id === "resource-money"), "resource-money", value)}
          rows={areas.map((row) => ({ id: row.id, title: row.title, value: row.usage["resource-money"]!, onPress: () => open("resource-money") }))} />
      </> : null}
      {data.items ? <Text style={ui.muted}>{data.items} item{data.items === 1 ? "" : "s"} · open them from an action or search.</Text> : null}

      <LogResourceSheet visible={sheet === "resource"} general ledger onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <MeasureSheet visible={sheet === "measure"} onClose={() => setSheet(null)} onSaved={() => void reload()} />
    </Screen>
  );
}
