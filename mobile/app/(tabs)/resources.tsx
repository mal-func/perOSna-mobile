import { t } from "../../src/theme";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { LogResourceSheet } from "../../src/components/LogResourceSheet";
import { MeasureSheet } from "../../src/components/MeasureSheet";
import { Ring, type Slice } from "../../src/components/Ring";
import { AREA_ACCENTS, Button, Chip, color, Row, PeriodChips, periodStart, Screen, Section, ui, useData, type Period } from "../../src/components/ui";
import { listItems } from "../../src/db/items";
import { listTransactions, summarise } from "../../src/db/ledger";
import { expectations } from "../../src/db/money";
import { aggregate, AGGREGATION_LABEL, formatMetric, listMetrics, listObservations } from "../../src/db/metrics";
import { formatAmount, IDLE, listResourceTypes, resourceReport, TIME } from "../../src/db/resources";
import { loadTree } from "../../src/db/views";

/** Balances first, then time and the measurements the user keeps. */
export default function ResourcesScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("month");
  const [sheet, setSheet] = useState<"resource" | "measure" | null>(null);
  /** What the ring shows: time, or one resource. */
  const [shown, setShown] = useState<string>(TIME);
  const [selected, setSelected] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const { data, error, reload } = useData(async () => {
    const since = periodStart(period);
    const transactions = await listTransactions(db);
    const observations = (await listObservations(db)).filter((item) => !since || item.occurred_at >= since);
    const tree = await loadTree(db);
    const report = await resourceReport(db, tree, null, since);
    const inside = new Map<string, Awaited<ReturnType<typeof resourceReport>>["rows"]>();
    for (const row of report.rows) if (tree.get(row.id)) inside.set(row.id, (await resourceReport(db, tree, row.id, since)).rows);
    return {
      since, transactions, observations, tree, inside, report,
      due: Object.fromEntries(await Promise.all((await listResourceTypes(db)).map(async (item) => [item.id, (await expectations(db, item.id)).due.length] as const))),
      types: await listResourceTypes(db),
      metrics: await listMetrics(db), items: (await listItems(db)).length,
    };
  }, [db, period]);
  if (!data) return <Screen title="Resources" eyebrow="WHAT YOU HAVE" accent={color.accent} subtitle="Time, money and the measurements you choose to keep."><Text style={ui.muted}>{error ?? "Loading…"}</Text></Screen>;

  const { since, transactions, observations, types, report, metrics, tree, inside } = data;
  const time = (seconds: number) => formatAmount(undefined, TIME, seconds);
  const open = (id: string) => router.push({ pathname: "/resource/[id]", params: { id, period } });
  const type = types.find((item) => item.id === shown);
  const format = (value: number) => shown === TIME || shown === IDLE ? time(value) : formatAmount(type, shown, value);
  const slices: Slice[] = report.rows.map((row, index) => ({
    id: row.id, title: row.title, value: row.usage[shown] ?? 0, color: tree.get(row.id)?.accent ?? AREA_ACCENTS[index % AREA_ACCENTS.length]!,
  }));
  if (shown === TIME && report.total[IDLE]) slices.push({ id: IDLE, title: "Idle / unrecorded", value: report.total[IDLE]!, color: t("#4A5A62") });
  const parts = slices.filter((slice) => slice.value > 0).sort((a, b) => b.value - a.value);
  const within = selected ? (inside.get(selected) ?? []).filter((row) => (row.usage[shown] ?? 0) > 0) : [];

  return (
    <Screen title="Resources">
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <PeriodChips value={period} onChange={setPeriod} />
      {types.map((type) => {
        const amount = (value: number) => formatAmount(type, type.id, value);
        const sum = summarise(transactions.filter((row) => row.resource_type_id === type.id), since);
        const funded = transactions.some((row) => row.resource_type_id === type.id && (row.kind === "opening" || (row.kind === "addition" && !row.reversed)));
        return <Pressable key={type.id} accessibilityRole="button" onPress={() => open(type.id)} style={[ui.card, { gap: 4 }]}>
          <Text style={ui.label}>{type.name.toLocaleUpperCase()}{funded ? " BALANCE" : ""}</Text>
          {funded ? <Text style={ui.heading}>{amount(sum.balance)}</Text>
            : <View style={{ alignSelf: "flex-start" }}><Chip label="Set an opening balance" onPress={() => setOpening(type.id)} /></View>}
          <View style={ui.row}>
            <Text style={ui.muted}>Used</Text><Text style={ui.text}>{amount(sum.consumed)}</Text>
            {sum.added ? <><Text style={ui.muted}>· added</Text><Text style={ui.text}>{amount(sum.added)}</Text></> : null}
          </View>
          {data.due[type.id] ? <Text style={ui.link}>{data.due[type.id]} repeating entr{data.due[type.id] === 1 ? "y" : "ies"} to confirm</Text> : null}
          <Text style={ui.muted}>Budget, repeating money and history ›</Text>
        </Pressable>;
      })}
      <Button label="Add resource use" onPress={() => setSheet("resource")} />
      <View style={[ui.card, { gap: 12 }]}>
        <View style={ui.row}>
          <Chip label="Time" selected={shown === TIME} onPress={() => { setShown(TIME); setSelected(null); }} />
          {types.map((item) => <Chip key={item.id} label={item.name} selected={shown === item.id} onPress={() => { setShown(item.id); setSelected(null); }} />)}
        </View>
        {parts.length ? <>
          <Ring slices={parts} selected={selected} onSelect={setSelected} format={format}
            total={parts.reduce((sum, slice) => sum + slice.value, 0)} totalLabel="Tap a part" />
          <View style={ui.row}>{parts.map((slice) => <Pressable key={slice.id} accessibilityRole="button" accessibilityState={{ selected: selected === slice.id }}
            onPress={() => setSelected(selected === slice.id ? null : slice.id)} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5, paddingRight: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: slice.color }} />
            <Text style={[ui.text, selected === slice.id && { color: color.text, fontWeight: "700" }]}>{slice.title}</Text>
          </Pressable>)}</View>
          {within.map((row) => <Row key={row.id} title={row.title} meta={format(row.usage[shown]!)}
            onPress={tree.get(row.id) ? () => router.push(`/node/${row.id}`) : undefined} />)}
          {selected && tree.get(selected) ? <Chip label="Open this life area" onPress={() => router.push(`/node/${selected}`)} /> : null}
          <Chip label="Full breakdown" onPress={() => open(shown)} />
        </> : <Text style={ui.muted}>Nothing here for this period yet.</Text>}
      </View>

      <Pressable accessibilityRole="button" onPress={() => open(TIME)} style={[ui.card, { gap: 4 }]}>
        <Text style={ui.label}>TIME</Text>
        <Text style={ui.heading}>{time(report.time.unique)}</Text>
        <Text style={ui.muted}>Planned and left, by period ›</Text>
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

      {data.items ? <Text style={ui.muted}>{data.items} item{data.items === 1 ? "" : "s"} · open them from an action or search.</Text> : null}

      <LogResourceSheet visible={sheet === "resource"} general ledger onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <LogResourceSheet key={opening ?? "none"} visible={opening !== null} typeId={opening ?? undefined} initialKind="opening" general ledger onClose={() => setOpening(null)} onSaved={() => void reload()} />
      <MeasureSheet visible={sheet === "measure"} onClose={() => setSheet(null)} onSaved={() => void reload()} />
      <Button subtle label="Reports for any dates" onPress={() => router.push("/(tabs)/reports")} />
    </Screen>
  );
}
