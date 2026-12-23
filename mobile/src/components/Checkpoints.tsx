import { useCallback, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { addCheckpoint, changeCheckpoint, listCheckpoints, type Checkpoint } from "../db/repository";

export function Checkpoints({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const [items, setItems] = useState<Checkpoint[]>([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setItems(await listCheckpoints(db, nodeId)), [db, nodeId]);
  useFocusEffect(useCallback(() => {
    load().catch(() => setError("Could not load checkpoints."));
  }, [load]));

  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setError(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save that checkpoint.");
    }
  };
  const done = items.filter((item) => item.completed_at).length;

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Checkpoints{items.length ? ` · ${done} of ${items.length} done` : ""}</Text>
      {items.map((item) => (
        <View key={item.id} style={styles.row}>
          <Pressable disabled={archived} accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(item.completed_at) }} onPress={() => void act(() => changeCheckpoint(db, item.id, item.completed_at ? "reopen" : "complete"))} style={styles.check}>
            <Text style={styles.body}>{item.completed_at ? "☑" : "☐"} {item.title}</Text>
            {item.completed_at ? <Text style={styles.meta}>Done {new Date(item.completed_at).toLocaleString()}</Text> : null}
          </Pressable>
          {!archived ? <Pressable accessibilityRole="button" hitSlop={10} onPress={() => Alert.alert("Remove checkpoint?", item.title, [
            { text: "Cancel", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => void act(() => changeCheckpoint(db, item.id, "remove")) },
          ])}><Text style={styles.meta}>Remove</Text></Pressable> : null}
        </View>
      ))}
      {!items.length ? <Text style={styles.meta}>No checkpoints yet.</Text> : null}
      {!archived ? <TextInput value={title} onChangeText={setTitle} placeholder="Add a checkpoint, then press done" placeholderTextColor="#77757D" style={styles.input} returnKeyType="done"
        onSubmitEditing={() => { if (title.trim()) void act(async () => { await addCheckpoint(db, nodeId, title); setTitle(""); }); }} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 15, padding: 14, gap: 9 },
  title: { color: "#EAE5DC", fontSize: 15, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  check: { flex: 1 },
  body: { color: "#F4F1EA", fontSize: 13 },
  meta: { color: "#96939B", fontSize: 11, lineHeight: 17 },
  input: { color: "#F4F1EA", backgroundColor: "#151419", borderWidth: 1, borderColor: "#39363F", borderRadius: 9, paddingHorizontal: 11, minHeight: 44, fontSize: 12 },
  error: { color: "#E7A19A", fontSize: 11 },
});
