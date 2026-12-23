import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  archiveInboxItem, createInboxItem, listInboxItems, listParentCandidates, processInboxItem,
  restoreInboxItem, updateInboxItem, type InboxStatus, type LocalInboxItem,
} from "../../src/db/repository";


export default function InboxScreen() {
  const db = useSQLiteContext();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const router = useRouter();
  const [items, setItems] = useState<LocalInboxItem[]>([]);
  const [view, setView] = useState<InboxStatus>("open");
  const [limit, setLimit] = useState(50);
  const [editing, setEditing] = useState<{ id: string; title: string; body: string } | null>(null);
  const [filing, setFiling] = useState<{ item: LocalInboxItem; type: "note" | "idea" | "task"; parents: Array<{ id: string; title: string }> } | null>(null);
  const [parentQuery, setParentQuery] = useState("");
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => setItems(await listInboxItems(db, { status: view, limit: limit + 1 })), [db, view, limit]);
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

  const run = async (work: () => Promise<unknown>, success: string) => {
    try {
      await work();
      setMessage(success);
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the inbox.");
    }
  };

  const chooseParent = async (item: LocalInboxItem, type: "note" | "idea" | "task") => {
    try {
      setParentQuery("");
      setFiling({ item, type, parents: await listParentCandidates(db, type) });
    } catch {
      setError("Could not load possible parents.");
    }
  };

  const file = async (parentId?: string) => {
    if (!filing) return;
    const { item, type } = filing;
    setProcessingId(item.id);
    await run(async () => {
      await processInboxItem(db, item.id, type, parentId);
      setFiling(null);
    }, `Moved “${item.title}” to ${type}.`);
    setProcessingId(null);
  };

  const saveEdit = async () => {
    if (!editing) return;
    await run(async () => {
      await updateInboxItem(db, editing.id, editing.title, editing.body);
      setEditing(null);
    }, "Capture updated.");
  };

  const term = parentQuery.trim().toLocaleLowerCase();
  const parentMatches = filing?.parents.filter((parent) => parent.title.toLocaleLowerCase().includes(term)) ?? [];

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
      <View style={styles.actions}>
        {(["open", "processed", "archived"] as const).map((status) => (
          <Pressable key={status} accessibilityRole="tab" accessibilityState={{ selected: view === status }} onPress={() => { setView(status); setLimit(50); setEditing(null); setFiling(null); }} style={[styles.action, view !== status && styles.tabIdle]}>
            <Text style={styles.actionText}>{status === "open" ? "Unprocessed" : status === "processed" ? "Processed" : "Archived"}</Text>
          </Pressable>
        ))}
      </View>
      {items.length === 0 ? <Text style={styles.empty}>Nothing here.</Text> : items.slice(0, limit).map((item) => (
        <View key={item.id} style={styles.item}>
          {editing?.id === item.id ? <>
            <TextInput value={editing.title} onChangeText={(value) => setEditing({ ...editing, title: value })} style={styles.titleInput} placeholder="Title" placeholderTextColor="#77757D" />
            <TextInput value={editing.body} onChangeText={(value) => setEditing({ ...editing, body: value })} style={styles.bodyInput} multiline placeholder="Details (optional)" placeholderTextColor="#77757D" />
            <View style={styles.actions}>
              <Pressable onPress={() => void saveEdit()} style={styles.action}><Text style={styles.actionText}>Save</Text></Pressable>
              <Pressable onPress={() => setEditing(null)} style={styles.archive}><Text style={styles.archiveText}>Cancel</Text></Pressable>
            </View>
          </> : <>
            <Text style={styles.itemTitle}>{item.title}</Text>
            {item.body ? <Text style={styles.itemBody}>{item.body}</Text> : null}
            <Text style={styles.itemTime}>{new Date(item.created_at).toLocaleString()}</Text>
          </>}
          {view === "open" && editing?.id !== item.id ? <View style={styles.actions}>
            {(["note", "idea", "task"] as const).map((type) => (
              <Pressable key={type} disabled={processingId === item.id} onPress={() => void chooseParent(item, type)} style={styles.action}>
                <Text style={styles.actionText}>{type === "note" ? "Note" : type === "idea" ? "Idea" : "Task"}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => { setFiling(null); setEditing({ id: item.id, title: item.title, body: item.body ?? "" }); }} style={styles.archive}><Text style={styles.archiveText}>Edit</Text></Pressable>
            <Pressable onPress={() => void run(() => archiveInboxItem(db, item.id), "Inbox item archived.")} style={styles.archive}><Text style={styles.archiveText}>Archive</Text></Pressable>
          </View> : null}
          {filing?.item.id === item.id ? <View style={styles.picker}>
            <Text style={styles.itemBody}>Where should this {filing.type} go?</Text>
            <Pressable disabled={processingId === item.id} onPress={() => void file()} style={styles.parentOption}><Text style={styles.actionText}>No parent for now</Text></Pressable>
            {filing.parents.length > 8 ? <TextInput value={parentQuery} onChangeText={setParentQuery} placeholder="Find a parent" placeholderTextColor="#77757D" style={styles.bodyInput} /> : null}
            {parentMatches.slice(0, 20).map((parent) => (
              <Pressable key={parent.id} disabled={processingId === item.id} onPress={() => void file(parent.id)} style={styles.parentOption}><Text style={styles.itemTitle}>{parent.title}</Text></Pressable>
            ))}
            {parentMatches.length > 20 ? <Text style={styles.itemTime}>Type to narrow {parentMatches.length} choices.</Text> : null}
            <Pressable onPress={() => setFiling(null)} style={styles.archive}><Text style={styles.archiveText}>Cancel</Text></Pressable>
          </View> : null}
          {view === "processed" && item.destination_id ? <Pressable onPress={() => router.push(`/node/${item.destination_id}`)} style={styles.parentOption}>
            <Text style={styles.actionText}>Open the {item.destination_type} ›</Text>
          </Pressable> : null}
          {view === "archived" ? <Pressable onPress={() => void run(() => restoreInboxItem(db, item.id), "Capture restored.")} style={styles.parentOption}>
            <Text style={styles.actionText}>Restore to Inbox</Text>
          </Pressable> : null}
        </View>
      ))}
      {items.length > limit ? <Pressable onPress={() => setLimit((value) => value + 50)} style={styles.parentOption}><Text style={styles.actionText}>Show more</Text></Pressable> : null}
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
  action: { backgroundColor: "#3A352D", borderRadius: 7, paddingHorizontal: 12, minHeight: 44, justifyContent: "center" },
  actionText: { color: "#E5C995", fontSize: 9, fontWeight: "700" },
  archive: { paddingHorizontal: 8, minHeight: 44, justifyContent: "center" },
  archiveText: { color: "#96939B", fontSize: 9 },
  tabIdle: { backgroundColor: "#1C1B21" },
  picker: { gap: 4 },
  parentOption: { minHeight: 44, justifyContent: "center" },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
});
