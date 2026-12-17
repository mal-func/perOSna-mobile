import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { archiveInboxItem, createInboxItem, listInboxItems, processInboxItem } from "../../src/db/repository";

type InboxItem = { id: string; title: string; body: string | null; created_at: string };

export default function InboxScreen() {
  const db = useSQLiteContext();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => setItems(await listInboxItems(db)), [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const capture = async () => {
    try {
      await createInboxItem(db, title, body);
      setTitle("");
      setBody("");
      setMessage("Captured locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not capture item.");
    }
  };

  const process = async (item: InboxItem, nodeType: "note" | "idea" | "task") => {
    try {
      setProcessingId(item.id);
      await processInboxItem(db, item.id, nodeType);
      setMessage(`Moved “${item.title}” to ${nodeType} in Library.`);
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not process inbox item.");
    } finally {
      setProcessingId(null);
    }
  };

  const archive = async (item: InboxItem) => {
    try {
      await archiveInboxItem(db, item.id);
      setMessage("Inbox item archived.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not archive item.");
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>CAPTURE → ORGANIZE</Text>
      <Text style={styles.heading}>Inbox</Text>
      <Text style={styles.description}>Capture without deciding where something belongs. Process it into your memory graph when ready.</Text>
      <View style={styles.captureCard}>
        <TextInput value={title} onChangeText={setTitle} placeholder="A thought, task, idea or reminder…" placeholderTextColor="#77757D" style={styles.titleInput} />
        <TextInput value={body} onChangeText={setBody} placeholder="Add context, links or details (optional)" placeholderTextColor="#77757D" style={styles.bodyInput} multiline />
        <Pressable style={styles.button} onPress={() => void capture()}><Text style={styles.buttonText}>Capture</Text></Pressable>
      </View>
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.listHeader}><Text style={styles.sectionTitle}>Unprocessed</Text><Text style={styles.count}>{items.length}</Text></View>
      {items.length === 0 ? <Text style={styles.empty}>Nothing in your inbox.</Text> : items.map((item) => (
        <View key={item.id} style={styles.item}>
          <Text style={styles.itemTitle}>{item.title}</Text>
          {item.body ? <Text style={styles.itemBody}>{item.body}</Text> : null}
          <Text style={styles.itemTime}>{new Date(item.created_at).toLocaleString()}</Text>
          <View style={styles.actions}>
            <Pressable disabled={processingId === item.id} onPress={() => void process(item, "note")} style={styles.action}><Text style={styles.actionText}>Note</Text></Pressable>
            <Pressable disabled={processingId === item.id} onPress={() => void process(item, "idea")} style={styles.action}><Text style={styles.actionText}>Idea</Text></Pressable>
            <Pressable disabled={processingId === item.id} onPress={() => void process(item, "task")} style={styles.action}><Text style={styles.actionText}>Task</Text></Pressable>
            <Pressable onPress={() => void archive(item)} style={styles.archive}><Text style={styles.archiveText}>Archive</Text></Pressable>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 13 },
  eyebrow: { color: "#D9B77E", fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 12, lineHeight: 18 },
  captureCard: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 16, padding: 12, gap: 9 },
  titleInput: { color: "#F4F1EA", minHeight: 42, paddingHorizontal: 6, fontSize: 13 },
  bodyInput: { color: "#C0BBC2", minHeight: 70, textAlignVertical: "top", padding: 8, backgroundColor: "#151419", borderRadius: 9, fontSize: 11 },
  button: { alignSelf: "flex-end", backgroundColor: "#D9B77E", borderRadius: 9, paddingVertical: 9, paddingHorizontal: 15 },
  buttonText: { color: "#17161A", fontSize: 11, fontWeight: "700" },
  listHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 7 },
  sectionTitle: { color: "#EAE5DC", fontSize: 16, fontWeight: "600" },
  count: { color: "#A5A2A0", fontSize: 10 },
  empty: { color: "#77757D", fontSize: 13 },
  item: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 13, padding: 14, gap: 7 },
  itemTitle: { color: "#EAE5DC", fontSize: 13, fontWeight: "600" },
  itemBody: { color: "#A6A2AA", fontSize: 11, lineHeight: 16 },
  itemTime: { color: "#77757D", fontSize: 9 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 4 },
  action: { backgroundColor: "#3A352D", borderRadius: 7, paddingHorizontal: 10, paddingVertical: 7 },
  actionText: { color: "#E5C995", fontSize: 9, fontWeight: "700" },
  archive: { marginLeft: "auto", paddingHorizontal: 8, paddingVertical: 7 },
  archiveText: { color: "#96939B", fontSize: 9 },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
});
