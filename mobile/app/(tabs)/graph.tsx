import { t } from "../../src/theme";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, KeyboardAvoidingView } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createRelationship, deleteRelationship, updateRelationship, listNodeRelationships, type LocalRelationship } from "../../src/db/repository";

import { NeighbourTree } from "../../src/components/NeighbourTree";
import { NetworkMap } from "../../src/components/NetworkMap";
import { Button, Row } from "../../src/components/ui";
import { containedWith, loadTree, sharedRelations, type Related } from "../../src/db/views";

type NodeItem = { id: string; title: string; node_type: string; description: string | null };
const RELATION_TYPES = ["related to", "prerequisite for", "supports", "depends on", "uses", "explains", "contradicts", "inspired by", "derived from", "relevant to", "references", "continues", "about", "created by", "located at"];
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function GraphScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { rootId: routeRootId } = useLocalSearchParams<{ rootId?: string }>();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [rootId, setRootId] = useState<string | null>(null);
  const [relationships, setRelationships] = useState<LocalRelationship[]>([]);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [editingRelationshipId, setEditingRelationshipId] = useState<string | null>(null);
  const [editingRelationshipType, setEditingRelationshipType] = useState("related to");
  const [relationshipType, setRelationshipType] = useState("related to");
  const [relationshipFilter, setRelationshipFilter] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [nodeQuery, setNodeQuery] = useState("");
  const [selectingRoot, setSelectingRoot] = useState(false);
  const [selectingTarget, setSelectingTarget] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = nodes.find((node) => node.id === rootId) ?? null;
  const [derived, setDerived] = useState<Related[]>([]);
  useEffect(() => {
    if (!rootId) return setDerived([]);
    void loadTree(db).then(async (tree) => {
      const inside = tree.get(rootId)?.parentId ? tree.get(tree.get(rootId)!.parentId!)!.title : "";
      setDerived([
        ...await sharedRelations(db, tree, rootId),
        ...containedWith(tree, rootId).map((node) => ({ id: node.id, title: node.title, reason: `also in ${inside}` })),
      ].filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index));
    }).catch(() => setDerived([]));
  }, [db, rootId, relationships]);
  const target = nodes.find((node) => node.id === targetId) ?? null;
  const crossLinks = relationships.filter((item) =>
    !["contains", "part of"].includes(item.relationshipType.toLocaleLowerCase()),
  );
  const visibleRelationships = relationshipFilter
    ? crossLinks.filter((item) => item.relationshipType === relationshipFilter)
    : crossLinks;
  const visibleNodes = nodes.filter((node) => !nodeQuery.trim()
    || node.title.toLocaleLowerCase().includes(nodeQuery.trim().toLocaleLowerCase()));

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
  useEffect(() => {
    if (typeof routeRootId === "string" && routeRootId !== rootId) {
      void openNode(routeRootId);
    }
  }, [routeRootId]);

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
  const saveRelationshipEdit = async () => {
    if (!editingRelationshipId) return;
    try {
      await updateRelationship(db, editingRelationshipId, editingRelationshipType);
      setMessage("Relationship updated. The previous type remains in local change history.");
      setError(null);
      setEditingRelationshipId(null);
      if (rootId) setRelationships(await listNodeRelationships(db, rootId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update relationship.");
    }
  };

  const beginRelationshipEdit = (item: LocalRelationship) => {
    setEditingRelationshipId(item.id);
    setEditingRelationshipType(item.relationshipType);
    setError(null);
    setMessage(null);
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

  const outgoing = visibleRelationships.filter((item) => item.direction === "outgoing");
  const incoming = visibleRelationships.filter((item) => item.direction === "incoming");

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <ScrollView scrollEnabled={!held} style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Text style={styles.eyebrow}>EXPLORE</Text>
      <Text style={styles.heading}>Connections</Text>
      <Text style={styles.description}>Links you add, plus those that follow from where items sit and what they share.</Text>
      <Pressable onPress={() => setSelectingRoot((value) => !value)} style={styles.rootPicker}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rootLabel}>FOCUS NODE</Text>
          <Text style={styles.rootTitle}>{root?.title ?? "Select a node"}</Text>
          {root ? <Text style={styles.rootMeta}>{titleCase(root.node_type)}</Text> : null}
        </View>
        <Text style={styles.rootAction}>{selectingRoot ? "Close" : "Change"}</Text>
      </Pressable>
      {selectingRoot ? <View style={styles.selector}>
        <TextInput value={nodeQuery} onChangeText={setNodeQuery} placeholder="Find a node…" placeholderTextColor={t("#857A6B")} style={styles.nodeSearch} />
        {visibleNodes.map((node) => <Pressable key={node.id} onPress={() => void openNode(node.id)} style={styles.selectorRow}>
          <Text style={styles.selectorTitle}>{node.title}</Text><Text style={styles.selectorType}>{titleCase(node.node_type)}</Text>
        </Pressable>)}
      </View> : null}

      <NetworkMap selected={rootId} onSelect={(id) => void openNode(id)} refreshKey={relationships} onTouch={setHeld} />

      {root ? <View style={styles.rootCard}>
        <Text style={styles.rootBadge}>CHOSEN</Text>
        <Text style={styles.nodeTitle}>{root.title}</Text>
        {root.description ? <Text style={styles.nodeDescription}>{root.description}</Text> : null}
        <Text style={styles.nodeType}>{titleCase(root.node_type)}</Text>
        <Button label="Open" onPress={() => router.push(`/node/${root.id}`)} />
      </View> : <Text style={styles.empty}>Create a life area in Explore first.</Text>}

      {derived.length ? <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Related automatically</Text>
        {derived.map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => void openNode(item.id)} />)}
      </View> : null}

      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {root ? <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Explore outward</Text>
        <NeighbourTree key={root.id} nodeId={root.id} refreshKey={relationships} onFocus={(id) => void openNode(id)} />
      </View> : null}

      {root ? <View style={styles.filterPanel}>
        <Text style={styles.sectionTitle}>Filter connections</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeChips}>
          <Pressable onPress={() => setRelationshipFilter(null)} style={[styles.typeChip, relationshipFilter === null && styles.typeChipActive]}>
            <Text style={[styles.typeText, relationshipFilter === null && styles.typeTextActive]}>All types</Text>
          </Pressable>
          {RELATION_TYPES.map((type) => <Pressable key={type} onPress={() => setRelationshipFilter(type)}
            style={[styles.typeChip, relationshipFilter === type && styles.typeChipActive]}>
            <Text style={[styles.typeText, relationshipFilter === type && styles.typeTextActive]}>{type}</Text>
          </Pressable>)}
        </ScrollView>
      </View> : null}

      {root ? <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Add a connection</Text>
        <Pressable onPress={() => setSelectingTarget((value) => !value)} style={styles.selectButton}>
          <Text style={styles.selectText}>{target?.title ?? "Choose connected item"}</Text><Text style={styles.selectText}>{selectingTarget ? "−" : "+"}</Text>
        </Pressable>
        {selectingTarget ? <View style={styles.selector}>
          {visibleNodes.filter((node) => node.id !== root.id).map((node) => <Pressable key={node.id} onPress={() => { setTargetId(node.id); setSelectingTarget(false); }} style={styles.selectorRow}>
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
        {outgoing.map((item) => <Connection key={item.id} item={item}
          onOpen={() => void openNode(item.relatedNodeId)} onRemove={() => void removeLink(item)}
          onEdit={() => beginRelationshipEdit(item)} editing={editingRelationshipId === item.id}
          editType={editingRelationshipType} onEditTypeChange={setEditingRelationshipType}
          onSaveEdit={() => void saveRelationshipEdit()} onCancelEdit={() => setEditingRelationshipId(null)} />)}
        {!outgoing.length ? <Text style={styles.emptySmall}>No outgoing relationships.</Text> : null}
        <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Incoming</Text><Text style={styles.count}>{incoming.length}</Text></View>
        {incoming.map((item) => <Connection key={item.id} item={item}
          onOpen={() => void openNode(item.relatedNodeId)} onRemove={() => void removeLink(item)}
          onEdit={() => beginRelationshipEdit(item)} editing={editingRelationshipId === item.id}
          editType={editingRelationshipType} onEditTypeChange={setEditingRelationshipType}
          onSaveEdit={() => void saveRelationshipEdit()} onCancelEdit={() => setEditingRelationshipId(null)} />)}
        {!incoming.length ? <Text style={styles.emptySmall}>No incoming relationships.</Text> : null}
      </View> : null}
    </ScrollView></KeyboardAvoidingView>
  );
}

function Connection({
  item, onOpen, onRemove, onEdit, editing, editType, onEditTypeChange, onSaveEdit, onCancelEdit,
}: {
  item: LocalRelationship;
  onOpen: () => void;
  onRemove: () => void;
  onEdit: () => void;
  editing: boolean;
  editType: string;
  onEditTypeChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
}) {
  return <View style={styles.connectionRow}>
    <Pressable onPress={onOpen} style={styles.connectionMain}>
      <Text style={styles.connectionTitle}>{item.relatedNodeTitle}</Text>
      <Text style={styles.connectionMeta}>{item.relationshipType} · {titleCase(item.relatedNodeType)}</Text>
    </Pressable>
    <Pressable onPress={onEdit} style={styles.editButton}><Text style={styles.editText}>Edit</Text></Pressable>
    <Pressable onPress={onRemove} style={styles.removeButton}><Text style={styles.removeText}>Remove</Text></Pressable>
    {editing ? <View style={styles.editPanel}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeChips}>
        {RELATION_TYPES.map((type) => <Pressable key={type} onPress={() => onEditTypeChange(type)}
          style={[styles.typeChip, editType === type && styles.typeChipActive]}>
          <Text style={[styles.typeText, editType === type && styles.typeTextActive]}>{type}</Text>
        </Pressable>)}
      </ScrollView>
      <View style={styles.editActions}>
        <Pressable onPress={onSaveEdit} style={styles.editSave}><Text style={styles.primaryText}>Save type</Text></Pressable>
        <Pressable onPress={onCancelEdit} style={styles.editCancel}><Text style={styles.editText}>Cancel</Text></Pressable>
      </View>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t("#15120F") },
  nodeSearch: { backgroundColor: t("#191511"), borderRadius: 8, borderWidth: 1, borderColor: t("#3A322A"), color: t("#E9E0D0"), padding: 10, fontSize: 11 },
  filterPanel: { backgroundColor: t("#1E1A16"), borderWidth: 1, borderColor: t("#3A322A"), borderRadius: 14, padding: 12, gap: 8 },
  content: { padding: 22, paddingTop: 64, paddingBottom: 42, gap: 13 },
  eyebrow: { color: t("#D6A75C"), fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: t("#F3ECDF"), fontSize: 32, fontWeight: "700" },
  description: { color: t("#9F9484"), fontSize: 12, lineHeight: 18 },
  rootPicker: { flexDirection: "row", alignItems: "center", backgroundColor: t("#1E1A16"), borderWidth: 1, borderColor: t("#4A4035"), borderRadius: 13, padding: 13 },
  rootLabel: { color: t("#A99C84"), fontSize: 8, letterSpacing: 1.2, fontWeight: "700" },
  rootTitle: { color: t("#F3ECDF"), fontSize: 15, fontWeight: "700", marginTop: 4 },
  rootMeta: { color: t("#918676"), fontSize: 9, marginTop: 3 },
  rootAction: { color: t("#D6A75C"), fontSize: 10, fontWeight: "700" },
  selector: { maxHeight: 230, backgroundColor: t("#191511"), borderRadius: 11, borderWidth: 1, borderColor: t("#3A322A"), paddingHorizontal: 10 },
  selectorRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t("#2D2721") },
  selectorTitle: { color: t("#E9E0D0"), fontSize: 11, flex: 1 },
  selectorType: { color: t("#918676"), fontSize: 8 },
  rootCard: { alignItems: "center", backgroundColor: t("#2A231D"), borderColor: t("#786447"), borderWidth: 1, borderRadius: 17, padding: 20, gap: 7 },
  rootBadge: { color: t("#D6A75C"), fontSize: 8, letterSpacing: 1.3, fontWeight: "700" },
  nodeTitle: { color: t("#F3ECDF"), fontSize: 19, fontWeight: "700", textAlign: "center" },
  nodeDescription: { color: t("#B0A492"), fontSize: 10, textAlign: "center", lineHeight: 15 },
  nodeType: { color: t("#B5A98F"), fontSize: 9, textTransform: "uppercase" },
  panel: { backgroundColor: t("#1E1A16"), borderWidth: 1, borderColor: t("#3A322A"), borderRadius: 14, padding: 13, gap: 10 },
  sectionTitle: { color: t("#E9E0D0"), fontSize: 13, fontWeight: "700" },
  selectButton: { flexDirection: "row", justifyContent: "space-between", backgroundColor: t("#191511"), borderRadius: 9, padding: 11 },
  selectText: { color: t("#C0B5A3"), fontSize: 10 },
  typeChips: { gap: 6 },
  typeChip: { borderRadius: 18, borderWidth: 1, borderColor: t("#40372E"), paddingHorizontal: 9, paddingVertical: 7 },
  typeChipActive: { backgroundColor: t("#3B3021"), borderColor: t("#9C7A45") },
  typeText: { color: t("#9F9484"), fontSize: 8 },
  typeTextActive: { color: t("#E8C483"), fontWeight: "700" },
  primary: { backgroundColor: t("#D6A75C"), borderRadius: 9, padding: 11, alignItems: "center" },
  primaryText: { color: t("#1B1611"), fontSize: 10, fontWeight: "700" },
  connections: { gap: 8 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  count: { color: t("#857A6B"), fontSize: 10 },
  connectionRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, backgroundColor: t("#1E1A16"), borderWidth: 1, borderColor: t("#3A322A"), borderRadius: 11, padding: 11 },
  editButton: { padding: 6 },
  editText: { color: t("#D6A75C"), fontSize: 9, fontWeight: "600" },
  editPanel: { width: "100%", gap: 8, paddingTop: 7, borderTopWidth: 1, borderTopColor: t("#3A322A") },
  editActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  editSave: { backgroundColor: t("#D6A75C"), borderRadius: 7, paddingHorizontal: 10, paddingVertical: 7 },
  editCancel: { padding: 7 },
  connectionMain: { flex: 1, gap: 4 },
  connectionTitle: { color: t("#F3ECDF"), fontSize: 12, fontWeight: "600" },
  connectionMeta: { color: t("#A99C84"), fontSize: 9 },
  removeButton: { padding: 6 },
  removeText: { color: t("#C98D83"), fontSize: 9 },
  empty: { color: t("#8D8272"), fontSize: 11, padding: 15 },
  emptySmall: { color: t("#857A6B"), fontSize: 10, paddingVertical: 5 },
  success: { color: t("#A3AD74"), fontSize: 10 },
  error: { color: t("#D08A6E"), fontSize: 10 },
});
