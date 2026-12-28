import { t } from "../theme";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  getBreadcrumbs, listParentCandidates, moveNode, 
} from "../db/repository";
import { NodePicker } from "./NodePicker";

export const typeLabel = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export function Breadcrumbs({ nodeId, refreshKey }: { nodeId: string; refreshKey: unknown }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [trail, setTrail] = useState<Array<{ id: string; title: string }>>([]);
  useEffect(() => {
    void getBreadcrumbs(db, nodeId).then(setTrail).catch(() => setTrail([]));
  }, [db, nodeId, refreshKey]);
  return (
    <View style={styles.crumbs}>
      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.navigate("/(tabs)/explore")}>
        <Text style={styles.crumb}>Explore</Text>
      </Pressable>
      {trail.map((item) => (
        <Pressable key={item.id} accessibilityRole="link" hitSlop={8} onPress={() => router.push(`/node/${item.id}`)}>
          <Text style={styles.crumb}>› {item.title}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function MoveControl({ nodeId, nodeType, onMoved }: { nodeId: string; nodeType: string; onMoved: () => void }) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<Array<{ id: string; title: string; node_type: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  if (nodeType === "life_area") return null;

  const toggle = async () => {
    setError(null);
    try {
      setCandidates(await listParentCandidates(db, nodeType, nodeId));
      setOpen(true);
    } catch { setError("Could not load possible parents."); }
  };

  const move = (parentId: string | null, title: string) => Alert.alert(
    "Move this item?",
    parentId ? `It will move under “${title}”. Items inside it and its other connections stay as they are.` : "It will have no parent until you place it again.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Move", onPress: () => void moveNode(db, nodeId, parentId)
        .then(() => { setOpen(false); setError(null); onMoved(); })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not move this item.")) },
    ],
  );

  return (
    <View style={styles.section}>
      <Pressable accessibilityRole="button" onPress={() => void toggle()} style={styles.button}>
        <Text style={styles.link}>Move to another parent</Text>
      </Pressable>
      <NodePicker visible={open} title="Move under…" onClose={() => setOpen(false)}
        options={candidates.map((item) => ({ id: item.id, title: item.title, meta: typeLabel(item.node_type) }))}
        onPick={(parentId) => move(parentId, candidates.find((item) => item.id === parentId)!.title)}
        extra={nodeType !== "activity" ? { label: "Remove parent", onPress: () => move(null, "") } : undefined} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  crumbs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  crumb: { color: t("#D6A75C"), fontSize: 12, paddingVertical: 4 },
  section: { gap: 8 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: t("#E9E0D0"), fontSize: 15, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", minHeight: 48, gap: 8, backgroundColor: t("#1E1A16"), borderColor: t("#3A322A"), borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  rowTitle: { color: t("#F3ECDF"), fontSize: 13, fontWeight: "600" },
  meta: { color: t("#9F9484"), fontSize: 11, marginTop: 2 },
  chevron: { color: t("#D6A75C"), fontSize: 20 },
  input: { color: t("#F3ECDF"), backgroundColor: t("#191511"), borderWidth: 1, borderColor: t("#3F362D"), borderRadius: 9, paddingHorizontal: 11, minHeight: 44, fontSize: 12 },
  button: { minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: t("#2B2520"), borderRadius: 9 },
  link: { color: t("#D6A75C"), fontSize: 12, fontWeight: "600" },
  error: { color: t("#D08A6E"), fontSize: 11 },
});
