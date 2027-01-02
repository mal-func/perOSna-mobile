import { t } from "../theme";
import { AREA_ACCENTS } from "../colours";
import { Children, isValidElement, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";

import { Appear, glide, pressed, Rise } from "./motion";
import { useSystemBottom } from "./TabBar";
import { notifyChanged, onChanged } from "../changes";

/** Display face for headings; controls and dense text stay in the system sans. */
export const display = "PerosnaDisplay";

/** Accents a domain can take. Colour is always paired with its name. */
export { AREA_ACCENTS };

export const color = {
  bg: t("#0F1216"), card: t("#171B21"), raised: t("#1F252D"), line: t("#2C343E"), text: t("#ECEFF3"),
  soft: t("#B9C0CA"), muted: t("#8B95A3"), accent: t("#7C9CFF"), onAccent: t("#0F1216"), danger: t("#E5706B"), good: t("#5FBF8F"), blue: t("#4DB6AC"),
};

export { notifyChanged, onChanged };

/** Loads on every focus and after any change; `reload` to ask again. */
export function useData<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    try {
      setData(await load());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this.");
    }
  }, deps);
  useFocusEffect(useCallback(() => { setError(null); void reload(); }, [reload]));
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    const listener = () => void latest.current();
    return onChanged(listener);
  }, []);
  /** Runs a change, reports its error, then reloads. */
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await work();
      setError(null);
      notifyChanged();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
      return false;
    }
  };
  return { data, error, reload, act };
}

/** A scrolling page that stays above the keyboard and clear of system bars. */
export function Screen({ title, eyebrow, accent = color.muted, subtitle, back, right, children, floating, still }: {
  title?: string; eyebrow?: string; accent?: string; subtitle?: string; back?: () => void; right?: ReactNode; children: ReactNode; floating?: ReactNode; /** Holds the page still while something inside is dragged. */ still?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: color.bg }}>
      <ScrollView scrollEnabled={!still} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, paddingBottom: floating ? 112 : insets.bottom + 40, gap: 18 }}>
        {back ? <Pressable accessibilityRole="button" hitSlop={10} onPress={back}><Text style={ui.link}>‹ Back</Text></Pressable> : null}
        {title ? <View style={ui.header}>
          <View style={{ flex: 1, gap: 2 }}>
            {eyebrow ? <View style={ui.header}><View style={{ width: 10, height: 10, backgroundColor: accent, transform: [{ rotate: "45deg" }] }} />
              <Text style={[ui.label, { color: accent }]}>{eyebrow}</Text></View> : null}
            <Text style={ui.heading}>{title}</Text>
            {subtitle ? <Text style={ui.muted}>{subtitle}</Text> : null}
          </View>
          {right}
        </View> : null}
        {Children.toArray(children).map((child, index) =>
          <Appear key={isValidElement(child) && child.key !== null ? child.key : index} index={index} style={{ gap: 12 }}>{child}</Appear>)}
      </ScrollView>
      {floating}
    </KeyboardAvoidingView>
  );
}

/** `fixed` leaves scrolling to the content, for long lists that scroll on their own. */
export function Sheet({ visible, title, onClose, fixed, action, children }: {
  visible: boolean; title: string; onClose: () => void; fixed?: boolean;
  /** A button that stays in view above the keyboard however far the sheet is scrolled. */
  action?: { label: string; onPress: () => void; disabled?: boolean }; children: ReactNode;
}) {
  const bottom = useSystemBottom();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={ui.backdrop}>
        <Pressable style={{ flex: 1 }} accessibilityLabel="Close" onPress={onClose} />
        <Rise style={[ui.sheet, { paddingBottom: bottom + 14, maxHeight: "85%" }]}>
          <View style={ui.header}>
            <Text style={[ui.title, { flex: 1, fontSize: 17 }]}>{title}</Text>
            <Pressable accessibilityRole="button" hitSlop={12} onPress={onClose}><Text style={ui.link}>Close</Text></Pressable>
            {action ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: action.disabled }} disabled={action.disabled} onPress={action.onPress}
              style={pressed([ui.button, { minHeight: 40, paddingVertical: 8, marginLeft: 14, opacity: action.disabled ? 0.5 : 1 }])}>
              <Text style={ui.buttonText}>{action.label}</Text></Pressable> : null}
          </View>
          {fixed ? <View style={{ flexShrink: 1, gap: 10 }}>{children}</View>
            : <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>{children}</ScrollView>}
        </Rise>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Card({ title, children, onPress }: { title?: string; children?: ReactNode; onPress?: () => void }) {
  const body = <>{title ? <Text style={ui.title}>{title}</Text> : null}{children}</>;
  return onPress
    ? <Pressable accessibilityRole="button" onPress={onPress} style={pressed(ui.card)}>{body}</Pressable>
    : <View style={ui.card}>{body}</View>;
}

