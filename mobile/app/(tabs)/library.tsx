import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createNode, startLocalSession } from "../../src/db/repository";

type NodeItem = { id: string; node_type: string; title: string; description: string | null; status: string; updated_at: string };
const TYPES = ["life_area", "activity", "subject", "pursuit", "action", "task", "resource", "note", "idea", "person", "place", "event", "artifact", "moment", "topic", "chapter", "project", "thing"];
const label = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function LibraryScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [type, setType] = useState("life_area");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState<string | null>(null);
  const [showParents, setShowParents] = useState(false);
  const [filter, setFilter] = useState("all");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const rows = await db.getAllAsync<NodeItem>(
      "SELECT id, node_type, title, description, status, updated_at FROM memory_nodes ORDER BY updated_at DESC, title COLLATE NOCASE LIMIT 500",
    );
    setNodes(rows);
  }, [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const parents = nodes.filter((item) => item.status === "active");
  const visible = filter === "all" ? nodes : nodes.filter((item) => item.node_type === filter);
  const selectedParent = nodes.find((item) => item.id === parentId);

  const save = async () => {
    try {
      if (type === "activity" && (!selectedParent || selectedParent.node_type !== "life_area")) {
        throw new Error("Choose a life area as the parent of an activity.");
      }
      await createNode(db, { title, description, nodeType: type, parentId: parentId ?? undefined });
      setTitle("");
      setDescription("");
      setParentId(null);
      setMessage(`${label(type)} created locally.`);
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create item.");
    }
  };

  const start = async (item: NodeItem, mode: "focus" | "background") => {
    try {
      await startLocalSession(db, { nodeId: item.id, title: item.title, mode });
      setMessage(`${item.title} started in ${mode}.`);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start tracking.");
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>YOUR MEMORY GRAPH</Text>
      <Text style={styles.heading}>Library</Text>
      <Text style={styles.description}>Create and browse the full PerOSna node vocabulary. Items are stored locally; optional parent links create hierarchy relationships.</Text>

      <View style={styles.panel}>
        <Text style={styles.section}>New item</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeChips}>
          {TYPES.map((item) => <Pressable key={item} onPress={() => { setType(item); setParentId(null); }} style={[styles.typeChip, type === item && styles.typeChipActive]}>
            <Text style={[styles.typeText, type === item && styles.typeTextActive]}>{label(item)}</Text>
          </Pressable>)}
        </ScrollView>
        <TextInput value={title} onChangeText={setTitle} placeholder={`${label(type)} title`} placeholderTextColor="#77757D" style={styles.input} />
        <TextInput value={description} onChangeText={setDescription} placeholder="Description or context (optional)" placeholderTextColor="#77757D" multiline style={[styles.input, styles.descriptionInput]} />
        {type !== "life_area" ? <View style={styles.parentPicker}>
          <Pressable onPress={() => setShowParents((value) => !value)} style={styles.parentButton}>
            <Text style={styles.parentText}>{selectedParent ? `Parent: ${selectedParent.title}` : "No parent selected"}</Text>
            <Text style={styles.parentText}>{showParents ? "−" : "+"}</Text>
          </Pressable>
          {showParents ? <View style={styles.parentList}>
            <Pressable onPress={() => { setParentId(null); setShowParents(false); }} style={styles.parentOption}><Text style={styles.parentOptionText}>No parent</Text></Pressable>
            {parents.map((item) => <Pressable key={item.id} onPress={() => { setParentId(item.id); setShowParents(false); }} style={styles.parentOption}>
              <Text style={styles.parentOptionText}>{item.title}</Text><Text style={styles.parentType}>{label(item.node_type)}</Text>
            </Pressable>)}
          </View> : null}
        </View> : null}
        <Pressable onPress={() => void save()} style={styles.primary}><Text style={styles.primaryText}>Create {label(type).toLowerCase()}</Text></Pressable>
        {message ? <Text style={styles.success}>{message}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>

      <View style={styles.listHeader}>
        <Text style={styles.section}>All items</Text>
        <Text style={styles.count}>{visible.length} / {nodes.length}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        <Pressable onPress={() => setFilter("all")} style={[styles.filter, filter === "all" && styles.filterActive]}><Text style={[styles.filterText, filter === "all" && styles.filterTextActive]}>All</Text></Pressable>
        {TYPES.map((item) => <Pressable key={item} onPress={() => setFilter(item)} style={[styles.filter, filter === item && styles.filterActive]}><Text style={[styles.filterText, filter === item && styles.filterTextActive]}>{label(item)}</Text></Pressable>)}
      </ScrollView>
      {visible.map((item) => (
        <View key={item.id} style={styles.nodeCard}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.nodeTitle}>{item.title}</Text>
            <Text style={styles.nodeMeta}>{label(item.node_type)} · {item.status}</Text>
            {item.description ? <Text style={styles.nodeDescription}>{item.description}</Text> : null}
          </View>
          {item.node_type === "activity" || item.node_type === "task" || item.node_type === "action" || item.node_type === "project" ?
            <View style={styles.trackActions}>
              <Pressable onPress={() => void start(item, "focus")} style={styles.trackButton}><Text style={styles.trackText}>Focus</Text></Pressable>
              <Pressable onPress={() => void start(item, "background")} style={styles.trackButtonMuted}><Text style={styles.trackMutedText}>BG</Text></Pressable>
            </View> : null}
        </View>
      ))}
      {!visible.length ? <Text style={styles.empty}>No items in this category yet.</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 42, gap: 13 },
  eyebrow: { color: "#D9B77E", fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 12, lineHeight: 18 },
  panel: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 15, padding: 14, gap: 10 },
  section: { color: "#EAE5DC", fontSize: 15, fontWeight: "700" },
  typeChips: { gap: 6, paddingVertical: 2 },
  typeChip: { borderRadius: 20, borderWidth: 1, borderColor: "#3C3942", paddingHorizontal: 10, paddingVertical: 7 },
  typeChipActive: { backgroundColor: "#3A352D", borderColor: "#A78B5C" },
  typeText: { color: "#96939B", fontSize: 9 },
  typeTextActive: { color: "#E5C995", fontWeight: "700" },
  input: { color: "#F4F1EA", backgroundColor: "#151419", borderWidth: 1, borderColor: "#39363F", borderRadius: 9, padding: 11, fontSize: 12 },
  descriptionInput: { minHeight: 66, textAlignVertical: "top" },
  parentPicker: { gap: 5 },
  parentButton: { flexDirection: "row", justifyContent: "space-between", backgroundColor: "#242329", borderRadius: 9, padding: 11 },
  parentText: { color: "#B7B1BA", fontSize: 10 },
  parentList: { maxHeight: 190, backgroundColor: "#17161B", borderRadius: 9, paddingHorizontal: 9 },
  parentOption: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: "#302E36" },
  parentOptionText: { color: "#EAE5DC", fontSize: 10 },
  parentType: { color: "#77757D", fontSize: 8 },
  primary: { backgroundColor: "#D9B77E", borderRadius: 9, padding: 12, alignItems: "center" },
  primaryText: { color: "#17161A", fontSize: 11, fontWeight: "700" },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
  listHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 6 },
  count: { color: "#77757D", fontSize: 10 },
  filters: { gap: 6 },
  filter: { borderWidth: 1, borderColor: "#39363F", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7 },
  filterActive: { backgroundColor: "#3A352D", borderColor: "#A78B5C" },
  filterText: { color: "#89858F", fontSize: 9 },
  filterTextActive: { color: "#E5C995", fontWeight: "700" },
  nodeCard: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 12, padding: 12 },
  nodeTitle: { color: "#F4F1EA", fontSize: 12, fontWeight: "600" },
  nodeMeta: { color: "#D9B77E", fontSize: 8, textTransform: "uppercase", letterSpacing: 0.6 },
  nodeDescription: { color: "#96939B", fontSize: 10, lineHeight: 14 },
  trackActions: { flexDirection: "row", gap: 5 },
  trackButton: { backgroundColor: "#D9B77E", paddingHorizontal: 9, paddingVertical: 7, borderRadius: 7 },
  trackText: { color: "#17161A", fontSize: 9, fontWeight: "700" },
  trackButtonMuted: { backgroundColor: "#302F36", paddingHorizontal: 9, paddingVertical: 7, borderRadius: 7 },
  trackMutedText: { color: "#D9B77E", fontSize: 9, fontWeight: "700" },
  empty: { color: "#77757D", fontSize: 11, padding: 15 },
});
