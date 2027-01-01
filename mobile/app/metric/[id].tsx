import { useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { MeasureSheet } from "../../src/components/MeasureSheet";
import { Button, Chip, color, PeriodSelect, periodStart, Row, Screen, Section, ui, useData, when, type Period } from "../../src/components/ui";
import { aggregate, AGGREGATION_LABEL, dailySeries, formatMetric, listMetrics, listObservations, removeObservation, setMetricPinned } from "../../src/db/metrics";
import { describeNode, loadTree } from "../../src/db/views";

export default function MetricScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("month");
  const [adding, setAdding] = useState(false);
  const { data, error, act, reload } = useData(async () => ({
    tree: await loadTree(db), metric: (await listMetrics(db)).find((item) => item.id === id), all: await listObservations(db, id),
  }), [db, id]);
  if (!data?.metric) return <Screen back={() => router.back()}><Text style={ui.muted}>{data ? "Metric not found." : error ?? "Loading…"}</Text></Screen>;

  const { metric, all, tree } = data;
  const since = periodStart(period);
  const found = all.filter((item) => !since || item.occurred_at >= since);
  const series = dailySeries(metric.aggregation, all, period === "week" || period === "today" ? 14 : 60);
  const values = series.flatMap((point) => point.value === null ? [] : [point.value]);
  const peak = Math.max(1, ...values);
  const show = (value: number | null) => formatMetric(metric, value);

  return (
    <Screen back={() => router.back()} title={metric.name} subtitle={AGGREGATION_LABEL[metric.aggregation]}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <PeriodSelect value={period} onChange={setPeriod} />
      <Text style={ui.heading}>{show(aggregate(metric.aggregation, found))}</Text>
      <Button label="Record" onPress={() => setAdding(true)} />
      <Section title="By day" />
      <ScrollView horizontal ref={(view) => view?.scrollToEnd({ animated: false })} contentContainerStyle={{ alignItems: "flex-end", gap: 6 }}>
        {series.map((point) => <View key={point.date} accessibilityLabel={`${point.date}: ${show(point.value)}`} style={{ alignItems: "center", width: 40, gap: 4 }}>
          <Text style={[ui.muted, { fontSize: 9 }]} numberOfLines={1}>{point.value === null ? "" : Math.round(point.value * 10) / 10}</Text>
          <View style={{ width: 18, height: point.value === null ? 2 : Math.max(4, (point.value / peak) * 90), borderRadius: 3, backgroundColor: point.value === null ? color.line : color.accent }} />
          <Text style={[ui.muted, { fontSize: 9 }]}>{Number(point.date.slice(8))}/{Number(point.date.slice(5, 7))}</Text>
        </View>)}
      </ScrollView>
      <Text style={ui.muted}>{values.length ? `${values.length} days recorded, from ${show(Math.min(...values))} to ${show(Math.max(...values))} a day.` : "Nothing recorded in these days."}</Text>
      <Section title="History" />
      {found.slice(0, 100).map((item) => <Row key={item.id} title={show(item.value)}
        meta={[when(item.occurred_at), item.node_id ? describeNode(tree, item.node_id).removed ? `Uncategorised (${describeNode(tree, item.node_id).path})` : tree.get(item.node_id)?.title : null, item.note].filter(Boolean).join(" · ")}
        right={<Chip label="Remove" onPress={() => Alert.alert("Remove this measurement?", undefined, [
          { text: "Keep", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void act(() => removeObservation(db, item.id)) },
        ])} />} />)}
      <Button subtle label={metric.pinned ? "Unpin from Resources" : "Pin to Resources"} onPress={() => void act(() => setMetricPinned(db, id, !metric.pinned))} />
      <MeasureSheet visible={adding} metricId={id} onClose={() => setAdding(false)} onSaved={() => void reload()} />
    </Screen>
  );
}
