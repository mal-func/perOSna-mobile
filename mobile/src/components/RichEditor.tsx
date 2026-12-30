import { useRef, useState, type RefObject } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { EnrichedTextInput, type EnrichedTextInputInstance, type OnChangeStateEvent } from "react-native-enriched-html";

import { linkTarget } from "../richText";
import { Button, color, Input, ui } from "./ui";

export type RichEditorRef = RefObject<EnrichedTextInputInstance | null>;

/** The note editor: formatting buttons above a native rich text field. */
export function RichEditor({ editor, initial, placeholder, autoFocus }: {
  editor: RichEditorRef; initial: string; placeholder: string; autoFocus?: boolean;
}) {
  const [state, setState] = useState<OnChangeStateEvent | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const selection = useRef({ start: 0, end: 0, text: "" });
  // Kept from the first render: the field owns the text after that.
  const start = useRef(initial).current;

  const tools = [
    ["H1", "Heading", state?.h1.isActive, () => editor.current?.toggleH1()],
    ["H2", "Subheading", state?.h2.isActive, () => editor.current?.toggleH2()],
    ["B", "Bold", state?.bold.isActive, () => editor.current?.toggleBold()],
    ["I", "Italic", state?.italic.isActive, () => editor.current?.toggleItalic()],
    ["U", "Underline", state?.underline.isActive, () => editor.current?.toggleUnderline()],
    ["•", "Bulleted list", state?.unorderedList.isActive, () => editor.current?.toggleUnorderedList()],
    ["1.", "Numbered list", state?.orderedList.isActive, () => editor.current?.toggleOrderedList()],
    ["☐", "Checklist", state?.checkboxList.isActive, () => editor.current?.toggleCheckboxList(false)],
    ["Link", "Add link", state?.link.isActive, () => setLink(link === null ? "" : null)],
  ] as const;

  const addLink = () => {
    const url = linkTarget(link ?? "");
    if (!url) return;
    const at = selection.current;
    editor.current?.setLink(at.start, at.end, at.text || (link ?? "").trim(), url);
    setLink(null);
  };

  return (
    <View style={{ gap: 6 }}>
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {tools.map(([face, label, active, press]) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
          accessibilityState={{ selected: Boolean(active) }} onPress={press}
          style={{ minWidth: 38, height: 36, paddingHorizontal: 8, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: active ? color.accent : color.raised }}>
          <Text style={{ color: active ? color.onAccent : color.text, fontWeight: face === "I" ? "400" : "700", fontStyle: face === "I" ? "italic" : "normal", textDecorationLine: face === "U" ? "underline" : "none" }}>{face}</Text>
        </Pressable>)}
      </ScrollView>
      {link !== null ? <View style={{ gap: 6 }}>
        <Input value={link} onChangeText={setLink} placeholder="Web address" autoCapitalize="none" keyboardType="url" autoFocus />
        <Text style={ui.muted}>Select words first to turn them into the link.</Text>
        <Button subtle label="Insert link" onPress={addLink} />
      </View> : null}
      <EnrichedTextInput ref={editor} defaultValue={start} placeholder={placeholder} placeholderTextColor={color.muted} autoFocus={autoFocus}
        cursorColor={color.accent} selectionColor={`${color.accent}66`} autoCapitalize="sentences"
        onChangeState={(event) => setState(event.nativeEvent)}
        onChangeSelection={(event) => { selection.current = event.nativeEvent; }}
        htmlStyle={{ a: { color: color.blue }, ul: { bulletColor: color.accent }, ol: { markerColor: color.accent }, ulCheckbox: { boxColor: color.accent } }}
        style={{ minHeight: 120, maxHeight: 260, color: color.text, fontSize: 15, backgroundColor: color.raised, borderRadius: 10, padding: 12 }} />
    </View>
  );
}
