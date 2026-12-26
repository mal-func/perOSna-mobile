/** Manually recorded measurements. Each definition says how its values add up. */
import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { appendChange, withLocalTransaction } from "./repository";
import { ensureAction } from "./threeLevels";

export type Aggregation = "sum" | "latest" | "average" | "daily_average";
export interface Metric { id: string; name: string; unit: string; value_type: "number" | "duration"; aggregation: Aggregation; pinned: number; }
export interface Observation { id: string; metric_id: string; value: number; node_id: string | null; note: string | null; source: string; occurred_at: string; }

export const AGGREGATION_LABEL: Record<Aggregation, string> = {
  sum: "Total", latest: "Latest", average: "Average", daily_average: "Average per day",
};

/** One-tap starting points. Durations are recorded in minutes. */
export const METRIC_PRESETS: Array<Pick<Metric, "name" | "unit" | "value_type" | "aggregation">> = [
  { name: "Steps", unit: "steps", value_type: "number", aggregation: "sum" },
  { name: "Calories eaten", unit: "kcal", value_type: "number", aggregation: "sum" },
  { name: "Distance", unit: "km", value_type: "number", aggregation: "sum" },
  { name: "Weight", unit: "kg", value_type: "number", aggregation: "latest" },
  { name: "Sleep", unit: "min", value_type: "duration", aggregation: "daily_average" },
  { name: "Resting heart rate", unit: "bpm", value_type: "number", aggregation: "average" },
];

export const listMetrics = (db: SQLiteDatabase): Promise<Metric[]> =>
  db.getAllAsync<Metric>("SELECT id, name, unit, value_type, aggregation, pinned FROM metric_definitions ORDER BY created_at, name");

export async function defineMetric(
  db: SQLiteDatabase, input: { name: string; unit: string; aggregation: Aggregation; value_type?: "number" | "duration" },
): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new Error("Give the metric a name.");
  if (!Object.hasOwn(AGGREGATION_LABEL, input.aggregation)) throw new Error("Choose how values add up.");
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    if (await db.getFirstAsync("SELECT id FROM metric_definitions WHERE lower(name) = lower(?)", name)) throw new Error("That metric already exists.");
    const valueType = input.value_type ?? "number";
    await db.runAsync("INSERT INTO metric_definitions (id, name, unit, value_type, aggregation, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      id, name, valueType === "duration" ? "min" : input.unit.trim(), valueType, input.aggregation, at);
    await appendChange(db, { id: randomUUID(), entityType: "metric", entityId: id, operation: "create", payload: { id, ...input }, eventType: "metric_defined", occurredAt: at });
  });
  return id;
}

export async function setMetricPinned(db: SQLiteDatabase, id: string, pinned: boolean): Promise<void> {
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE metric_definitions SET pinned = ? WHERE id = ?", pinned ? 1 : 0, id);
    await appendChange(db, { id: randomUUID(), entityType: "metric", entityId: id, operation: "update", payload: { id, pinned }, eventType: "metric_pinned", occurredAt: new Date().toISOString() });
  });
}

export async function recordObservation(
  db: SQLiteDatabase, input: { metricId: string; value: number; contextId?: string | null; note?: string; occurredAt?: string },
): Promise<string> {
  const id = randomUUID();
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    const metric = await db.getFirstAsync<{ aggregation: Aggregation }>("SELECT aggregation FROM metric_definitions WHERE id = ?", input.metricId);
    if (!metric) throw new Error("Choose a metric.");
    if (!Number.isFinite(input.value) || input.value < 0) throw new Error("Enter a number of zero or more.");
    const nodeId = input.contextId ? await ensureAction(db, input.contextId) : null;
    await db.runAsync("INSERT INTO metric_observations (id, metric_id, value, node_id, note, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, input.metricId, input.value, nodeId, input.note?.trim() || null, input.occurredAt ?? at, at);
    await appendChange(db, { id: randomUUID(), entityType: "metric_observation", entityId: id, operation: "create", payload: { id, ...input, nodeId }, eventType: "metric_recorded", occurredAt: at, nodeId });
  });
  return id;
}

export async function removeObservation(db: SQLiteDatabase, id: string): Promise<void> {
  const at = new Date().toISOString();
  await withLocalTransaction(db, async () => {
    await db.runAsync("UPDATE metric_observations SET removed_at = ? WHERE id = ? AND removed_at IS NULL", at, id);
    await appendChange(db, { id: randomUUID(), entityType: "metric_observation", entityId: id, operation: "delete", payload: { id }, eventType: "metric_removed", occurredAt: at });
  });
}

/** Newest first. */
export const listObservations = (db: SQLiteDatabase, metricId?: string | null): Promise<Observation[]> =>
  db.getAllAsync<Observation>(
    `SELECT id, metric_id, value, node_id, note, source, occurred_at FROM metric_observations
      WHERE removed_at IS NULL AND (? IS NULL OR metric_id = ?) ORDER BY occurred_at DESC, created_at DESC`,
    metricId ?? null, metricId ?? null,
  );

export interface MetricSummary { metric: Metric; value: number; count: number; }

/** All-time figure of each metric over what was recorded on the given nodes. */
export async function summariseMetrics(db: SQLiteDatabase, scope: ReadonlySet<string>): Promise<MetricSummary[]> {
  const observations = (await listObservations(db)).filter((item) => item.node_id && scope.has(item.node_id));
  return (await listMetrics(db)).flatMap((metric) => {
    const found = observations.filter((item) => item.metric_id === metric.id);
    const value = aggregate(metric.aggregation, found);
    return value === null ? [] : [{ metric, value, count: found.length }];
  });
}

const dayOf = (iso: string) => {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

/** The single figure for a set of observations (newest first), or null if there are none. */
export function aggregate(aggregation: Aggregation, observations: readonly Observation[]): number | null {
  if (!observations.length) return null;
  if (aggregation === "latest") return observations[0]!.value;
  const total = observations.reduce((sum, item) => sum + item.value, 0);
  if (aggregation === "sum") return total;
  if (aggregation === "average") return total / observations.length;
  return total / new Set(observations.map((item) => dayOf(item.occurred_at))).size;
}

/** One point per local day, oldest first; days without observations are null. */
export function dailySeries(aggregation: Aggregation, observations: readonly Observation[], days: number, now = new Date()) {
  const byDay = new Map<string, Observation[]>();
  for (const item of observations) byDay.set(dayOf(item.occurred_at), [...(byDay.get(dayOf(item.occurred_at)) ?? []), item]);
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - index), 12);
    const found = byDay.get(dayOf(date.toISOString())) ?? [];
    return { date: dayOf(date.toISOString()), value: aggregate(aggregation === "daily_average" ? "sum" : aggregation, found) };
  });
}

export function formatMetric(metric: Pick<Metric, "unit" | "value_type">, value: number | null): string {
  if (value === null) return "–";
  if (metric.value_type === "duration") {
    const minutes = Math.round(value);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}${metric.unit ? ` ${metric.unit}` : ""}`;
}
