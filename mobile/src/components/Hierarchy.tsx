import { t } from "../theme";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  getBreadcrumbs, listParentCandidates, moveNode, 
} from "../db/repository";
import { NodePicker } from "./NodePicker";
import { typeName } from "../labels";

export const typeLabel = (value: string) => typeName(value).replace(/\b\w/g, (letter) => letter.toUpperCase());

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

export function MovePicker({ nodeId, nodeType, visible, onClose, onMoved }: {
  nodeId: string; nodeType: string; visible: boolean; onClose: () => void; onMoved: () => void;
}) {
  const db = useSQLiteContext();
  const [candidates, setCandidates] = useState<Array<{ id: string; title: string; node_type: string }>>([]);
  useEffect(() => {
    if (visible) void listParentCandidates(db, nodeType, nodeId).then(setCandidates)
      .catch(() => Alert.alert("Could not load possible parents."));
  }, [db, nodeId, nodeType, visible]);

  const move = (parentId: string | null, title: string) => {
    onClose();
    Alert.alert(
      "Move this item?",
      parentId ? `It will move under “${title}”. Items inside it and its other connections stay as they are.` : "It will have no parent until you place it again.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Move", onPress: () => void moveNode(db, nodeId, parentId).then(onMoved)
          .catch((cause: unknown) => Alert.alert("Could not move this item.", cause instanceof Error ? cause.message : "")) },
      ],
    );
  };

  return (
    <NodePicker visible={visible} title="Move under…" onClose={onClose}
      options={candidates.map((item) => ({ id: item.id, title: item.title, meta: typeLabel(item.node_type) }))}
      onPick={(parentId) => move(parentId, candidates.find((item) => item.id === parentId)!.title)}
      extra={nodeType !== "activity" ? { label: "Remove parent", onPress: () => move(null, "") } : undefined} />
  );
}

const styles = StyleSheet.create({
  crumbs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  crumb: { color: t("#D47A48"), fontSize: 12, paddingVertical: 4 },
});
