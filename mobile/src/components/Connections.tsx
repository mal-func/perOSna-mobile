import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { createRelationship, deleteRelationship, listNodeRelationships } from "../db/repository";
import { RELATION_TYPES } from "../relationships";
import { typeLabel } from "./Hierarchy";
import { NodePicker } from "./NodePicker";
import { Button, Chip, Row, Sheet, ui, useData } from "./ui";

/** The links drawn to and from one item, added and removed right where it is. */
export function Connections({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [step, setStep] = useState<"kind" | "item" | null>(null);
  const [type, setType] = useState(RELATION_TYPES[0]!);
  const [incoming, setIncoming] = useState(false);
  const { data, error, act } = useData(async () => ({
    links: (await listNodeRelationships(db, nodeId)).filter((item) => !["contains", "part of"].includes(item.relationshipType)),
    nodes: await db.getAllAsync<{ id: string; title: string; node_type: string }>(
      "SELECT id, title, node_type FROM memory_nodes WHERE status = 'active' AND id <> ? ORDER BY title COLLATE NOCASE", nodeId),
  }), [db, nodeId]);

  const add = (other: string) => {
    setStep(null);
    void act(() => createRelationship(db, { sourceId: incoming ? other : nodeId, targetId: incoming ? nodeId : other, relationshipType: type }));
  };

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Connections</Text>
      {data?.links.map((link) => <Row key={`${link.id}:${link.direction}`} title={link.relatedNodeTitle}
        meta={`${link.direction === "outgoing" ? `This ${link.relationshipType}` : `${link.relationshipType} this`} · ${typeLabel(link.relatedNodeType)}`}
        onPress={() => router.push(`/node/${link.relatedNodeId}`)}
        right={archived ? null : <Chip label="Remove" onPress={() => Alert.alert("Remove this connection?", `${link.relatedNodeTitle} stays; only the link goes.`, [
          { text: "Keep", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void act(() => deleteRelationship(db, link.id)) },
        ])} />} />)}
      {data && !data.links.length ? <Text style={ui.muted}>Nothing linked yet.</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {!archived ? <View style={ui.row}><Chip label="+ Connection" onPress={() => setStep("kind")} /></View> : null}
      <Sheet visible={step === "kind"} title="Add a connection" onClose={() => setStep(null)}>
        <View style={ui.row}>
          <Chip label="From this item" selected={!incoming} onPress={() => setIncoming(false)} />
          <Chip label="To this item" selected={incoming} onPress={() => setIncoming(true)} />
        </View>
        <View style={ui.row}>{RELATION_TYPES.map((value) => <Chip key={value} label={value} selected={type === value} onPress={() => setType(value)} />)}</View>
        <Button label="Choose the other item" onPress={() => setStep("item")} />
      </Sheet>
      <NodePicker visible={step === "item"} title={incoming ? `… ${type} this` : `This ${type} …`} onClose={() => setStep(null)} onPick={add}
        options={(data?.nodes ?? []).map((node) => ({ id: node.id, title: node.title, meta: typeLabel(node.node_type) }))} />
    </View>
  );
}
