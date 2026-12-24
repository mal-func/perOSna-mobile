import { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { formatAmount, listResourceTypes, removeResourceEntry, resourceReport, TIME } from "../db/resources";
import { loadTree, sharedRelations } from "../db/views";
import { LogResourceSheet } from "./LogResourceSheet";
import { Chip, Row, ui, useData } from "./ui";

/** Resource use on an action, plus related items derived from shared resources. */
export function Involved({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const { data, error, act, reload } = useData(async () => {
    const tree = await loadTree(db);
    return {
      types: await listResourceTypes(db),
      report: await resourceReport(db, tree, nodeId),
      shared: await sharedRelations(db, tree, nodeId),
    };
  }, [db, nodeId]);
  if (!data) return error ? <Text style={ui.error}>{error}</Text> : null;

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Resources</Text>
      <Text style={ui.muted}>Time tracked: {formatAmount(undefined, TIME, data.report.total[TIME] ?? 0)}</Text>
      {!archived ? <Chip label="+ Log resource" onPress={() => setAdding(true)} /> : null}
      {data.report.entries.map((entry) => {
        const type = data.types.find((item) => item.id === entry.resource_type_id);
        return <Row key={entry.id} title={`${type?.name ?? "Resource"}: ${formatAmount(type, entry.resource_type_id, entry.amount)}`} meta={entry.note}
          right={archived ? null : <Chip label="Remove" onPress={() => void act(() => removeResourceEntry(db, entry.id))} />} />;
      })}
      {data.shared.length ? <Text style={ui.muted}>Related through shared resource use</Text> : null}
      {data.shared.map((item) => <Row key={item.id} title={item.title} meta={item.reason} onPress={() => router.push(`/node/${item.id}`)} />)}
      {!data.report.entries.length && !data.shared.length ? <Text style={ui.muted}>No additional resource use logged.</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <LogResourceSheet visible={adding} contextId={nodeId} onClose={() => setAdding(false)} onSaved={() => void reload()} />
    </View>
  );
}
