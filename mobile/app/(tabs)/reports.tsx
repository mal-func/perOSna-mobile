import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { Grow, glide } from "../../src/components/motion";
import { Ring } from "../../src/components/Ring";
import { AREA_ACCENTS, Card, color, DateTimeField, Row, Screen, Select, ui, useData, when } from "../../src/components/ui";
import { offBy } from "../../src/db/insights";
import { buildReport } from "../../src/db/report";
import { formatAmount, TIME } from "../../src/db/resources";
import { loadTree } from "../../src/db/views";

const length = (seconds: number) => formatAmount(undefined, TIME, seconds);
const DAY = 86_400_000;
const startOf = (date: Date) => new Date(date).setHours(0, 0, 0, 0);
const daysAgo = (days: number) => { const date = new Date(); date.setDate(date.getDate() - days); return date; };

/** Any stretch of days the owner chooses, across everything. */
export default function ReportsScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => new Date());
  const [area, setArea] = useState<string | null>(null);
  const start = startOf(from);
  const end = startOf(to) + DAY;
  const { data, error } = useData(async () => {
    const tree = await loadTree(db);
    return { tree, report: await buildReport(db, tree, start, Math.min(end, Date.now())) };
  }, [db, start, end]);
  const preset = (days: number) => { glide(); setFrom(daysAgo(days - 1)); setTo(new Date()); };
  const chosen = (days: number) => startOf(from) === startOf(daysAgo(days - 1)) && startOf(to) === startOf(new Date());

  const report = data?.report;
  const peak = Math.max(1, ...(report?.days.map((day) => day.seconds) ?? []));
  return (
    <Screen title="Reports" back={() => router.back()}>
      <Select label="Range" value={[7, 30, 90, 365].find(chosen) ?? 0} onChange={(days) => { if (days) preset(days); }}
        options={[...[7, 30, 90, 365].map((days) => ({ value: days, label: `Last ${days} days` })), { value: 0, label: "Custom dates below" }]} />
      <DateTimeField label="FROM" dateOnly value={from} onChange={setFrom} />
      <DateTimeField label="TO" dateOnly value={to} onChange={setTo} />
      {end <= start ? <Text style={ui.error}>The end date is before the start date.</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {report ? <>
        <Card title={`${length(report.seconds)} tracked`}>
          <Text style={ui.muted}>Focus {length(report.focusSeconds)} · background {length(report.backgroundSeconds)}</Text>
          <Text style={ui.muted}>{report.sessions} session{report.sessions === 1 ? "" : "s"} on {report.days.length} day{report.days.length === 1 ? "" : "s"}</Text>
          {report.days.length ? <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 80 }}>
            {report.days.slice(-60).map((day, index) => <View key={day.date} accessibilityLabel={`${when(new Date(day.date), true)}, ${length(day.seconds)}`} style={{ flex: 1, maxWidth: 22 }}>
              <Grow index={index}><View style={{ height: Math.max(4, (day.seconds / peak) * 80), borderRadius: 3, backgroundColor: color.accent }} /></Grow>
            </View>)}
          </View> : null}
        </Card>
        {report.areas.length ? <Card title="Where the time went">
          <Ring selected={area} onSelect={setArea} format={length} total={report.areas.reduce((sum, row) => sum + row.seconds, 0)} totalLabel="Tap a part"
            slices={report.areas.map((row, index) => ({ ...row, value: row.seconds, color: data.tree.get(row.id)?.accent ?? AREA_ACCENTS[index % AREA_ACCENTS.length]! }))} />
          {report.areas.map((row) => <Row key={row.id} title={row.title} meta={length(row.seconds)} onPress={() => router.push(`/node/${row.id}`)} />)}
        </Card> : null}
        <Card title="Schedule adherence">
          {report.adherence.due ? <>
            <Text style={ui.text}>Worked on {report.adherence.kept} of {report.adherence.due} scheduled times ({Math.round((report.adherence.kept / report.adherence.due) * 100)}%)</Text>
            {report.adherence.averageStartMinutes !== null ? <Text style={ui.muted}>Started {offBy(report.adherence.averageStartMinutes)} on average</Text> : null}
          </> : <Text style={ui.muted}>Nothing was scheduled in these days.</Text>}
        </Card>
        {report.actions.length ? <Card title="Most worked actions">
          {report.actions.slice(0, 8).map((row) => <Row key={row.id} title={row.title} meta={length(row.seconds)} onPress={() => router.push(`/node/${row.id}`)} />)}
        </Card> : null}
        <Card title={`${report.completed.length} completed`}>
          {report.completed.slice(0, 20).map((row) => <Row key={row.id} title={row.title} meta={when(row.at)} onPress={() => router.push(`/node/${row.id}`)} />)}
        </Card>
        {report.used.length ? <Card title="Resources used">
          {report.used.map((row) => <Text key={row.type.id} style={ui.text}>{row.type.name}: {formatAmount(row.type, row.type.id, row.amount)}</Text>)}
        </Card> : null}
      </> : <Text style={ui.muted}>Adding it up…</Text>}
    </Screen>
  );
}
