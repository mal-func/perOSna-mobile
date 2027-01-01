import { t } from "../theme";
import { useEffect, useRef, useState } from "react";
import { PanResponder, Text, useWindowDimensions, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import Svg, { Circle, G, Line, Text as SvgText } from "react-native-svg";

import { loadTree, sharedRelations } from "../db/views";
import { colourOf } from "../colours";
import { radialLayout, type MapInput } from "../graph/layout";
import { scopedLayout, scopeOf } from "../graph/scope";
import { Bloom } from "./motion";
import { AREA_ACCENTS, Chip, color, ui, useData } from "./ui";

const LEVEL = { life_area: 0, activity: 1, action: 2 } as const;
const DOT = [22, 14, 9] as const;
const HEIGHT = 440;

/**
 * Everything at once. Drag to move, pinch or use the buttons to zoom, tap a dot
 * to choose it. Solid lines are links the user made; dashed ones follow from
 * shared people, items or resources around the chosen dot.
 */
export function NetworkMap({ selected, scoped, onSelect, refreshKey, onTouch }: {
  selected: string | null; /** Show only what belongs to the chosen item. */ scoped: boolean; onSelect: (id: string) => void; refreshKey: unknown;
  /** True while a finger is on the map, so the page can hold still. */
  onTouch: (touching: boolean) => void;
}) {
  const db = useSQLiteContext();
  const width = useWindowDimensions().width - 50;
  const [actions, setActions] = useState(true);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const current = useRef(view);
  current.current = view;
  const gesture = useRef({ x: 0, y: 0, zoom: 1, distance: 0 });

  const { data, error } = useData(async () => {
    const tree = await loadTree(db);
    return {
      tree,
      links: await db.getAllAsync<{ id: string; source_id: string; target_id: string }>(
        "SELECT id, source_id, target_id FROM memory_relationships WHERE relationship_type NOT IN ('contains', 'part of')"),
      shared: selected ? await sharedRelations(db, tree, selected) : [],
    };
  }, [db, selected, refreshKey]);

  const [responder] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (event, state) => event.nativeEvent.touches.length > 1 || Math.abs(state.dx) + Math.abs(state.dy) > 6,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { gesture.current = { ...current.current, distance: 0 }; },
    onPanResponderMove: (event, state) => {
      const touches = event.nativeEvent.touches;
      if (touches.length > 1) {
        const distance = Math.hypot(touches[0]!.pageX - touches[1]!.pageX, touches[0]!.pageY - touches[1]!.pageY);
        if (!gesture.current.distance) gesture.current = { ...current.current, distance };
        else setView({ ...current.current, zoom: Math.min(4, Math.max(0.5, gesture.current.zoom * (distance / gesture.current.distance))) });
      } else if (!gesture.current.distance) {
        setView({ zoom: current.current.zoom, x: gesture.current.x + state.dx, y: gesture.current.y + state.dy });
      }
    },
  }));

  const nodes: MapInput[] = data ? [...data.tree.values()].flatMap((node) => {
    const level = LEVEL[node.type as keyof typeof LEVEL];
    return node.status !== "active" || level === undefined || (level === 2 && !actions) ? [] : [{ id: node.id, parentId: node.parentId, level }];
  }) : [];
  const known = new Map(nodes.map((node) => [node.id, node]));
  const scope = scoped && data ? scopeOf(known, selected) : null;
  const { placed, extent } = scope
    ? scopedLayout(known, [...data!.links, ...data!.shared.map((item) => ({ source_id: selected!, target_id: item.id }))], scope)
    : radialLayout(nodes);
  useEffect(() => { setView({ x: 0, y: 0, zoom: 1 }); }, [scope]);
  const fit = Math.min(width, HEIGHT) / (2 * extent + 90);
  const scale = fit * view.zoom;

  // Choosing a dot from elsewhere on the page brings it to the middle.
  const chosen = selected ? placed.get(selected) : undefined;
  const picked = useRef<string | null>(null);
  useEffect(() => {
    if (!chosen || picked.current === chosen.id) return;
    const first = picked.current === null;
    picked.current = chosen.id;
    if (!first && !scope) setView((value) => ({ ...value, x: -chosen.x * fit * value.zoom, y: -chosen.y * fit * value.zoom }));
  }, [chosen, fit]);

  if (!data) return <Text style={ui.muted}>{error ?? "Drawing the map…"}</Text>;
  const areas = [...known.values()].filter((node) => node.level === 0);
  const tint = (id: string) => {
    const area = data.tree.get(id)?.type === "life_area" ? areas.findIndex((node) => node.id === id) : -1;
    return colourOf(data.tree, id) ?? AREA_ACCENTS[Math.max(0, area) % AREA_ACCENTS.length]!;
  };
  const near = new Set(selected ? [selected, ...data.links.flatMap((link) => link.source_id === selected ? [link.target_id] : link.target_id === selected ? [link.source_id] : []),
    ...data.shared.map((item) => item.id), ...[...placed.values()].filter((node) => node.parentId === selected).map((node) => node.id)] : []);
  const line = (key: string, from: string, to: string, stroke: string, width_: number, opacity: number, dash?: string) => {
    const a = placed.get(from);
    const b = placed.get(to);
    return a && b ? <Line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={width_ / scale} strokeOpacity={opacity}
      strokeDasharray={dash ? dash.split(" ").map((part) => Number(part) / scale) : undefined} /> : null;
  };

  return (
    <View style={{ gap: 8 }}>
      <View {...responder.panHandlers} onTouchStart={() => onTouch(true)} onTouchEnd={() => onTouch(false)} onTouchCancel={() => onTouch(false)}
        style={{ height: HEIGHT, borderRadius: 18, overflow: "hidden", backgroundColor: t("#0C121A"), borderWidth: 1, borderColor: color.line }}>
        <Bloom replay={`${actions}:${scope}`}>
          <Svg width={width} height={HEIGHT}>
            <G transform={`translate(${width / 2 + view.x} ${HEIGHT / 2 + view.y}) scale(${scale})`}>
              {[...placed.values()].map((node) => node.parentId ? line(`h:${node.id}`, node.parentId, node.id, tint(node.id), 1.4, 0.35) : null)}
              {data.links.map((link) => line(`l:${link.id}`, link.source_id, link.target_id, t("#F0E5D2"),
                selected && (link.source_id === selected || link.target_id === selected) ? 2.8 : 1.6, 0.8))}
              {selected ? data.shared.map((item) => line(`s:${item.id}`, selected, item.id, color.accent, 2, 0.9, "6 5")) : null}
              {[...placed.values()].map((node) => {
                const on = node.id === selected;
                const title = data.tree.get(node.id)!.title;
                const labelled = scope !== null || node.level === 0 || on || near.has(node.id) || scale * RADII_GAP > 46;
                return <G key={node.id}>
                  {on ? <Circle cx={node.x} cy={node.y} r={(DOT[node.level] * fit + 9) / fit} fill={tint(node.id)} opacity={0.25} /> : null}
                  <Circle cx={node.x} cy={node.y} r={Math.max(DOT[node.level], 6 / scale)} fill={tint(node.id)}
                    stroke={on ? t("#FFF8EC") : t("#0C121A")} strokeWidth={(on ? 2.5 : 1.5) / scale} />
                  {/* A wider unseen target, so small dots are easy to hit. */}
                  <Circle cx={node.x} cy={node.y} r={20 / scale} fill="transparent" onPress={() => onSelect(node.id)} />
                  {labelled ? <SvgText x={node.x} y={node.y + Math.max(DOT[node.level], 6 / scale) + 13 / scale} textAnchor="middle"
                    fill={on ? t("#FFF8EC") : t("#B8B5AA")} fontSize={(node.level === 0 ? 12 : 10) / scale} fontWeight={node.level === 0 || on ? "700" : "400"}>
                    {title.length > 18 ? `${title.slice(0, 17)}…` : title}
                  </SvgText> : null}
                </G>;
              })}
            </G>
          </Svg>
        </Bloom>
      </View>
      <View style={ui.row}>
        <Chip label="−" onPress={() => setView({ ...view, x: view.x / 1.35, y: view.y / 1.35, zoom: Math.max(0.5, view.zoom / 1.35) })} />
        <Chip label="+" onPress={() => setView({ ...view, x: view.x * 1.35, y: view.y * 1.35, zoom: Math.min(4, view.zoom * 1.35) })} />
        <Chip label="Recentre" onPress={() => setView({ x: 0, y: 0, zoom: 1 })} />
        <Chip label="Actions" selected={actions} onPress={() => setActions(!actions)} />
      </View>
      <Text style={ui.muted}>Drag to move, pinch to zoom, tap a dot. Solid lines are your links; dashed lines come from shared people, items or resources.</Text>
    </View>
  );
}

/** Spacing between neighbouring dots in map units, for deciding when names fit. */
const RADII_GAP = 64;
