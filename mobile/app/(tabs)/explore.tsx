import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createNode, listExploreAreas, listUnfiled, startLocalSession, type ExploreArea, type HierarchyItem } from "../../src/db/repository";
import { HierarchyRow, typeLabel } from "../../src/components/Hierarchy";

export default function ExploreScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [areas, setAreas] = useState<ExploreArea[]>([]);
  const [newArea, setNewArea] = useState("");
  const [activityDrafts, setActivityDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [unfiled, setUnfiled] = useState<{ items: HierarchyItem[]; hasMore: boolean }>({ items: [], hasMore: false });
  const [unfiledLimit, setUnfiledLimit] = useState(20);

  const refresh = useCallback(async () => {
    setAreas(await listExploreAreas(db));
    setUnfiled(await listUnfiled(db, unfiledLimit));
  }, [db, unfiledLimit]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const addArea = async () => {
    try {
      await createNode(db, { title: newArea, nodeType: "life_area" });
      setNewArea("");
      setMessage("Life area added.");
      await refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not add life area.");
    }
  };

  const addActivity = async (area: ExploreArea) => {
    const title = activityDrafts[area.id] ?? "";
    try {
      await createNode(db, { title, nodeType: "activity", parentId: area.id });
      setActivityDrafts((current) => ({ ...current, [area.id]: "" }));
      setMessage("Activity added.");
      await refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not add activity.");
    }
  };

  const start = async (activity: { id: string; title: string }, mode: "focus" | "background") => {
    try {
      await startLocalSession(db, { nodeId: activity.id, title: activity.title, mode });
      setMessage(`${activity.title} started in ${mode}.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not start session.");
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>YOUR STRUCTURE</Text>
      <Text style={styles.heading}>Explore</Text>
      <Text style={styles.description}>Open an area or item to see what is inside it.</Text>
      <Pressable accessibilityRole="button" onPress={() => router.push("/(tabs)/library")}><Text style={styles.message}>All items in Library ›</Text></Pressable>

      <View style={styles.addCard}>
        <TextInput
          value={newArea}
          onChangeText={setNewArea}
          placeholder="New life area"
          placeholderTextColor="#77757D"
          style={styles.input}
          returnKeyType="done"
          onSubmitEditing={() => void addArea()}
        />
        <Pressable style={styles.primaryButton} onPress={() => void addArea()}>
          <Text style={styles.primaryText}>Add area</Text>
        </Pressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      {areas.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Start with a life area</Text>
          <Text style={styles.emptyText}>For example: Research, Health, Relationships, or Personal.</Text>
        </View>
      ) : areas.map((area) => (
        <View key={area.id} style={styles.areaCard}>
          <Pressable onPress={() => router.push(`/node/${area.id}`)}><Text style={styles.areaTitle}>{area.title} ›</Text></Pressable>
          {area.activities.map((activity) => (
            <View key={activity.id} style={styles.activityRow}>
              <View style={{ flex: 1 }}>
                <Pressable onPress={() => router.push(`/node/${activity.id}`)}><Text style={styles.activityTitle}>{activity.title}</Text></Pressable>
                <Text style={styles.activityType}>{typeLabel(activity.node_type).toUpperCase()}</Text>
              </View>
              {activity.node_type === "activity" ? <>
                <Pressable style={styles.smallButton} onPress={() => void start(activity, "focus")}>
                  <Text style={styles.smallButtonText}>Focus</Text>
                </Pressable>
                <Pressable style={styles.smallButtonMuted} onPress={() => void start(activity, "background")}>
                  <Text style={styles.smallButtonMutedText}>Background</Text>
                </Pressable>
              </> : null}
            </View>
          ))}
          <View style={styles.addActivityRow}>
            <TextInput
              value={activityDrafts[area.id] ?? ""}
              onChangeText={(value) => setActivityDrafts((current) => ({ ...current, [area.id]: value }))}
              placeholder="Add activity"
              placeholderTextColor="#77757D"
              style={styles.activityInput}
              returnKeyType="done"
              onSubmitEditing={() => void addActivity(area)}
            />
            <Pressable onPress={() => void addActivity(area)} style={styles.addActivityButton}>
              <Text style={styles.addActivityText}>＋</Text>
            </Pressable>
          </View>
        </View>
      ))}

      {unfiled.items.length ? <>
        <Text style={styles.areaTitle}>Not filed yet</Text>
        {unfiled.items.map((item) => <HierarchyRow key={item.id} item={item} onPress={() => router.push(`/node/${item.id}`)} />)}
        {unfiled.hasMore ? <Pressable onPress={() => setUnfiledLimit((value) => value + 20)}><Text style={styles.message}>Show more</Text></Pressable> : null}
      </> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 13, lineHeight: 19, marginBottom: 8 },
  addCard: { flexDirection: "row", gap: 8, backgroundColor: "#1C1B21", borderRadius: 14, padding: 9, borderWidth: 1, borderColor: "#34323A" },
  input: { flex: 1, color: "#F4F1EA", paddingHorizontal: 10, minHeight: 42 },
  primaryButton: { backgroundColor: "#D9B77E", borderRadius: 10, justifyContent: "center", paddingHorizontal: 13 },
  primaryText: { color: "#17161A", fontSize: 11, fontWeight: "700" },
  message: { color: "#D9B77E", fontSize: 12 },
  emptyCard: { borderWidth: 1, borderColor: "#34323A", borderRadius: 16, padding: 18, backgroundColor: "#1C1B21" },
  emptyTitle: { color: "#F4F1EA", fontWeight: "600", fontSize: 15 },
  emptyText: { color: "#96939B", fontSize: 12, marginTop: 6, lineHeight: 18 },
  areaCard: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 16, padding: 15, gap: 13 },
  areaTitle: { color: "#F4F1EA", fontSize: 17, fontWeight: "600" },
  activityRow: { flexDirection: "row", alignItems: "center", gap: 7, borderTopWidth: 1, borderTopColor: "#34323A", paddingTop: 12 },
  activityTitle: { color: "#D8D3CB", fontSize: 13, fontWeight: "600" },
  activityType: { color: "#85828B", fontSize: 9, letterSpacing: 1.2, marginTop: 3 },
  smallButton: { backgroundColor: "#D9B77E", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  smallButtonText: { color: "#17161A", fontWeight: "700", fontSize: 10 },
  smallButtonMuted: { backgroundColor: "#302F36", paddingHorizontal: 9, paddingVertical: 8, borderRadius: 8 },
  smallButtonMutedText: { color: "#D5D0C8", fontWeight: "600", fontSize: 10 },
  addActivityRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: "#34323A", paddingTop: 8 },
  activityInput: { flex: 1, color: "#F4F1EA", paddingVertical: 8, paddingHorizontal: 5, fontSize: 12 },
  addActivityButton: { backgroundColor: "#302F36", width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 10 },
  addActivityText: { color: "#D9B77E", fontSize: 20 },
});
