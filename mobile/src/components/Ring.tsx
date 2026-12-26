import { Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { arcPath, arcs } from "../charts/ring";
import { Bloom } from "./motion";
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
  return (
    <View style={{ alignSelf: "center", width: size, height: size }}>
      <Bloom replay={slices.map((slice) => slice.id).join()}>
        <Svg width={size} height={size}>
          <Circle cx={centre} cy={centre} r={radius} stroke={color.raised} strokeWidth={28} fill="none" />
          {arcs(slices).map((arc) => {
            const slice = slices.find((item) => item.id === arc.id)!;
            const on = selected === arc.id;
            return <Path key={arc.id} d={arcPath(centre, radius, arc.start + 0.003, arc.end - 0.003)} fill="none" stroke={slice.color}
              strokeWidth={on ? 42 : 28} opacity={selected && !on ? 0.4 : 1} onPress={() => onSelect(on ? null : arc.id)} />;
          })}
        </Svg>
      </Bloom>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 46, right: 46, alignItems: "center", justifyContent: "center" }}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: color.text, fontFamily: display, fontSize: 26, fontWeight: "700" }}>{format(chosen?.value ?? total)}</Text>
        <Text numberOfLines={2} style={[ui.muted, { textAlign: "center" }]}>{chosen?.title ?? totalLabel}</Text>
      </View>
    </View>
  );
}
