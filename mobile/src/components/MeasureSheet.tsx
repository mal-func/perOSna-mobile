import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { AGGREGATION_LABEL, defineMetric, listMetrics, METRIC_PRESETS, recordObservation, type Aggregation, type Metric } from "../db/metrics";
import { Button, DateTimeField, Input, Select, Sheet, ui } from "./ui";

/** Records one measurement, creating the metric first if needed. */
export function MeasureSheet({ visible, contextId, metricId, onClose, onSaved }: {
  visible: boolean; contextId?: string | null; metricId?: string; onClose: () => void; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [chosen, setChosen] = useState<string | null>(metricId ?? null);
  const [custom, setCustom] = useState<{ name: string; unit: string; aggregation: Aggregation } | null>(null);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [at, setAt] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setAt(new Date());
    void listMetrics(db).then((found) => { setMetrics(found); setChosen((current) => metricId ?? current ?? found[0]?.id ?? null); }).catch(() => setError("Could not load metrics."));
  }, [db, visible, metricId]);

  const run = async (work: () => Promise<unknown>) => {
    try { await work(); setError(null); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save."); }
  };
  const define = (input: Parameters<typeof defineMetric>[1]) => run(async () => {
    const id = await defineMetric(db, input);
    setMetrics(await listMetrics(db));
    setChosen(id);
    setCustom(null);
  });
  const metric = metrics.find((item) => item.id === chosen);
  const save = () => run(async () => {
    const number = Number(value.replace(",", "."));
    if (!value.trim() || !Number.isFinite(number)) throw new Error("Enter a number.");
    await recordObservation(db, { metricId: chosen!, value: number, contextId, note, occurredAt: at.toISOString() });
    setValue(""); setNote("");
    onSaved();
    onClose();
  });
  const unused = METRIC_PRESETS.filter((preset) => !metrics.some((item) => item.name.toLocaleLowerCase() === preset.name.toLocaleLowerCase()));

  return (
    <Sheet visible={visible} title="Record a measurement" onClose={onClose}>
      {metricId ? null : <>
        <Select label="Measure" value={custom ? "+own" : chosen ?? ""} onChange={(next) => {
          const preset = unused.find((item) => `preset:${item.name}` === next);
          if (next === "+own") setCustom({ name: "", unit: "", aggregation: "sum" });
          else if (preset) void define(preset);
          else { setChosen(next); setCustom(null); }
        }} options={[...metrics.map((item) => ({ value: item.id, label: item.name, group: "YOURS" })),
          ...unused.map((preset) => ({ value: `preset:${preset.name}`, label: preset.name, group: "SUGGESTED" })),
          { value: "+own", label: "+ Own metric", group: "NEW" }]} />
      </>}
      {custom ? <View style={{ gap: 8 }}>
        <Input value={custom.name} onChangeText={(name) => setCustom({ ...custom, name })} placeholder="Name, e.g. Pages read" />
        <Input value={custom.unit} onChangeText={(unit) => setCustom({ ...custom, unit })} placeholder="Unit, e.g. pages" />
        <Select label="Combine by" value={custom.aggregation} onChange={(key) => setCustom({ ...custom, aggregation: key })}
          options={(Object.keys(AGGREGATION_LABEL) as Aggregation[]).map((key) => ({ value: key, label: AGGREGATION_LABEL[key] }))} />
        <Button label="Create metric" disabled={!custom.name.trim()} onPress={() => void define(custom)} />
      </View> : metric ? <>
        <Input value={value} onChangeText={setValue} keyboardType="decimal-pad" placeholder={`${metric.name} (${metric.value_type === "duration" ? "minutes" : metric.unit || "value"})`} />
        <DateTimeField label="WHEN" value={at} onChange={setAt} />
        <Input value={note} onChangeText={setNote} placeholder="Note (optional)" />
        <Button label="Save measurement" disabled={!value.trim()} onPress={() => void save()} />
      </> : <Text style={ui.muted}>Pick a suggested metric or create your own.</Text>}
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </Sheet>
  );
}