/** `urgent` is for what needs the user now; nothing else takes the warning colour. */
export const Section = ({ title, link, onLink, urgent }: { title: string; link?: string; onLink?: () => void; urgent?: boolean }) => (
  <View style={[ui.header, { marginTop: 10, borderTopWidth: 1, borderTopColor: color.line, paddingTop: 14 }]}>
    <Text style={[ui.title, { flex: 1, fontSize: 18, fontFamily: display, fontWeight: "normal" }, urgent && { color: color.danger }]}>{title}</Text>
    {link ? <Pressable accessibilityRole="button" hitSlop={10} onPress={onLink}><Text style={ui.link}>{link}</Text></Pressable> : null}
  </View>
);

export function Row({ title, meta, lead, right, onPress }: { title: string; meta?: string | null; lead?: ReactNode; right?: ReactNode; onPress?: () => void }) {
  return (
    <Pressable accessibilityRole={onPress ? "button" : undefined} disabled={!onPress} onPress={onPress} style={pressed(ui.item)}>
      {lead}
      <View style={{ flex: 1 }}>
        <Text style={ui.itemTitle}>{title}</Text>
        {meta ? <Text style={ui.muted}>{meta}</Text> : null}
      </View>
      {right ?? (onPress ? <Text style={{ color: color.muted, fontSize: 20 }}>›</Text> : null)}
    </Pressable>
  );
}

