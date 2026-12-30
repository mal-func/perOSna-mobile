import { Linking, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { linkTarget, parseRich, type Block } from "../richText";
import { color, ui } from "./ui";

const size: Partial<Record<Block["type"], number>> = { h1: 22, h2: 19, h3: 16 };

const content = (block: Block) => block.runs.map((run, index) => {
  const target = run.href ? linkTarget(run.href) : null;
  return <Text key={index} onPress={target ? () => void Linking.openURL(target).catch(() => undefined) : undefined}
    style={{
      fontWeight: run.bold ? "700" : undefined, fontStyle: run.italic ? "italic" : undefined,
      color: target ? color.blue : undefined, textDecorationLine: run.underline || target ? "underline" : undefined,
    }}>{run.text}</Text>;
});

/** A formatted note as read. Checklist items can be ticked in place when `onToggle` is given. */
export function RichText({ html, onToggle }: { html: string; onToggle?: (index: number) => void }) {
  return (
    <View style={{ gap: 4 }}>
      {parseRich(html).map((block, key) => {
        const style = [ui.text, { color: color.text }, size[block.type] ? { fontSize: size[block.type], fontWeight: "700" as const, lineHeight: size[block.type]! * 1.35 } : null];
        if (block.type === "check") {
          const label = block.runs.map((run) => run.text).join("");
          return <View key={key} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
            <Pressable accessibilityRole="checkbox" accessibilityLabel={label || "Checklist item"} accessibilityState={{ checked: Boolean(block.checked), disabled: !onToggle }}
              hitSlop={10} disabled={!onToggle} onPress={() => onToggle?.(block.index!)}>
              <Ionicons name={block.checked ? "checkbox" : "square-outline"} size={20} color={color.accent} />
            </Pressable>
            <Text style={[style, { flex: 1 }, block.checked ? { textDecorationLine: "line-through", color: color.muted } : null]}>{content(block)}</Text>
          </View>;
        }
        if (block.type === "ul" || block.type === "ol") {
          return <View key={key} style={{ flexDirection: "row", gap: 8 }}>
            <Text style={[style, { minWidth: 18 }]}>{block.type === "ul" ? "•" : `${block.number}.`}</Text>
            <Text style={[style, { flex: 1 }]}>{content(block)}</Text>
          </View>;
        }
        return <Text key={key} style={style}>{block.runs.length ? content(block) : " "}</Text>;
      })}
    </View>
  );
}
