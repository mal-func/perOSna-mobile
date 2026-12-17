import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createInboxItem, listInboxItems } from "../../src/db/repository";

type InboxItem = { id: string; title: string; created_at: string };

export default function InboxScreen() {
  const db = useSQLiteContext();
  const [draft, setDraft] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);

  const refresh = useCallback(async () => {
    setItems(await listInboxItems(db));
  }, [db]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const capture = async () => {
    await createInboxItem(db, draft);
    setDraft("");
    await refresh();
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>QUICK CAPTURE</Text>
      <Text style={styles.heading}>Inbox</Text>
      <Text style={styles.description}>Capture a thought now. Organize it later.</Text>
      <View style={styles.captureCard}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="What do you want to remember?"
          placeholderTextColor="#77757D"
          style={styles.input}
          multiline
          returnKeyType="done"
        />
        <Pressable style={styles.button} onPress={() => void capture()}>
          <Text style={styles.buttonText}>Capture</Text>
        </Pressable>
      </View>
      <Text style={styles.sectionTitle}>Unprocessed</Text>
      {items.length === 0 ? (
        <Text style={styles.empty}>Nothing in your inbox.</Text>
      ) : items.map((item) => (
        <View key={item.id} style={styles.item}>
          <Text style={styles.itemTitle}>{item.title}</Text>
          <Text style={styles.itemTime}>{new Date(item.created_at).toLocaleString()}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 13, marginBottom: 8 },
  captureCard: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 16, padding: 12, gap: 10 },
  input: { color: "#F4F1EA", minHeight: 70, textAlignVertical: "top", padding: 6 },
  button: { alignSelf: "flex-end", backgroundColor: "#D9B77E", borderRadius: 9, paddingVertical: 9, paddingHorizontal: 15 },
  buttonText: { color: "#17161A", fontSize: 11, fontWeight: "700" },
  sectionTitle: { color: "#EAE5DC", fontSize: 16, fontWeight: "600", marginTop: 12 },
  empty: { color: "#77757D", fontSize: 13 },
  item: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 13, padding: 14, gap: 7 },
  itemTitle: { color: "#EAE5DC", fontSize: 13 },
  itemTime: { color: "#77757D", fontSize: 10 },
});
