import { t } from "../theme";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackingSession } from "@perosna/domain";

import { offBy, planActual } from "../db/insights";
import { allSessions, describeNode as describe, itemTimeline, loadTree, plannedEnd, plannedItems, sessionLastWorkedAt, subtree, type PlannedItem } from "../db/views";
import { layoutAxis, stack, stepAnchor, ticks, windowFor, ZOOMS, type Piece, type Zoom } from "../timeline/axis";
import { colourOf } from "../colours";
import { pressed } from "./motion";
import { CorrectionSheet, RecordTimeSheet } from "./CorrectionSheet";
import { ScheduleSheet } from "./ScheduleSheet";
import { Unscheduled } from "./Unscheduled";
import { Button, Chip, color, DateTimeField, Row, Sheet, ui, useData, when } from "./ui";

const HOUR = 3_600_000;
/** Open sessions keep growing on screen. */
const TICK = 20_000;
const length = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

type Detail = { kind: "session"; session: TrackingSession; piece: Piece } | { kind: "gap"; start: number; end: number } | { kind: "plan"; item: PlannedItem };

/**
 * Past, present and future on one horizontal axis. With `nodeId` it is scoped to
 * that item and everything inside it; `compact` shows today only.
 */
export function TimeAxis({ nodeId = null, compact = false, refreshKey }: { nodeId?: string | null; compact?: boolean; refreshKey?: string }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const width = useWindowDimensions().width;
  const [zoom, setZoom] = useState<Zoom>(compact ? "hours" : "day");
  /** null: now, or for an item page its latest work. */
  const [chosen, setChosen] = useState<number | "now" | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [correcting, setCorrecting] = useState<TrackingSession | null>(null);
  const [recording, setRecording] = useState<{ start: number; end: number } | null>(null);
  const [picking, setPicking] = useState(false);
  /** The future time long-pressed, to schedule this item then. */
  const [planAt, setPlanAt] = useState<Date | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const { data, error, reload } = useData(async () => {
    const tree = await loadTree(db);
    const scope = nodeId ? subtree(tree, nodeId) : null;
    const sessions = await allSessions(db);
    const state = await db.getFirstAsync<{ tracking_started_at: string | null }>("SELECT tracking_started_at FROM user_tracking_state WHERE user_id = 'local-user'");
    const checkpoints = nodeId ? await db.getAllAsync<{ id: string; title: string; completed_at: string | null; created_at: string }>(
      "SELECT id, title, completed_at, created_at FROM node_checkpoints WHERE node_id = ? AND removed_at IS NULL", nodeId) : [];
    return {
      tree, scope, sessions, checkpoints,
      corrections: await db.getAllAsync<{ session_id: string; reason: string; corrected_at: string }>(
        "SELECT session_id, reason, corrected_at FROM tracking_session_corrections ORDER BY corrected_at DESC, id DESC"),
      trackingStartedAt: state?.tracking_started_at ?? null,
      planned: await plannedItems(db, tree, scope),
      unscheduled: compact ? [] : (await itemTimeline(db, tree, nodeId)).filter((card) => card.kind === "unplanned"),
    };
  }, [db, nodeId, compact, refreshKey]);
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), TICK);
    return () => clearInterval(timer);
  }, []);
  if (!data) return <Text style={ui.muted}>{error ?? "Loading the timeline…"}</Text>;

  const { tree, scope, sessions, planned, checkpoints, unscheduled, corrections } = data;
  const inScope = scope ? (session: TrackingSession) => Boolean(session.nodeId && scope.has(session.nodeId)) : null;
  const now = Date.now();
  const latestWork = (inScope ? sessions.filter(inScope) : []).map(sessionLastWorkedAt).sort().at(-1);
  const anchor = chosen === "now" ? now : chosen ?? (nodeId && latestWork ? Date.parse(latestWork) : now);
  const spans = planned.map((item) => {
    const start = Date.parse(item.at);
    return { key: item.key, item, start, end: Math.max(plannedEnd(item), start + HOUR / 4) };
  });
  const today = new Date(now).setHours(0, 0, 0, 0);
  const { from, to } = compact ? { from: today, to: new Date(today).setHours(24, 0, 0, 0) } : windowFor(zoom, anchor, now, spans.map((span) => span.end));
  const perMs = (compact ? 34 : ZOOMS[zoom].hour) / HOUR;
  const x = (time: number) => (time - from) * perMs;
  const total = x(to);
  const layout = layoutAxis(sessions, from, to, now, data.trackingStartedAt, inScope);
  const plans = stack(spans.filter((span) => span.end > from && span.start < to));
  const rows = Math.min(3, Math.max(1, ...plans.map((plan) => plan.row + 1)));
  const viewport = width - 40;
  const sessionOf = (piece: Piece) => sessions.find((session) => session.id === piece.sessionId)!;
  const centre = () => scroller.current?.scrollTo({ x: Math.max(0, x(Math.min(Math.max(anchor, from), to)) - viewport / 2), animated: false });
  const goNow = () => { if (chosen === "now") centre(); else setChosen("now"); };

  const bar = (piece: Piece, primary: boolean) => {
    const session = sessionOf(piece);
    const about = describe(tree, session.nodeId, session.title);
    const w = Math.max(3, x(piece.end) - x(piece.start));
    const tint = about.removed ? t("#77716A") : colourOf(tree, session.nodeId) ?? color.accent;
    return (
      <Pressable key={piece.key} accessibilityRole="button"
        accessibilityLabel={`${piece.mode} ${about.title}, ${when(new Date(piece.start))}, ${length(piece.end - piece.start)}`}
        onPress={() => setDetail({ kind: "session", session, piece })} hitSlop={primary ? 0 : 8}
        style={{ position: "absolute", left: x(piece.start), width: w, borderRadius: 4, overflow: "hidden", backgroundColor: tint,
          ...(primary ? { top: 0, height: 46, justifyContent: "center", paddingHorizontal: 5 } : { top: 49, height: 12, opacity: 0.85 }) }}>
        {primary && w > 46 ? <Text numberOfLines={1} style={{ color: "#1A130B", fontSize: 11, fontWeight: "700" }}>{about.title}</Text> : null}
      </Pressable>
    );
  };

  const axis = (
    <View style={{ width: total, height: 118 + rows * 24 }}>
      {ticks(compact ? "hours" : zoom, from, to).map((tick) => <View key={tick.at} style={{ position: "absolute", left: x(tick.at), top: 0, bottom: 0, borderLeftWidth: tick.at === from ? 0 : 1, borderLeftColor: color.line, paddingLeft: 4 }}>
        <Text numberOfLines={1} style={{ color: color.muted, fontSize: 10, width: 90 }}>{tick.label}</Text>
      </View>)}
      <View style={{ position: "absolute", top: 22, left: 0, right: 0, height: 60 }}>
        {layout.gaps.map((gap) => <Pressable key={gap.key} accessibilityLabel={`Unaccounted, ${length(gap.end - gap.start)}`}
          onPress={() => setDetail({ kind: "gap", start: gap.start, end: gap.end })}
          style={{ position: "absolute", top: 0, height: 46, left: x(gap.start), width: Math.max(1, x(gap.end) - x(gap.start)), backgroundColor: t("#3B2F35"), justifyContent: "center", overflow: "hidden" }}>
          {x(gap.end) - x(gap.start) > 80 ? <Text numberOfLines={1} style={{ color: t("#B89AA0"), fontSize: 10, paddingHorizontal: 5 }}>Unaccounted</Text> : null}
        </Pressable>)}
        {layout.alone.map((piece) => {
          const about = describe(tree, sessionOf(piece).nodeId, sessionOf(piece).title);
          const w = Math.max(3, x(piece.end) - x(piece.start));
          const tint = colourOf(tree, sessionOf(piece).nodeId) ?? color.blue;
          return <Pressable key={piece.key} accessibilityRole="button" accessibilityLabel={`background ${about.title}, ${when(new Date(piece.start))}, ${length(piece.end - piece.start)}`}
            onPress={() => setDetail({ kind: "session", session: sessionOf(piece), piece })}
            style={{ position: "absolute", top: 8, height: 38, left: x(piece.start), width: w, borderRadius: 4, overflow: "hidden", justifyContent: "center",
              backgroundColor: `${tint}4D`, borderWidth: 1, borderColor: `${tint}A6` }}>
            {w > 46 ? <Text numberOfLines={1} style={{ color: color.soft, fontSize: 11, paddingHorizontal: 5 }}>{about.title}</Text> : null}
          </Pressable>;
        })}
        {layout.secondary.map((piece) => bar(piece, false))}
        {layout.primary.map((piece) => bar(piece, true))}
      </View>
      {checkpoints.map((item) => {
        const time = Date.parse(item.completed_at ?? item.created_at);
        return time < from || time > to ? null : <Text key={item.id} accessibilityLabel={`Checkpoint ${item.title}`}
          style={{ position: "absolute", top: 80, left: x(time) - 5, color: item.completed_at ? color.good : color.soft, fontSize: 11 }}>◆</Text>;
      })}
      {nodeId && tree.get(nodeId)?.status === "active" && to > now ? <Pressable
        accessibilityLabel="Long press a future time to schedule it" delayLongPress={450}
        onLongPress={(event) => {
          const quarter = HOUR / 4;
          setPlanAt(new Date(Math.ceil((Math.max(now, from) + event.nativeEvent.locationX / perMs) / quarter) * quarter));
        }}
        style={{ position: "absolute", top: 22, bottom: 0, left: x(Math.max(now, from)), width: x(to) - x(Math.max(now, from)) }} /> : null}
      {plans.filter((plan) => plan.row < 3).map((plan) => {
        const overdue = plan.item.status !== "completed" && plan.end < now;
        const w = Math.max(plan.item.deadline ? 8 : 4, x(plan.end) - x(plan.start));
        return <Pressable key={plan.key} accessibilityRole="button" accessibilityLabel={`Planned ${plan.item.title}, ${when(plan.item.at, plan.item.allDay)}`}
          onPress={() => setDetail({ kind: "plan", item: plan.item })} hitSlop={6}
          style={{ position: "absolute", top: 96 + plan.row * 24, left: x(plan.start), width: plan.item.deadline ? Math.max(w, 70) : w, height: 20, borderRadius: 4,
            borderWidth: 1, borderStyle: plan.item.allDay || plan.item.period ? "dashed" : "solid",
            borderColor: overdue ? color.danger : plan.item.status === "completed" ? color.good : color.accent, justifyContent: "center", paddingHorizontal: 4, overflow: "hidden" }}>
          <Text numberOfLines={1} style={{ color: overdue ? color.danger : color.soft, fontSize: 10 }}>{plan.item.deadline ? "⚑ " : ""}{plan.item.title}</Text>
        </Pressable>;
      })}
      {now >= from && now <= to ? <View pointerEvents="none" style={{ position: "absolute", left: x(now) - 1, top: 16, bottom: 0, width: 2, backgroundColor: color.text }}>
        {/* A set width: left to the 2px line, the badge collapses into a stray sliver beside it. */}
        <Text numberOfLines={1} style={{ position: "absolute", top: -16, left: -14, width: 30, textAlign: "center", color: color.bg, backgroundColor: color.text, fontSize: 9, fontWeight: "800", borderRadius: 3 }}>NOW</Text>
      </View> : null}
    </View>
  );

  return (
    <View style={{ gap: 8 }}>
      {compact ? null : <>
        {/* Where in time, then how much of it. */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Earlier" onPress={() => setChosen(stepAnchor(zoom, anchor, -1))} style={pressed(ui.chip)}><Text style={ui.link}>‹</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Go to date" onPress={() => setPicking(true)} style={pressed({ flex: 1, alignItems: "center", paddingVertical: 8 })}>
            <Text style={[ui.title, { fontSize: 14 }]}>{new Date(anchor).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}{zoom === "hours" ? `, ${new Date(anchor).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""} ▾</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Later" onPress={() => setChosen(stepAnchor(zoom, anchor, 1))} style={pressed(ui.chip)}><Text style={ui.link}>›</Text></Pressable>
          <Chip label="Now" onPress={goNow} />
        </View>
        <View style={{ flexDirection: "row", backgroundColor: color.card, borderRadius: 10, padding: 3 }}>
          {(Object.keys(ZOOMS) as Zoom[]).map((key) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: zoom === key }}
            onPress={() => setZoom(key)} style={{ flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 8, backgroundColor: zoom === key ? color.raised : "transparent" }}>
            <Text style={{ color: zoom === key ? color.accent : color.muted, fontSize: 12, fontWeight: "600" }}>{ZOOMS[key].label}</Text>
          </Pressable>)}
        </View>
      </>}
      <ScrollView key={`${zoom}:${chosen}`} ref={scroller} horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}
        onContentSizeChange={centre} style={{ backgroundColor: color.card, borderRadius: 10 }}>
        {axis}
      </ScrollView>
      <Text style={ui.muted}>
        <Text style={{ color: color.soft }}>■ Focus  ▢ Background  </Text>
        <Text style={{ color: t("#B89AA0") }}>■ Unaccounted  </Text><Text style={{ color: color.soft }}>▢ Planned</Text>
      </Text>

      {compact ? null : <Unscheduled tree={tree} cards={unscheduled} onSaved={() => void reload()} />}

      <Sheet visible={detail !== null} title={detail?.kind === "session" ? describe(tree, detail.session.nodeId, detail.session.title).title : detail?.kind === "plan" ? detail.item.title : "Unaccounted time"} onClose={() => setDetail(null)}>
        {detail?.kind === "session" ? <>
          <Text style={ui.muted}>{describe(tree, detail.session.nodeId, detail.session.title).path}</Text>
          <Row title={detail.piece.mode === "focus" ? "Focus" : "Background"} meta={`${when(new Date(detail.piece.start))} to ${when(new Date(detail.piece.end))} · ${length(detail.piece.end - detail.piece.start)}`} />
          <Text style={ui.text}>Session {detail.session.status}, started {when(detail.session.startedAt)}{detail.session.endedAt ? `, ended ${when(detail.session.endedAt)}` : ""} · {detail.session.segments.length} segment{detail.session.segments.length === 1 ? "" : "s"}</Text>
          {corrections.some((item) => item.session_id === detail.session.id)
            ? corrections.filter((item) => item.session_id === detail.session.id).map((item) =>
              <Text key={item.corrected_at} style={ui.muted}>Corrected {when(item.corrected_at)}: {item.reason}</Text>)
            : <Text style={ui.muted}>Source: recorded by the timer, not edited.</Text>}
          {detail.session.nodeId && !describe(tree, detail.session.nodeId, "").removed ? <Button label="Open" onPress={() => { const id = detail.session.nodeId!; setDetail(null); router.push(`/node/${id}`); }} /> : null}
          <Button subtle label="Edit times" onPress={() => { setCorrecting(detail.session); setDetail(null); }} />
        </> : detail?.kind === "plan" ? <>
          <Text style={ui.text}>{detail.item.deadline ? "Deadline " : "Planned for "}{when(detail.item.at, detail.item.allDay)}{detail.item.end ? ` to ${when(detail.item.end, detail.item.allDay)}` : ""}{detail.item.repeats ? " · repeats" : ""} · {detail.item.status}</Text>
          {(() => {
            const within = subtree(tree, detail.item.nodeId);
            const actual = planActual(detail.item, sessions.filter((session) => session.nodeId && within.has(session.nodeId)));
            return actual ? <Text style={ui.text}>Actually started {when(actual.startedAt)} ({offBy(actual.startMinutes)}){actual.endedAt
              ? `, ended ${when(actual.endedAt)} (${offBy(actual.endMinutes!)})` : ", still open"}</Text> : null;
          })()}
          <Button label="Open" onPress={() => { const id = detail.item.nodeId; setDetail(null); router.push(`/node/${id}`); }} />
        </> : detail?.kind === "gap" ? <>
          <Text style={ui.text}>{when(new Date(detail.start))} to {when(new Date(detail.end))} · {length(detail.end - detail.start)}</Text>
          <Text style={ui.muted}>Nothing was running. Record what you were doing, or tap the session beside it and move its start or end.</Text>
          <Button label="Record this time" onPress={() => { setRecording({ start: detail.start, end: detail.end }); setDetail(null); }} />
        </> : null}
      </Sheet>
      <Sheet visible={picking} title="Go to date" onClose={() => setPicking(false)}>
        <DateTimeField dateOnly label="DATE" value={new Date(anchor)} onChange={(date) => { setChosen(new Date(date).setHours(12, 0, 0, 0)); setPicking(false); }} />
      </Sheet>
      {planAt && nodeId ? <ScheduleSheet visible nodeId={nodeId} title={tree.get(nodeId)!.title} initialStart={planAt}
        onClose={() => setPlanAt(null)} onSaved={() => void reload()} /> : null}
      <RecordTimeSheet gap={recording} onClose={() => setRecording(null)} onSaved={() => void reload()} />
      <CorrectionSheet session={correcting} onClose={() => setCorrecting(null)} onSaved={() => void reload()} />
    </View>
  );
}
