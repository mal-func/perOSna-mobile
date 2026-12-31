import { useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { periodAvailability } from "../db/availability";
import { formatAmount, TIME } from "../db/resources";
import { loadTree } from "../db/views";
import { periodBounds, type PeriodKind } from "../timeline/availability";
import { Figure, Gauge } from "./Gauge";
import { Chip, color, DateTimeField, ui, useData, when } from "./ui";

const PERIODS: Array<[PeriodKind, string]> = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["custom", "Custom"]];
const length = (seconds: number) => formatAmount(undefined, TIME, seconds);
const day = (date: Date) => date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** How much of a period is taken, by plan or by what was tracked, and what is left. */
export function TimeCapacity() {
  const db = useSQLiteContext();
  const [kind, setKind] = useState<PeriodKind>("week");
  const [first, setFirst] = useState(() => new Date());
  const [last, setLast] = useState(() => new Date());
  const [basis, setBasis] = useState<"planned" | "actual">("planned");
  const [view, setView] = useState<"taken" | "left">("taken");
  const { from, to } = periodBounds(kind, new Date(), { first, last });
  const { data, error } = useData(async () => periodAvailability(db, await loadTree(db), from, to), [db, from.getTime(), to.getTime()]);
  const lastDay = new Date(to.getTime() - 1);

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <Text style={ui.title}>Time in a period</Text>
      <View style={ui.row}>{PERIODS.map(([value, label]) => <Chip key={value} label={label} selected={kind === value} onPress={() => setKind(value)} />)}</View>
      {kind === "custom" ? <View style={ui.row}>
        <DateTimeField dateOnly label="FIRST DAY" value={first} onChange={setFirst} />
        <DateTimeField dateOnly label="LAST DAY" value={last} onChange={setLast} />
      </View> : null}
      <Text style={ui.muted}>{day(from)}{day(from) === day(lastDay) ? "" : ` to ${day(lastDay)}`}, midnight to midnight · {Intl.DateTimeFormat().resolvedOptions().timeZone}</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {data ? (() => {
        const planned = basis === "planned";
        const taken = planned ? data.planned.occupied : data.actual.tracked;
        const left = data.total - taken;
        const value = view === "taken" ? taken : left;
        const what = view === "left" ? (planned ? "not scheduled" : "not tracked") : planned ? "scheduled" : "tracked";
        return <>
          <View style={ui.row}>
            <Chip label="Planned" selected={planned} onPress={() => setBasis("planned")} />
            <Chip label="Actual" selected={!planned} onPress={() => setBasis("actual")} />
            <View style={{ width: 8 }} />
            <Chip label="Taken" selected={view === "taken"} onPress={() => setView("taken")} />
            <Chip label="Left" selected={view === "left"} onPress={() => setView("left")} />
          </View>
          <Gauge share={data.total ? value / data.total : 0} centre={length(value)} label={`${what} of ${length(data.total)}`} tint={planned ? color.accent : color.blue} />
          <Figure label="Whole period" value={length(data.total)} />
          {planned ? <>
            <Figure label="Scheduled (overlaps counted once)" value={length(data.planned.occupied)} />
            <Figure label="Not scheduled" value={length(data.planned.remaining)} />
            {data.planned.effort !== data.planned.occupied ? <Figure label="Scheduled work added together" value={length(data.planned.effort)} /> : null}
          </> : <>
            <Figure label="Tracked (overlaps counted once)" value={length(data.actual.tracked)} />
            <Figure label="Already gone, nothing recorded" value={length(data.actual.unrecorded)} />
            <Figure label="Still to come, already scheduled" value={length(data.actual.plannedAhead)} />
            <Figure label="Still to come, not scheduled" value={length(data.actual.unplannedAhead)} />
          </>}
          <Text style={ui.muted}>Time not scheduled or not recorded is not necessarily free. Planned and tracked time are never added together.</Text>
          {planned && data.planned.conflicts.length ? <View style={{ gap: 4 }}>
            <Text style={[ui.label, { color: color.danger }]}>{data.planned.conflicts.length} OVERLAP{data.planned.conflicts.length === 1 ? "" : "S"}</Text>
            {data.planned.conflicts.slice(0, 5).map((clash) => <Text key={`${clash.start}${clash.first}${clash.second}`} style={ui.muted}>
              {clash.first} and {clash.second}: {length(clash.seconds)} from {when(new Date(clash.start))}</Text>)}
          </View> : null}
          {data.untimed ? <Text style={ui.muted}>{data.untimed} plan{data.untimed === 1 ? " has" : "s have"} a day or a target but no clock time, so it takes no time here.</Text> : null}
        </>;
      })() : <Text style={ui.muted}>Loading…</Text>}
    </View>
  );
}
