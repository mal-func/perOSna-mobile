import { Pressable, StyleSheet, Text } from "react-native";

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: Boolean(selected) }} onPress={onPress}
      style={[ui.chip, selected && ui.chipOn]}>
      <Text style={[ui.chipText, selected && ui.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export const ui = StyleSheet.create({
  card: { backgroundColor: "#242329", borderRadius: 13, padding: 14, gap: 8, borderWidth: 1, borderColor: "#4A4238" },
  title: { color: "#EAE5DC", fontSize: 14, fontWeight: "700" },
  label: { color: "#A7A1A9", fontSize: 10, letterSpacing: 1, fontWeight: "700" },
  text: { color: "#C0BBC2", fontSize: 12, lineHeight: 18 },
  muted: { color: "#85828B", fontSize: 11, lineHeight: 16 },
  error: { color: "#E7A19A", fontSize: 11 },
  success: { color: "#9EC6A7", fontSize: 11 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 7, alignItems: "center" },
  input: { color: "#F4F1EA", backgroundColor: "#17161B", borderColor: "#3A3841", borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 12 },
  chip: { borderWidth: 1, borderColor: "#514B40", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 8, backgroundColor: "#302F36" },
  chipOn: { backgroundColor: "#4A3E2D", borderColor: "#D9B77E" },
  chipText: { color: "#D9B77E", fontSize: 11 },
  chipTextOn: { color: "#F0D4A5", fontWeight: "700" },
});
