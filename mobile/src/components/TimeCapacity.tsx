import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { periodAvailability } from "../db/availability";
import { formatAmount, TIME } from "../db/resources";
import { loadTree } from "../db/views";
import { periodBounds, type PeriodKind } from "../timeline/availability";
import { Figure, Legend, Ring } from "./Ring";
import { Collapsible, color, DateTimeField, Select, ui, useData, when } from "./ui";

const PERIODS: Array<[PeriodKind, string]> = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["custom", "Custom"]];
const length = (seconds: number) => formatAmount(undefined, TIME, seconds);
const day = (date: Date) => date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** How much of a period is taken, by plan or by what was tracked, and what is left. */
export function TimeCapacity() {
  const db = useSQLiteContext();
  const [kind, setKind] = useState<PeriodKind>("week");
  const [first, setFirst] = useState(() => new Date());
  const [last, setLast] = useState(() => new Date());
  const [selected, setSelected] = useState<string | null>(null);
  const { from, to } = periodBounds(kind, new Date(), { first, last });
  const { data, error } = useData(async () => periodAvailability(db, await loadTree(db), from, to), [db, from.getTime(), to.getTime()]);
  const lastDay = new Date(to.getTime() - 1);

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.title}>Time in a period</Text>
      <Select label="Period" value={kind} onChange={(next) => { setKind(next); setSelected(null); }} options={PERIODS.map(([value, label]) => ({ value, label }))} />
      {kind === "custom" ? <View style={ui.row}>
        <DateTimeField dateOnly label="FIRST DAY" value={first} onChange={setFirst} />
        <DateTimeField dateOnly label="LAST DAY" value={last} onChange={setLast} />
      </View> : null}
      <Text style={ui.muted}>{day(from)}{day(from) === day(lastDay) ? "" : ` to ${day(lastDay)}`}, midnight to midnight · {Intl.DateTimeFormat().resolvedOptions().timeZone}</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {data ? (() => {
        // One whole, each second in exactly one part.
        const slices = [
          { id: "used", title: "Used (tracked)", value: data.actual.tracked, color: color.accent },
          { id: "scheduled", title: "Scheduled, still to come", value: data.actual.plannedAhead, color: color.blue },
          { id: "left", title: "Left, not scheduled", value: data.actual.unplannedAhead, color: color.good },
          { id: "gone", title: "Passed, not recorded", value: data.actual.unrecorded, color: color.muted },
        ];
        return <>
          <Ring slices={slices.filter((slice) => slice.value > 0)} selected={selected} onSelect={setSelected} format={length}
            total={data.actual.unplannedAhead} totalLabel={`left of ${length(data.total)}`} />
          <Legend slices={slices} selected={selected} onSelect={setSelected} format={length} />
          <Figure label="Scheduled over the whole period, past included" value={length(data.planned.occupied)} />
          {data.planned.effort !== data.planned.occupied ? <Figure label="Scheduled work added together" value={length(data.planned.effort)} /> : null}
          <Text style={ui.muted}>Overlaps are counted once. Time not scheduled or not recorded is not necessarily free.</Text>
          {data.planned.conflicts.length ? <Collapsible title={`${data.planned.conflicts.length} overlap${data.planned.conflicts.length === 1 ? "" : "s"}`}>
            {data.planned.conflicts.slice(0, 5).map((clash) => <Text key={`${clash.start}${clash.first}${clash.second}`} style={ui.muted}>
              {clash.first} and {clash.second}: {length(clash.seconds)} from {when(new Date(clash.start))}</Text>)}
          </Collapsible> : null}
          {data.untimed ? <Text style={ui.muted}>{data.untimed} plan{data.untimed === 1 ? " has" : "s have"} a day or a target but no clock time, so it takes no time here.</Text> : null}
        </>;
      })() : <Text style={ui.muted}>Loading…</Text>}
    </View>
  );
}
