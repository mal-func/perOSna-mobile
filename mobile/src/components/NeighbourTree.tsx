import { t } from "../theme";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import { listNodeRelationships, type LocalRelationship } from "../db/repository";
import { Chip, ui } from "./ui";

const MAX_DEPTH = 4;

/** Expandable multi-hop view. Items already on the path are skipped so cycles cannot recurse. */
export function NeighbourTree({ nodeId, path = [], refreshKey, onFocus }: {
  nodeId: string; path?: string[]; refreshKey: unknown; onFocus: (id: string) => void;
}) {
  const db = useSQLiteContext();
  const [links, setLinks] = useState<LocalRelationship[]>([]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let current = true;
    void listNodeRelationships(db, nodeId).then((rows) => { if (current) setLinks(rows); });
    return () => { current = false; };
  }, [db, nodeId, refreshKey]);
  const trail = [...path, nodeId];
  const visible = links.filter((link) => !trail.includes(link.relatedNodeId));
  if (!visible.length) return <Text style={ui.muted}>No further connections.</Text>;
  const toggle = (id: string) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <View style={{ gap: 7 }}>
      {visible.map((link) => <View key={link.id} style={{ gap: 7 }}>
        <View style={ui.row}>
          {trail.length < MAX_DEPTH ? <Chip label={open.has(link.id) ? "−" : "+"} selected={open.has(link.id)} onPress={() => toggle(link.id)} /> : null}
          <Pressable style={{ flex: 1 }} onPress={() => onFocus(link.relatedNodeId)}>
            <Text style={ui.text}>{link.relatedNodeTitle}</Text>
            <Text style={ui.muted}>{link.direction === "outgoing" ? "→" : "←"} {link.relationshipType}</Text>
          </Pressable>
        </View>
        {open.has(link.id) ? <View style={{ paddingLeft: 18, borderLeftWidth: 1, borderLeftColor: t("#35434A") }}>
          <NeighbourTree nodeId={link.relatedNodeId} path={trail} refreshKey={refreshKey} onFocus={onFocus} />
        </View> : null}
      </View>)}
    </View>
  );
}
