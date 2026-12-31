import { Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { arcPath } from "../charts/ring";
import { color, display, ui } from "./ui";

/**
 * One share of a whole. Above the whole, the ring turns red and a second, outer
 * arc shows the excess; the exact figure is always the text in the middle.
 */
export function Gauge({ share, over, centre, label, tint = color.accent }: {
  /** Part of the whole, 0 and up. Null when there is no whole to compare with. */
  share: number | null;
  over?: boolean; centre: string; label: string; tint?: string;
}) {
  const size = 200;
  const middle = size / 2;
  const radius = middle - 24;
  const main = over ? color.danger : tint;
  const filled = Math.min(1, Math.max(0, share ?? 0));
  const excess = Math.min(1, Math.max(0, (share ?? 0) - 1));
  return (
    <View accessible accessibilityLabel={`${label}: ${centre}${over ? ", over budget" : ""}`} style={{ alignSelf: "center", width: size, height: size }}>
      <Svg width={size} height={size}>
        <Circle cx={middle} cy={middle} r={radius} stroke={over ? `${color.danger}55` : color.raised} strokeWidth={20} fill="none" />
        {filled >= 1 ? <Circle cx={middle} cy={middle} r={radius} stroke={main} strokeWidth={20} fill="none" />
          : filled > 0 ? <Path d={arcPath(middle, radius, 0, filled)} stroke={main} strokeWidth={20} fill="none" /> : null}
        {excess >= 1 ? <Circle cx={middle} cy={middle} r={radius + 17} stroke={color.danger} strokeWidth={6} fill="none" />
          : excess > 0 ? <Path d={arcPath(middle, radius + 17, 0, excess)} stroke={color.danger} strokeWidth={6} fill="none" /> : null}
      </Svg>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 42, right: 42, alignItems: "center", justifyContent: "center" }}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: over ? color.danger : color.text, fontFamily: display, fontSize: 26 }}>{centre}</Text>
        <Text style={[ui.muted, { textAlign: "center" }]}>{label}</Text>
      </View>
    </View>
  );
}

/** A label and its exact value, so no figure lives only in a ring. */
export const Figure = ({ label, value, warn }: { label: string; value: string; warn?: boolean }) => (
  <View style={{ flexDirection: "row", gap: 10 }}>
    <Text style={[ui.muted, { flex: 1 }]}>{label}</Text>
    <Text style={[ui.text, { color: warn ? color.danger : color.text }]}>{value}</Text>
  </View>
);
