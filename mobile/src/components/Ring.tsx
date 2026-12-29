import { Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { arcPath, arcs } from "../charts/ring";
import { CountUp, useSweep } from "./motion";
import { color, display, ui } from "./ui";

export interface Slice { id: string; title: string; value: number; color: string; }

/** A ring whose parts can be tapped; the middle names the chosen one. */
export function Ring({ slices, selected, onSelect, format, total, totalLabel, size = 230 }: {
  slices: Slice[]; selected: string | null; onSelect: (id: string | null) => void; format: (value: number) => string;
  total: number; totalLabel: string; size?: number;
}) {
  const centre = size / 2;
  const radius = centre - 24;
  const chosen = slices.find((slice) => slice.id === selected);
  // The ring draws itself round whenever its parts change.
  const sweep = useSweep(slices.map((slice) => slice.id).join());
  return (
    <View style={{ alignSelf: "center", width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle cx={centre} cy={centre} r={radius} stroke={color.raised} strokeWidth={28} fill="none" />
          {arcs(slices).map((arc) => {
            const slice = slices.find((item) => item.id === arc.id)!;
            const on = selected === arc.id;
            const from = arc.start * sweep + 0.003;
            return <Path key={arc.id} d={arcPath(centre, radius, from, Math.max(from + 0.001, arc.end * sweep - 0.003))} fill="none" stroke={slice.color}
              strokeWidth={on ? 42 : 28} opacity={selected && !on ? 0.4 : 1} onPress={() => onSelect(on ? null : arc.id)} />;
          })}
        </Svg>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 46, right: 46, alignItems: "center", justifyContent: "center" }}>
        <CountUp numberOfLines={1} value={chosen?.value ?? total} format={format} style={{ color: color.text, fontFamily: display, fontSize: 26 }} />
        <Text numberOfLines={2} style={[ui.muted, { textAlign: "center" }]}>{chosen?.title ?? totalLabel}</Text>
      </View>
    </View>
  );
}
