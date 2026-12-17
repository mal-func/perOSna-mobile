import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createRelationship, deleteRelationship, listNodeRelationships, type LocalRelationship } from "../../src/db/repository";

type NodeItem = { id: string; title: string; node_type: string; description: string | null };
const RELATION_TYPES = ["contains", "part of", "related to", "supports", "depends on", "uses", "about", "created by", "located at"];
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function GraphScreen() {
  const db = useSQLiteContext();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [rootId, setRootId] = useState<string | null>(null);
  const [relationships, setRelationships] = useState<LocalRelationship[]>([]);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [relationshipType, setRelationshipType] = useState("related to");
  const [selectingRoot, setSelectingRoot] = useState(false);
  const [selectingTarget, setSelectingTarget] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = nodes.find((node) => node.id === rootId) ?? null;
  const target = nodes.find((node) => node.id === targetId) ?? null;

  const refresh = useCallback(async () => {
    const all = await db.getAllAsync<NodeItem>(
      "SELECT id, title, node_type, description FROM memory_nodes WHERE status = 'active' ORDER BY title COLLATE NOCASE",
    );
    setNodes(all);
    if (!rootId && all.length) setRootId(all[0].id);
    if (rootId) setRelationships(await listNodeRelationships(db, rootId));
  }, [db, rootId]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const openNode = async (id: string) => {
    setRootId(id);
    setSelectingRoot(false);
    setTargetId(null);
    setRelationships(await listNodeRelationships(db, id));
  };
  const addLink = async () => {
    try {
      if (!root || !target) throw new Error("Choose a target node.");
      await createRelationship(db, { sourceId: root.id, targetId: target.id, relationshipType });
      setMessage("Relationship created.");
      setError(null);
      setTargetId(null);
      setSelectingTarget(false);
      setRelationships(await listNodeRelationships(db, root.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create relationship.");
    }
  };
  const removeLink = async (item: LocalRelationship) => {
    try {
      await deleteRelationship(db, item.id);
      setRelationships(await listNodeRelationships(db, rootId!));
      setMessage("Relationship removed. Its deletion is recorded in the change history.");
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove relationship.");
    }
  };

  const outgoing = relationships.filter((item) => item.direction === "outgoing");
  const incoming = relationships.filter((item) => item.direction === "incoming");

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>MEMORY GRAPH</Text>
      <Text style={styles.heading}>Connections</Text>
      <Text style={styles.description}>Explore direct relationships between any PerOSna items. Relationship changes are persisted with domain events and sync-log entries.</Text>
      <Pressable onPress={() => setSelectingRoot((value) => !value)} style={styles.rootPicker}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rootLabel}>FOCUS NODE</Text>
          <Text style={styles.rootTitle}>{root?.title ?? "Select a node"}</Text>
          {root ? <Text style={styles.rootMeta}>{titleCase(root.node_type)}</Text> : null}
        </View>
        <Text style={styles.rootAction}>{selectingRoot ? "Close" : "Change"}</Text>
      </Pressable>
      {selectingRoot ? <View style={styles.selector}>
        {nodes.map((node) => <Pressable key={node.id} onPress={() => void openNode(node.id)} style={styles.selectorRow}>
          <Text style={styles.selectorTitle}>{node.title}</Text><Text style={styles.selectorType}>{titleCase(node.node_type)}</Text>
        </Pressable>)}
      </View> : null}

      {root ? <View style={styles.rootCard}>
        <Text style={styles.rootBadge}>CURRENT NODE</Text>
        <Text style={styles.nodeTitle}>{root.title}</Text>
        {root.description ? <Text style={styles.nodeDescription}>{root.description}</Text> : null}
        <Text style={styles.nodeType}>{titleCase(root.node_type)}</Text>
      </View> : <Text style={styles.empty}>Create items in Library to begin building your graph.</Text>}

      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {root ? <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Add a connection</Text>
        <Pressable onPress={() => setSelectingTarget((value) => !value)} style={styles.selectButton}>
          <Text style={styles.selectText}>{target?.title ?? "Choose connected item"}</Text><Text style={styles.selectText}>{selectingTarget ? "−" : "+"}</Text>
        </Pressable>
        {selectingTarget ? <View style={styles.selector}>
          {nodes.filter((node) => node.id !== root.id).map((node) => <Pressable key={node.id} onPress={() => { setTargetId(node.id); setSelectingTarget(false); }} style={styles.selectorRow}>
            <Text style={styles.selectorTitle}>{node.title}</Text><Text style={styles.selectorType}>{titleCase(node.node_type)}</Text>
          </Pressable>)}
        </View> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeChips}>
          {RELATION_TYPES.map((type) => <Pressable key={type} onPress={() => setRelationshipType(type)} style={[styles.typeChip, relationshipType === type && styles.typeChipActive]}>
            <Text style={[styles.typeText, relationshipType === type && styles.typeTextActive]}>{type}</Text>
          </Pressable>)}
        </ScrollView>
        <Pressable onPress={() => void addLink()} style={styles.primary}><Text style={styles.primaryText}>Create relationship</Text></Pressable>
      </View> : null}

      {root ? <View style={styles.connections}>
        <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Outgoing</Text><Text style={styles.count}>{outgoing.length}</Text></View>
        {outgoing.map((item) => <Connection key={item.id} item={item} onOpen={() => void openNode(item.relatedNodeId)} onRemove={() => void removeLink(item)} />)}
        {!outgoing.length ? <Text style={styles.emptySmall}>No outgoing relationships.</Text> : null}
        <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Incoming</Text><Text style={styles.count}>{incoming.length}</Text></View>
        {incoming.map((item) => <Connection key={item.id} item={item} onOpen={() => void openNode(item.relatedNodeId)} onRemove={() => void removeLink(item)} />)}
        {!incoming.length ? <Text style={styles.emptySmall}>No incoming relationships.</Text> : null}
      </View> : null}
    </ScrollView>
  );
}

function Connection({ item, onOpen, onRemove }: { item: LocalRelationship; onOpen: () => void; onRemove: () => void }) {
  return <View style={styles.connectionRow}>
    <Pressable onPress={onOpen} style={styles.connectionMain}>
      <Text style={styles.connectionTitle}>{item.relatedNodeTitle}</Text>
      <Text style={styles.connectionMeta}>{item.relationshipType} · {titleCase(item.relatedNodeType)}</Text>
    </Pressable>
    <Pressable onPress={onRemove} style={styles.removeButton}><Text style={styles.removeText}>Remove</Text></Pressable>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 42, gap: 13 },
  eyebrow: { color: "#D9B77E", fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: "#F4F1EA", fontSize: 32, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 12, lineHeight: 18 },
  rootPicker: { flexDirection: "row", alignItems: "center", backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#46414A", borderRadius: 13, padding: 13 },
  rootLabel: { color: "#A99C84", fontSize: 8, letterSpacing: 1.2, fontWeight: "700" },
  rootTitle: { color: "#F4F1EA", fontSize: 15, fontWeight: "700", marginTop: 4 },
  rootMeta: { color: "#89858F", fontSize: 9, marginTop: 3 },
  rootAction: { color: "#D9B77E", fontSize: 10, fontWeight: "700" },
  selector: { maxHeight: 230, backgroundColor: "#17161B", borderRadius: 11, borderWidth: 1, borderColor: "#34323A", paddingHorizontal: 10 },
  selectorRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#2B2930" },
  selectorTitle: { color: "#EAE5DC", fontSize: 11, flex: 1 },
  selectorType: { color: "#89858F", fontSize: 8 },
  rootCard: { alignItems: "center", backgroundColor: "#28252A", borderColor: "#786447", borderWidth: 1, borderRadius: 17, padding: 20, gap: 7 },
  rootBadge: { color: "#D9B77E", fontSize: 8, letterSpacing: 1.3, fontWeight: "700" },
  nodeTitle: { color: "#F4F1EA", fontSize: 19, fontWeight: "700", textAlign: "center" },
  nodeDescription: { color: "#AAA5AE", fontSize: 10, textAlign: "center", lineHeight: 15 },
  nodeType: { color: "#B5A98F", fontSize: 9, textTransform: "uppercase" },
  panel: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 14, padding: 13, gap: 10 },
  sectionTitle: { color: "#EAE5DC", fontSize: 13, fontWeight: "700" },
  selectButton: { flexDirection: "row", justifyContent: "space-between", backgroundColor: "#151419", borderRadius: 9, padding: 11 },
  selectText: { color: "#B7B1BA", fontSize: 10 },
  typeChips: { gap: 6 },
  typeChip: { borderRadius: 18, borderWidth: 1, borderColor: "#3C3942", paddingHorizontal: 9, paddingVertical: 7 },
  typeChipActive: { backgroundColor: "#3A352D", borderColor: "#A78B5C" },
  typeText: { color: "#96939B", fontSize: 8 },
  typeTextActive: { color: "#E5C995", fontWeight: "700" },
  primary: { backgroundColor: "#D9B77E", borderRadius: 9, padding: 11, alignItems: "center" },
  primaryText: { color: "#17161A", fontSize: 10, fontWeight: "700" },
  connections: { gap: 8 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  count: { color: "#77757D", fontSize: 10 },
  connectionRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 11, padding: 11 },
  connectionMain: { flex: 1, gap: 4 },
  connectionTitle: { color: "#F4F1EA", fontSize: 12, fontWeight: "600" },
  connectionMeta: { color: "#A99C84", fontSize: 9 },
  removeButton: { padding: 6 },
  removeText: { color: "#C98D83", fontSize: 9 },
  empty: { color: "#85828B", fontSize: 11, padding: 15 },
  emptySmall: { color: "#77757D", fontSize: 10, paddingVertical: 5 },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
});
