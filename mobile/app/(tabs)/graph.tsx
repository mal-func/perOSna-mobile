import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, KeyboardAvoidingView, Platform, PanResponder, type GestureResponderEvent } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createRelationship, deleteRelationship, updateRelationship, listNodeRelationships, type LocalRelationship } from "../../src/db/repository";

import { NeighbourTree } from "../../src/components/NeighbourTree";
import { Row } from "../../src/components/ui";
import { containedWith, loadTree, sharedRelations, type Related } from "../../src/db/views";

type NodeItem = { id: string; title: string; node_type: string; description: string | null };
const RELATION_TYPES = ["related to", "prerequisite for", "supports", "depends on", "uses", "explains", "contradicts", "inspired by", "derived from", "relevant to", "references", "continues", "about", "created by", "located at"];
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function GraphScreen() {
  const db = useSQLiteContext();
  const { rootId: routeRootId } = useLocalSearchParams<{ rootId?: string }>();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [rootId, setRootId] = useState<string | null>(null);
  const [relationships, setRelationships] = useState<LocalRelationship[]>([]);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [editingRelationshipId, setEditingRelationshipId] = useState<string | null>(null);
  const [editingRelationshipType, setEditingRelationshipType] = useState("related to");
  const [relationshipType, setRelationshipType] = useState("related to");
  const [relationshipFilter, setRelationshipFilter] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [nodeQuery, setNodeQuery] = useState("");
  const [selectingRoot, setSelectingRoot] = useState(false);
  const [selectingTarget, setSelectingTarget] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = nodes.find((node) => node.id === rootId) ?? null;
  // Two fingers change the zoom; one finger still scrolls and taps.
  const pinching = useRef({ zoom: 1, distance: 0, current: 1 });
  pinching.current.current = zoom;
  const [pinch] = useState(() => {
    const span = (touches: ReadonlyArray<{ pageX: number; pageY: number }>) =>
      Math.hypot(touches[0]!.pageX - touches[1]!.pageX, touches[0]!.pageY - touches[1]!.pageY);
    const two = (event: GestureResponderEvent) => event.nativeEvent.touches.length === 2;
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: two,
      onMoveShouldSetPanResponderCapture: two,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (event) => {
        if (!two(event)) { pinching.current.distance = 0; return; }
        const distance = span(event.nativeEvent.touches);
        if (!pinching.current.distance) pinching.current = { ...pinching.current, zoom: pinching.current.current, distance };
        else setZoom(Math.min(1.6, Math.max(0.75, pinching.current.zoom * (distance / pinching.current.distance))));
      },
      onPanResponderRelease: () => { pinching.current.distance = 0; },
      onPanResponderTerminate: () => { pinching.current.distance = 0; },
    });
  });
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
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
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
        <TextInput value={nodeQuery} onChangeText={setNodeQuery} placeholder="Find a node…" placeholderTextColor="#77757D" style={styles.nodeSearch} />
        {visibleNodes.map((node) => <Pressable key={node.id} onPress={() => void openNode(node.id)} style={styles.selectorRow}>
          <Text style={styles.selectorTitle}>{node.title}</Text><Text style={styles.selectorType}>{titleCase(node.node_type)}</Text>
        </Pressable>)}
      </View> : null}

      {root ? <View style={styles.rootCard}>
        <Text style={styles.rootBadge}>CURRENT NODE</Text>
        <Text style={styles.nodeTitle}>{root.title}</Text>
        {root.description ? <Text style={styles.nodeDescription}>{root.description}</Text> : null}
        <Text style={styles.nodeType}>{titleCase(root.node_type)}</Text>
      </View> : <Text style={styles.empty}>Create a life area in Explore first.</Text>}

      {derived.length ? <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Related automatically</Text>
        {derived.map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => void openNode(item.id)} />)}
      </View> : null}

      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {root ? <View style={styles.spatialSection}>
        <View style={styles.spatialHeader}>
          <Text style={styles.sectionTitle}>Spatial overview</Text>
          <Text style={styles.spatialMeta}>{visibleRelationships.length} links · showing {Math.min(8, visibleRelationships.length)}</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={zoom > 1} contentContainerStyle={styles.graphScrollContent}><View {...pinch.panHandlers} style={[styles.graphViewport, { width: 300 * zoom, height: 300 * zoom }]}>
          <View style={[styles.graphCanvas, { transform: [{ scale: zoom }] }]}>
          {visibleRelationships.slice(0, 8).map((item, index) => {
            const angle = (Math.PI * 2 * index) / Math.max(visibleRelationships.slice(0, 8).length, 1) - Math.PI / 2;
            const radius = 92;
            return <View key={item.id + "-edge"} style={[styles.graphEdge, {
              left: 150 + (radius / 2) * Math.cos(angle) - radius / 2,
              top: 150 + (radius / 2) * Math.sin(angle) - 1,
              transform: [{ rotate: angle + "rad" }],
            }]} />;
          })}
          <View style={styles.graphCenter}>
            <Text numberOfLines={2} style={styles.graphCenterText}>{root.title}</Text>
            <Text style={styles.graphCenterType}>FOCUS</Text>
          </View>
          {visibleRelationships.slice(0, 8).map((item, index) => {
            const angle = (Math.PI * 2 * index) / Math.max(visibleRelationships.slice(0, 8).length, 1) - Math.PI / 2;
            const radius = 92;
            const x = 150 + radius * Math.cos(angle) - 50;
            const y = 150 + radius * Math.sin(angle) - 25;
            return <Pressable key={item.id + "-node"} onPress={() => void openNode(item.relatedNodeId)} style={[styles.graphNode, { left: x, top: y }]}>
              <Text numberOfLines={2} style={styles.graphNodeTitle}>{item.relatedNodeTitle}</Text>
              <Text style={styles.graphNodeType}>{item.relationshipType}</Text>
            </Pressable>;
          })}
          </View>
        </View></ScrollView>
        <View style={styles.zoomControls}>
          <Pressable onPress={() => setZoom((value) => Math.max(0.75, Math.round((value - 0.15) * 100) / 100))} style={styles.zoomButton}><Text style={styles.zoomText}>−</Text></Pressable>
          <Text style={styles.zoomLabel}>{Math.round(zoom * 100)}%</Text>
          <Pressable onPress={() => setZoom((value) => Math.min(1.6, Math.round((value + 0.15) * 100) / 100))} style={styles.zoomButton}><Text style={styles.zoomText}>+</Text></Pressable>
          <Pressable onPress={() => setZoom(1)} style={styles.zoomReset}><Text style={styles.zoomText}>Reset</Text></Pressable>
        </View>
        {visibleRelationships.length > 8 ? <Text style={styles.spatialHint}>The full relationship list below includes the remaining connections.</Text> : null}
      </View> : null}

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
  screen: { flex: 1, backgroundColor: "#101014" },
  spatialSection: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 15, padding: 12, gap: 8 },
  spatialHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  spatialMeta: { color: "#85828B", fontSize: 9 },
  graphScrollContent: { flexGrow: 1, justifyContent: "center" },
  graphViewport: { alignItems: "center", justifyContent: "center" },
  graphCanvas: { width: 300, height: 300, position: "relative" },
  zoomControls: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  zoomButton: { minWidth: 30, height: 30, borderRadius: 8, backgroundColor: "#302F36", alignItems: "center", justifyContent: "center" },
  zoomReset: { paddingHorizontal: 10, height: 30, borderRadius: 8, backgroundColor: "#302F36", alignItems: "center", justifyContent: "center" },
  zoomText: { color: "#D9B77E", fontSize: 13, fontWeight: "700" },
  zoomLabel: { color: "#A7A3AB", fontSize: 9, minWidth: 36, textAlign: "center" },
  nodeSearch: { backgroundColor: "#151419", borderRadius: 8, borderWidth: 1, borderColor: "#34323A", color: "#EAE5DC", padding: 10, fontSize: 11 },
  filterPanel: { backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 14, padding: 12, gap: 8 },
  graphEdge: { position: "absolute", width: 92, height: 1, backgroundColor: "#70634D" },
  graphCenter: { position: "absolute", left: 100, top: 125, width: 100, height: 50, borderRadius: 12, borderWidth: 1, borderColor: "#D9B77E", backgroundColor: "#393127", alignItems: "center", justifyContent: "center", padding: 5, gap: 2 },
  graphCenterText: { color: "#F3E8D4", fontSize: 10, fontWeight: "800", textAlign: "center" },
  graphCenterType: { color: "#D9B77E", fontSize: 7, letterSpacing: 1, fontWeight: "800" },
  graphNode: { position: "absolute", width: 100, height: 50, borderRadius: 10, borderWidth: 1, borderColor: "#46414A", backgroundColor: "#28272F", alignItems: "center", justifyContent: "center", padding: 5, gap: 2 },
  graphNodeTitle: { color: "#EAE5DC", fontSize: 9, fontWeight: "700", textAlign: "center" },
  graphNodeType: { color: "#A99C84", fontSize: 7, textAlign: "center" },
  spatialHint: { color: "#85828B", fontSize: 9, lineHeight: 14 },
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
  connectionRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#34323A", borderRadius: 11, padding: 11 },
  editButton: { padding: 6 },
  editText: { color: "#D9B77E", fontSize: 9, fontWeight: "600" },
  editPanel: { width: "100%", gap: 8, paddingTop: 7, borderTopWidth: 1, borderTopColor: "#34323A" },
  editActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  editSave: { backgroundColor: "#D9B77E", borderRadius: 7, paddingHorizontal: 10, paddingVertical: 7 },
  editCancel: { padding: 7 },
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
