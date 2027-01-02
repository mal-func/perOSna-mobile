import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { NeighbourTree } from "../../src/components/NeighbourTree";
import { NetworkMap } from "../../src/components/NetworkMap";
import { NodePicker } from "../../src/components/NodePicker";
import { Button, Chip, Collapsible, color, Row, Screen, Section, Select, Sheet, ui } from "../../src/components/ui";
import { createRelationship, deleteRelationship, listNodeRelationships, updateRelationship, type LocalRelationship } from "../../src/db/repository";
import { containedWith, loadTree, sharedRelations, type Related } from "../../src/db/views";
import { RELATION_TYPES } from "../../src/relationships";
import { typeName } from "../../src/labels";

type NodeItem = { id: string; title: string; node_type: string };
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());
type Dialog = { kind: "root" } | { kind: "add"; targetId: string | null; type: string; picking: boolean }
  | { kind: "edit"; link: LocalRelationship; type: string } | { kind: "filter" } | null;

const Types = ({ value, onChange }: { value: string; onChange: (type: string) => void }) =>
  <Select label="Relationship" value={value} onChange={onChange} options={RELATION_TYPES.map((type) => ({ value: type as string, label: type }))} />;

/** One item and what it is linked to. The map is for looking around; the list is for changing links. */
export default function GraphScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { rootId: routeRootId } = useLocalSearchParams<{ rootId?: string }>();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [rootId, setRootId] = useState<string | null>(null);
  const [links, setLinks] = useState<LocalRelationship[]>([]);
  const [derived, setDerived] = useState<Related[]>([]);
  const [parentId, setParentId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  /** Off shows the whole map; choosing something narrows it to that part. */
  const [scoped, setScoped] = useState(false);
  const [held, setHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const all = await db.getAllAsync<NodeItem>(
      "SELECT id, title, node_type FROM memory_nodes WHERE status = 'active' ORDER BY title COLLATE NOCASE");
    setNodes(all);
    const id = rootId ?? all[0]?.id ?? null;
    if (id !== rootId) setRootId(id);
    setLinks(id ? await listNodeRelationships(db, id) : []);
  }, [db, rootId]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const openNode = (id: string) => { setRootId(id); setScoped(true); setFilter(null); setError(null); setDialog(null); };
  useEffect(() => { if (typeof routeRootId === "string") openNode(routeRootId); }, [routeRootId]);

  useEffect(() => {
    if (!rootId) return;
    void loadTree(db).then(async (tree) => {
      const parent = tree.get(rootId)?.parentId ?? null;
      setParentId(parent);
      const inside = parent ? tree.get(parent)!.title : "";
      setDerived([
        ...await sharedRelations(db, tree, rootId),
        ...containedWith(tree, rootId).map((node) => ({ id: node.id, title: node.title, reason: `also in ${inside}` })),
      ].filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index));
    }).catch(() => setDerived([]));
  }, [db, rootId, links]);

  const change = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setError(null);
      setDialog(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save that connection.");
    }
  };

  const root = nodes.find((node) => node.id === rootId) ?? null;
  const options = nodes.map((node) => ({ id: node.id, title: node.title, meta: titleCase(node.node_type) }));
  const added = links.filter((item) => !["contains", "part of"].includes(item.relationshipType.toLocaleLowerCase()));
  const types = [...new Set(added.map((item) => item.relationshipType))];
  const visible = filter ? added.filter((item) => item.relationshipType === filter) : added;
  const close = () => { setDialog(null); setError(null); };
  const problem = error ? <Text style={ui.error}>{error}</Text> : null;

  return (
    <Screen title="Connections" eyebrow="EXPLORE" still={held}>
      {root ? <Row title={root.title} meta={`${titleCase(root.node_type)} · tap to choose another`} onPress={() => setDialog({ kind: "root" })} />
        : <Text style={ui.muted}>Create a domain in Explore first.</Text>}
      <View style={ui.row}>
        {root ? <Chip label="Open its page" onPress={() => router.push(`/node/${root.id}`)} /> : null}
        {scoped && parentId ? <Chip label={`‹ ${nodes.find((node) => node.id === parentId)?.title ?? "Up a level"}`} onPress={() => openNode(parentId)} /> : null}
        {scoped ? <Chip label="Whole map" onPress={() => setScoped(false)} /> : null}
      </View>
      <NetworkMap scoped={scoped} selected={rootId} onSelect={openNode} refreshKey={links} onTouch={setHeld} />

      {root ? <>
        <Section title="Connections" link={types.length > 1 || filter ? (filter ? `Showing: ${filter}` : "Filter") : undefined} onLink={() => setDialog({ kind: "filter" })} />
        {visible.map((item) => <Row key={item.id} title={item.relatedNodeTitle} meta={`${item.direction === "outgoing" ? "→" : "←"} ${item.relationshipType} · ${titleCase(typeName(item.relatedNodeType))}`}
          onPress={() => openNode(item.relatedNodeId)}
          right={<Pressable accessibilityRole="button" accessibilityLabel={`Edit connection to ${item.relatedNodeTitle}`} hitSlop={12}
            onPress={() => setDialog({ kind: "edit", link: item, type: item.relationshipType })}><Text style={ui.link}>Edit</Text></Pressable>} />)}
        {!visible.length ? <Text style={ui.muted}>No connections added yet.</Text> : null}
        <Button label="Add a connection" onPress={() => setDialog({ kind: "add", targetId: null, type: "related to", picking: false })} />
        {derived.length ? <Collapsible title={`Related automatically (${derived.length})`}>
          {derived.slice(0, 20).map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => openNode(item.id)} />)}
          {derived.length > 20 ? <Text style={ui.muted}>And {derived.length - 20} more, shown on the map.</Text> : null}
        </Collapsible> : null}
        <Collapsible title="Explore further out">
          <NeighbourTree key={root.id} nodeId={root.id} refreshKey={links} onFocus={openNode} />
        </Collapsible>
      </> : null}

      <NodePicker visible={dialog?.kind === "root"} title="Focus on…" options={options} onPick={openNode} onClose={close} />
      <NodePicker visible={dialog?.kind === "add" && dialog.picking} title="Connect to…" options={options.filter((item) => item.id !== rootId)}
        onPick={(targetId) => setDialog((current) => current?.kind === "add" ? { ...current, targetId, picking: false } : current)}
        onClose={() => setDialog((current) => current?.kind === "add" ? { ...current, picking: false } : current)} />
      <Sheet visible={dialog?.kind === "add" && !dialog.picking} title={`Connect ${root?.title ?? ""}`} onClose={close}>
        {dialog?.kind === "add" ? <>
          <View style={ui.row}><Chip label={nodes.find((node) => node.id === dialog.targetId)?.title ?? "Choose an item"} selected={Boolean(dialog.targetId)}
            onPress={() => setDialog({ ...dialog, picking: true })} /></View>
          <Types value={dialog.type} onChange={(type) => setDialog({ ...dialog, type })} />
          {problem}
          <Button label="Create connection" onPress={() => void change(async () => {
            if (!dialog.targetId) throw new Error("Choose what to connect to.");
            await createRelationship(db, { sourceId: rootId!, targetId: dialog.targetId, relationshipType: dialog.type });
          })} />
        </> : null}
      </Sheet>
      <Sheet visible={dialog?.kind === "edit"} title={dialog?.kind === "edit" ? dialog.link.relatedNodeTitle : ""} onClose={close}>
        {dialog?.kind === "edit" ? <>
          <Types value={dialog.type} onChange={(type) => setDialog({ ...dialog, type })} />
          {problem}
          <Button label="Save" onPress={() => void change(() => updateRelationship(db, dialog.link.id, dialog.type))} />
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => Alert.alert("Remove this connection?", "Both items stay. The removal is kept in the change history.", [
            { text: "Cancel", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => void change(() => deleteRelationship(db, dialog.link.id)) },
          ])}><Text style={[ui.link, { color: color.danger }]}>Remove connection</Text></Pressable>
        </> : null}
      </Sheet>
      <Sheet visible={dialog?.kind === "filter"} title="Show which type" onClose={close}>
        <View style={ui.row}>{[null, ...types].map((type) => <Chip key={type ?? "all"} label={type ?? "All types"} selected={filter === type}
          onPress={() => { setFilter(type); close(); }} />)}</View>
      </Sheet>
    </Screen>
  );
}
