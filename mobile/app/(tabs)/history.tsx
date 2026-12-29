import { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { Button, Row, Screen, ui, useData, when } from "../../src/components/ui";
import { history, loadTree } from "../../src/db/views";

export default function HistoryScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [limit, setLimit] = useState(100);
  const { data, error } = useData(async () => history(db, await loadTree(db), null, limit), [db, limit]);
  return (
    <Screen title="History" subtitle="A log of every change on this phone" back={() => router.back()}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {data?.map((entry) => <Row key={entry.id} title={entry.title || entry.eventType} meta={`${when(entry.occurredAt)} · ${entry.eventType}`}
        onPress={entry.nodeId ? () => router.push(`/node/${entry.nodeId}`) : undefined} />)}
      {data?.length === limit ? <Button subtle label="Show more" onPress={() => setLimit(limit + 100)} /> : null}
    </Screen>
  );
}
