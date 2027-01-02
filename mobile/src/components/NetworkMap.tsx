import { t } from "../theme";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Text, useWindowDimensions, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import Svg, { Circle, G, Line, Text as SvgText } from "react-native-svg";

import { loadTree, sharedRelations } from "../db/views";
import { colourOf } from "../colours";
import { clusterLayout, visible, type MapInput } from "../graph/layout";
import { scopedLayout, scopeOf } from "../graph/scope";
import { Bloom } from "./motion";
import { Chip, color, ui, useData } from "./ui";

const LEVEL = { life_area: 0, activity: 1, action: 2 } as const;
const DOT = [22, 14, 9] as const;
const HEIGHT = 440;
/** One colour per domain on the whole map; inside a domain, one per activity. */
const PALETTE = ["#4C9BE8", "#E8734C", "#4CC38A", "#B57EDC", "#D4A5E8", "#3CBFC4", "#E5678F", "#93B84B", "#7C83F2", "#9AA7B8", "#5FA8A0", "#D96C6C"];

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
  const maxZoom = useRef(4);
  const [actions, setActions] = useState(true);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const current = useRef(view);
  current.current = view;
  const gesture = useRef({ x: 0, y: 0, zoom: 1, distance: 0 });

  const { data, error } = useData(async () => {
    const tree = await loadTree(db);
    return {
      tree,
      // Colours follow the order of creation, so they stay put as things are added.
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
        else setView({ ...current.current, zoom: Math.min(maxZoom.current, Math.max(0.5, gesture.current.zoom * (distance / gesture.current.distance))) });
      } else if (!gesture.current.distance) {
        setView({ zoom: current.current.zoom, x: gesture.current.x + state.dx, y: gesture.current.y + state.dy });
      }
    },
  }));

  // Laying out thousands of items is work, so it is done only when they change, not on every drag.
  const known = useMemo(() => new Map<string, MapInput>((data ? [...data.tree.values()] : []).flatMap((node) => {
    const level = LEVEL[node.type as keyof typeof LEVEL];
    return node.status !== "active" || level === undefined || (level === 2 && !actions) ? [] : [[node.id, { id: node.id, parentId: node.parentId, level }] as const];
  })), [data?.tree, actions]);
  const scope = scoped && data ? scopeOf(known, selected) : null;
  const outward = scope ? data!.shared : null;
  const { placed, extent } = useMemo(() => scope
    ? scopedLayout(known, [...data!.links, ...(outward ?? []).map((item) => ({ source_id: selected!, target_id: item.id }))], scope)
    : clusterLayout([...known.values()]), [known, scope, outward]);
  useEffect(() => { setView({ x: 0, y: 0, zoom: 1 }); }, [scope]);
  const fit = Math.min(width, HEIGHT) / (2 * extent + 90);
  const scale = fit * view.zoom;
  // A big map can be entered far enough to read single actions.
  const furthest = Math.max(4, 1.6 / fit);
  maxZoom.current = furthest;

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
  // Whole map: everything wears its domain's colour. Inside one: each activity its own.
  const groupLevel = !scope ? 0 : known.get(scope)?.level === 0 ? 1 : 2;
  const groups = [...known.values()].filter((node) => node.level === Math.min(groupLevel, 1))
    .sort((a, b) => data.tree.get(a.id)!.createdAt.localeCompare(data.tree.get(b.id)!.createdAt) || a.id.localeCompare(b.id));
  const colours = new Map(groups.map((node, index) => [node.id, data.tree.get(node.id)!.accent ?? PALETTE[index % PALETTE.length]!]));
  const tint = (id: string): string => {
    for (let node = data.tree.get(id); node; node = node.parentId ? data.tree.get(node.parentId) : undefined) {
      const found = colours.get(node.id);
      if (found) return found;
    }
    return colourOf(data.tree, id) ?? color.muted;
  };
  const half = { x: width / 2 / scale, y: HEIGHT / 2 / scale };
  const centre = { x: -view.x / scale, y: -view.y / scale };
  const drawn = visible(placed, { left: centre.x - half.x, right: centre.x + half.x, top: centre.y - half.y, bottom: centre.y + half.y }, scale);
  const shown = new Set(drawn.nodes.map((node) => node.id));
  /** A link to something folded away ends at the blob holding it. */
  const stand = (id: string): string => {
    let node = placed.get(id);
    while (node && !shown.has(node.id)) node = node.parentId ? placed.get(node.parentId) : undefined;
    return node?.id ?? id;
  };
  let labels = 0;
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
        style={{ height: HEIGHT, borderRadius: 18, overflow: "hidden", backgroundColor: t("#0B0E12"), borderWidth: 1, borderColor: color.line }}>
        <Bloom replay={`${actions}:${scope}`}>
          <Svg width={width} height={HEIGHT}>
            <G transform={`translate(${width / 2 + view.x} ${HEIGHT / 2 + view.y}) scale(${scale})`}>
              {drawn.nodes.map((node) => node.level < 2 && node.r * scale > 14
                ? <Circle key={`c:${node.id}`} cx={node.x} cy={node.y} r={node.r} fill={tint(node.id)} opacity={node.level === 0 ? 0.1 : 0.12} /> : null)}
              {drawn.nodes.map((node) => node.parentId && shown.has(node.parentId) ? line(`h:${node.id}`, node.parentId, node.id, tint(node.id), 1.2, 0.35) : null)}
              {data.links.map((link) => placed.has(link.source_id) && placed.has(link.target_id) && stand(link.source_id) !== stand(link.target_id)
                ? line(`l:${link.id}`, stand(link.source_id), stand(link.target_id), t("#ECEFF3"),
                  selected && (link.source_id === selected || link.target_id === selected) ? 2.8 : 1.6, 0.8) : null)}
              {selected && placed.has(selected) ? data.shared.slice(0, 80).map((item) => line(`s:${item.id}`, stand(selected), stand(item.id), color.accent, 2, 0.9, "6 5")) : null}
              {drawn.nodes.map((node) => {
                const on = node.id === selected;
                const title = data.tree.get(node.id)!.title;
                const folded = drawn.folded.has(node.id);
                // A folded cluster is one blob as big as what it holds.
                const radius = folded ? Math.max(node.r * 0.6, 6 / scale) : Math.max(Math.min(DOT[node.level], node.r), (node.level === 0 ? 7 : 3) / scale);
                const roomy = node.level === 0 ? node.r * scale > 20 : node.r * scale > (node.level === 1 ? 34 : 26) || scale > 0.72;
                const labelled = (on || near.has(node.id) || roomy) && labels < 60;
                if (labelled) labels += 1;
                return <G key={node.id}>
                  {on ? <Circle cx={node.x} cy={node.y} r={radius + 9 / scale} fill={tint(node.id)} opacity={0.3} /> : null}
                  <Circle cx={node.x} cy={node.y} r={radius} fill={tint(node.id)} fillOpacity={folded ? 0.75 : 1}
                    stroke={on ? t("#FFFFFF") : t("#0B0E12")} strokeWidth={(on ? 2.5 : 1) / scale} />
                  {/* A wider unseen target, so small dots are easy to hit. */}
                  <Circle cx={node.x} cy={node.y} r={Math.max(radius, (node.level === 2 ? 12 : 20) / scale)} fill="transparent" onPress={() => onSelect(node.id)} />
                  {labelled ? <SvgText x={node.x} y={node.y + radius + 13 / scale} textAnchor="middle"
                    fill={on ? t("#FFFFFF") : t("#B9C0CA")} fontSize={(node.level === 0 ? 12 : 10) / scale} fontWeight={node.level === 0 || on ? "700" : "400"}>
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
        <Chip label="+" onPress={() => setView({ ...view, x: view.x * 1.35, y: view.y * 1.35, zoom: Math.min(furthest, view.zoom * 1.35) })} />
        <Chip label="Recentre" onPress={() => setView({ x: 0, y: 0, zoom: 1 })} />
        <Chip label="Actions" selected={actions} onPress={() => setActions(!actions)} />
      </View>
      <Text style={ui.muted}>Each domain has its own colour; open one to colour its activities. Drag to move, pinch to zoom, tap a dot. Solid lines are your links; dashed lines come from shared people, items or resources.</Text>
    </View>
  );
}
