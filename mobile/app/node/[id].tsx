import { useCallback, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { archiveNode, restoreNode, listNodeRelationships, updateNode, type LocalRelationship } from "../../src/db/repository";

type NodeRecord = { id: string; node_type: string; title: string; description: string | null; status: string; created_at: string; updated_at: string };
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function NodeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const [node, setNode] = useState<NodeRecord | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [relationships, setRelationships] = useState<LocalRelationship[]>([]);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const record = await db.getFirstAsync<NodeRecord>(
      "SELECT id, node_type, title, description, status, created_at, updated_at FROM memory_nodes WHERE id = ?",
      id,
    );
    setNode(record);
    if (record) {
      setTitle(record.title);
      setDescription(record.description ?? "");
      setRelationships(await listNodeRelationships(db, record.id));
    }
  }, [db, id]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const save = async () => {
    try {
      await updateNode(db, id, { title, description });
      setEditing(false);
      setMessage("Changes saved locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save item.");
    }
  };
  const restore = async () => {
    try {
      await restoreNode(db, id);
      setMessage("Item restored to active views.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restore item.");
    }
  };

  const archive = () => Alert.alert(
    "Archive this item?",
    "It will be hidden from active views. Its relationships and history will remain stored.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Archive", style: "destructive", onPress: () => void (async () => {
        try {
          await archiveNode(db, id);
          router.back();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not archive item.");
        }
      })() },
    ],
  );

  if (!node) return <View style={styles.screen}><Text style={styles.missing}>Item not found.</Text><Pressable onPress={() => router.back()}><Text style={styles.back}>Go back</Text></Pressable></View>;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
      <Text style={styles.eyebrow}>{titleCase(node.node_type)} · {node.status}</Text>
      {editing ? <>
        <TextInput value={title} onChangeText={setTitle} style={styles.titleInput} placeholder="Title" placeholderTextColor="#77757D" />
        <Text style={styles.label}>DESCRIPTION / CONTENT</Text>
        <TextInput value={description} onChangeText={setDescription} multiline style={styles.bodyInput} placeholder="Add context, notes or details…" placeholderTextColor="#77757D" />
        <View style={styles.actions}>
          <Pressable onPress={() => void save()} style={styles.primary}><Text style={styles.primaryText}>Save changes</Text></Pressable>
          <Pressable onPress={() => { setEditing(false); setTitle(node.title); setDescription(node.description ?? ""); }} style={styles.secondary}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
        </View>
      </> : <>
        <Text style={styles.heading}>{node.title}</Text>
        {node.description ? <Text style={styles.body}>{node.description}</Text> : <Text style={styles.muted}>No description yet.</Text>}
        <View style={styles.actions}>
          {node.status === "active" ? <>
            <Pressable onPress={() => setEditing(true)} style={styles.primary}><Text style={styles.primaryText}>Edit item</Text></Pressable>
            <Pressable onPress={archive} style={styles.secondary}><Text style={styles.archiveText}>Archive</Text></Pressable>
          </> : <Pressable onPress={() => void restore()} style={styles.primary}><Text style={styles.primaryText}>Restore item</Text></Pressable>}
        </View>
      </>}
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.metaCard}>
        <Text style={styles.metaText}>Created {new Date(node.created_at).toLocaleString()}</Text>
        <Text style={styles.metaText}>Updated {new Date(node.updated_at).toLocaleString()}</Text>
        <Text style={styles.metaText}>ID {node.id}</Text>
      </View>
      <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Relationships</Text><Text style={styles.count}>{relationships.length}</Text></View>
      {relationships.length ? relationships.map((item) => <Pressable key={item.id} onPress={() => router.push(`/node/${item.relatedNodeId}`)} style={styles.relationship}>
        <Text style={styles.direction}>{item.direction === "outgoing" ? "TO" : "FROM"}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.relatedTitle}>{item.relatedNodeTitle}</Text>
          <Text style={styles.metaText}>{item.relationshipType} · {titleCase(item.relatedNodeType)}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>) : <Text style={styles.muted}>No relationships connected yet. Use Graph to add connections.</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 44, gap: 13 },
  back: { color: "#D9B77E", fontSize: 12, fontWeight: "700" },
  eyebrow: { color: "#A99C84", fontSize: 9, letterSpacing: 1.2, textTransform: "uppercase" },
  heading: { color: "#F4F1EA", fontSize: 28, fontWeight: "700" },
  titleInput: { color: "#F4F1EA", fontSize: 24, fontWeight: "700", backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#46414A", borderRadius: 11, padding: 12 },
  label: { color: "#A7A1A9", fontSize: 9, letterSpacing: 1, fontWeight: "700" },
  body: { color: "#C0BBC2", fontSize: 13, lineHeight: 20 },
  bodyInput: { color: "#F4F1EA", backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#46414A", borderRadius: 11, padding: 12, minHeight: 180, textAlignVertical: "top", fontSize: 12 },
  muted: { color: "#85828B", fontSize: 11, lineHeight: 16 },
  actions: { flexDirection: "row", gap: 8 },
  primary: { backgroundColor: "#D9B77E", borderRadius: 9, paddingHorizontal: 14, paddingVertical: 10 },
  primaryText: { color: "#17161A", fontSize: 10, fontWeight: "700" },
  secondary: { backgroundColor: "#302F36", borderRadius: 9, paddingHorizontal: 14, paddingVertical: 10 },
  secondaryText: { color: "#D9B77E", fontSize: 10, fontWeight: "700" },
  archiveText: { color: "#C98D83", fontSize: 10, fontWeight: "700" },
  metaCard: { backgroundColor: "#1C1B21", borderRadius: 11, padding: 12, gap: 5, borderWidth: 1, borderColor: "#34323A" },
  metaText: { color: "#85828B", fontSize: 8 },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
  sectionTitle: { color: "#EAE5DC", fontSize: 14, fontWeight: "700" },
  count: { color: "#85828B", fontSize: 9 },
  relationship: { flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: "#1C1B21", borderRadius: 10, padding: 11, borderWidth: 1, borderColor: "#34323A" },
  direction: { color: "#D9B77E", fontSize: 8, width: 34, fontWeight: "700" },
  relatedTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600" },
  chevron: { color: "#A69B89", fontSize: 20 },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
  missing: { color: "#F4F1EA", padding: 22, paddingTop: 70 },
});