export function Button({ label, onPress, subtle, disabled }: { label: string; onPress: () => void; subtle?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={pressed([ui.button, subtle && { backgroundColor: color.raised, borderWidth: 1, borderColor: color.line }, disabled && { opacity: 0.5 }])}>
      <Text style={[ui.buttonText, subtle && { color: color.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: Boolean(selected) }} onPress={() => { glide(); onPress(); }}
      style={pressed([ui.chip, selected && ui.chipOn])}>
      <Text style={[ui.chipText, selected && ui.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export const Input = (props: TextInputProps) => (
  <TextInput placeholderTextColor={color.muted} {...props} style={[ui.input, props.multiline && { minHeight: 80, textAlignVertical: "top" }, props.style]} />
);

/** One line to add something: type and press done, or tap +. */
export function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (value: string) => Promise<boolean> }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    if (await onAdd(value.trim())) setValue("");
    setBusy(false);
  };
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <Input value={value} onChangeText={setValue} placeholder={placeholder} returnKeyType="done" onSubmitEditing={() => void add()} style={{ flex: 1 }} />
      <Pressable accessibilityRole="button" accessibilityLabel={`Add: ${placeholder}`} onPress={() => void add()} style={ui.plus}>
        <Ionicons name="add" size={22} color={color.onAccent} />
      </Pressable>
    </View>
  );
}

/** A date and time chosen with the system pickers, never typed. */
export function DateTimeField({ label, value, onChange, dateOnly, timeOnly }: { label: string; value: Date; onChange: (next: Date) => void; dateOnly?: boolean; timeOnly?: boolean }) {
  const pick = (mode: "date" | "time", current: Date, then?: (next: Date) => void) => DateTimePickerAndroid.open({
    mode, value: current, is24Hour: false,
    onChange: (event, next) => {
      if (event.type !== "set" || !next) return;
      onChange(next);
      then?.(next);
    },
  });
  return (
    <View style={{ gap: 5 }}>
      <Text style={ui.label}>{label}</Text>
      <View style={ui.row}>
        {timeOnly ? null : <Chip label={value.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" })} onPress={() => pick("date", value)} />}
        {dateOnly ? null : <Chip label={value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} onPress={() => pick("time", value)} />}
      </View>
    </View>
  );
}

export function Collapsible({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 9 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { glide(); setOpen(!open); }} style={pressed(ui.item)}>
        <Text style={[ui.itemTitle, { flex: 1 }]}>{title}</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={color.muted} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

export const when = (value: string | Date, allDay = false): string => {
  const date = new Date(value);
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday"
    : date.toLocaleDateString([], { day: "numeric", month: "short" });
  return allDay ? day : `${day}, ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
};

export const ui = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 10 },
  select: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 46, paddingHorizontal: 14, borderRadius: 15, borderWidth: 1, borderColor: color.line, backgroundColor: color.raised },
  heading: { color: color.text, fontSize: 34, lineHeight: 40, fontFamily: display, letterSpacing: -0.7 },
  card: { backgroundColor: color.card, borderRadius: 20, padding: 17, gap: 10, borderWidth: 1, borderColor: color.line },
  title: { color: color.text, fontSize: 16, fontWeight: "700" },
  label: { color: color.muted, fontSize: 10, letterSpacing: 1.35, fontWeight: "800" },
  text: { color: color.soft, fontSize: 14, lineHeight: 20 },
  muted: { color: color.muted, fontSize: 12, lineHeight: 17 },
  link: { color: color.accent, fontSize: 13, fontWeight: "600" },
  error: { color: color.danger, fontSize: 13 },
  success: { color: color.good, fontSize: 13 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  item: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, borderBottomColor: color.line, borderBottomWidth: 1, paddingHorizontal: 2, paddingVertical: 9 },
  itemTitle: { color: color.text, fontSize: 14, fontWeight: "600" },
  input: { color: color.text, backgroundColor: color.raised, borderColor: color.line, borderWidth: 1, borderRadius: 15, paddingHorizontal: 14, minHeight: 48, fontSize: 14 },
  button: { minHeight: 46, borderRadius: 16, backgroundColor: color.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  buttonText: { color: color.onAccent, fontWeight: "700", fontSize: 13 },
  plus: { width: 48, height: 48, borderRadius: 15, backgroundColor: color.accent, alignItems: "center", justifyContent: "center" },
  chip: { borderWidth: 1, borderColor: color.line, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: color.raised },
  chipOn: { backgroundColor: t("#26304D"), borderColor: color.accent },
  chipText: { color: color.soft, fontSize: 12 },
  chipTextOn: { color: color.text, fontWeight: "700" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: color.card, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, gap: 14, borderTopWidth: 1, borderColor: color.line },
});

export interface Option<T> { value: T; label: string; /** A heading the option sits under. */ group?: string; }

/** One line showing the choice; the other options open on tap. */
export function Select<T extends string | number | null>({ label, value, options, onChange }: {
  label: string; value: T; options: ReadonlyArray<Option<T>>; onChange: (next: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // A long list is searched, and only the rows on screen are drawn.
  const long = options.length > 12;
  const term = query.trim().toLocaleLowerCase();
  const found = term ? options.filter((item) => item.label.toLocaleLowerCase().includes(term)) : options;
  const row = (item: Option<T>, index: number) => <View key={String(item.value)}>
    {item.group && item.group !== found[index - 1]?.group ? <Text style={[ui.label, { paddingTop: 10 }]}>{item.group}</Text> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ selected: item.value === value }}
      onPress={() => { setOpen(false); onChange(item.value); }} style={pressed(ui.item)}>
      <Text style={[ui.itemTitle, { flex: 1 }, item.value === value && { color: color.accent }]}>{item.label}</Text>
      {item.value === value ? <Ionicons name="checkmark" size={18} color={color.accent} /> : null}
    </Pressable>
  </View>;
  const current = options.find((item) => item.value === value)?.label ?? "Choose";
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${current}`} onPress={() => { setQuery(""); setOpen(true); }} style={pressed(ui.select)}>
        <Text style={ui.muted}>{label}</Text>
        <Text numberOfLines={1} style={[ui.itemTitle, { flex: 1, textAlign: "right" }]}>{current}</Text>
        <Ionicons name="chevron-down" size={16} color={color.muted} />
      </Pressable>
      <Sheet fixed={long} visible={open} title={label} onClose={() => setOpen(false)}>
        {long ? <>
          <Input value={query} onChangeText={setQuery} placeholder="Search" />
          <FlatList data={found} keyExtractor={(item) => String(item.value)} style={{ flexGrow: 0, flexShrink: 1 }}
            keyboardShouldPersistTaps="handled" initialNumToRender={14} renderItem={({ item, index }) => row(item, index)}
            ListEmptyComponent={<Text style={ui.muted}>Nothing matches.</Text>} />
        </> : <View>{found.map(row)}</View>}
      </Sheet>
    </>
  );
}

export const PERIODS = [["today", "Today", 1], ["week", "7 days", 7], ["month", "30 days", 30], ["all", "All time", 0]] as const;
export type Period = typeof PERIODS[number][0];
/** Local midnight at the start of the period, or null for all time. */
export const periodStart = (period: Period): string | null => {
  const days = PERIODS.find(([key]) => key === period)![2];
  if (!days) return null;
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (days - 1));
  return date.toISOString();
};

export const PeriodSelect = ({ value, onChange }: { value: Period; onChange: (next: Period) => void }) => (
  <Select label="Period" value={value} onChange={onChange} options={PERIODS.map(([key, label]) => ({ value: key, label }))} />
);

/** Horizontal bars with the exact value beside every label. */
export function Bars({ rows, format }: { rows: Array<{ id: string; title: string; value: number; onPress?: () => void }>; format: (value: number) => string }) {
  const peak = Math.max(1, ...rows.map((row) => Math.abs(row.value)));
  return <>{[...rows].sort((a, b) => b.value - a.value).map((row) => (
    <Pressable key={row.id} accessibilityRole={row.onPress ? "button" : undefined} accessibilityLabel={`${row.title}, ${format(row.value)}`}
      disabled={!row.onPress} onPress={row.onPress} style={{ gap: 4, paddingVertical: 4 }}>
      <View style={ui.header}>
        <Text style={[ui.text, { flex: 1 }]}>{row.title}{row.onPress ? " ›" : ""}</Text>
        <Text style={ui.muted}>{format(row.value)}</Text>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: color.raised }}>
        <View style={{ height: 8, borderRadius: 4, width: `${(Math.abs(row.value) / peak) * 100}%`, backgroundColor: color.accent }} />
      </View>
    </Pressable>
  ))}</>;
}
