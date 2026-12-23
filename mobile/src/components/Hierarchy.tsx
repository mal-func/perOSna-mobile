import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  getBreadcrumbs, listChildren, listParentCandidates, moveNode, type HierarchyItem,
} from "../db/repository";

export const typeLabel = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export function HierarchyRow({ item, onPress }: { item: HierarchyItem; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{item.title}</Text>
        <Text style={styles.meta}>
          {typeLabel(item.node_type)}
          {item.completed_at ? " · completed" : ""}
          {item.status !== "active" ? ` · ${item.status}` : ""}
          {item.child_count ? ` · ${item.child_count} inside` : ""}
        </Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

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

export function ChildList({ nodeId, refreshKey }: { nodeId: string; refreshKey: unknown }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [limit, setLimit] = useState(50);
  const [result, setResult] = useState<{ items: HierarchyItem[]; hasMore: boolean }>({ items: [], hasMore: false });
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    listChildren(db, nodeId, { query, includeArchived, limit })
      .then((next) => { setResult(next); setError(null); })
      .catch(() => setError("Could not load the items inside this one."));
  }, [db, nodeId, query, includeArchived, limit, refreshKey]));

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={styles.title}>Inside this item</Text>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: includeArchived }} hitSlop={8} onPress={() => setIncludeArchived((value) => !value)}>
          <Text style={styles.link}>{includeArchived ? "Hide archived" : "Show archived"}</Text>
        </Pressable>
      </View>
      <TextInput value={query} onChangeText={setQuery} placeholder="Filter by title" placeholderTextColor="#77757D" style={styles.input} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {result.items.map((item) => <HierarchyRow key={item.id} item={item} onPress={() => router.push(`/node/${item.id}`)} />)}
      {!result.items.length && !error ? <Text style={styles.meta}>{query ? "Nothing matches that filter." : "Nothing is inside this item yet."}</Text> : null}
      {result.hasMore ? <Pressable onPress={() => setLimit((value) => value + 50)} style={styles.button}><Text style={styles.link}>Show more</Text></Pressable> : null}
    </View>
  );
}

export function MoveControl({ nodeId, nodeType, onMoved }: { nodeId: string; nodeType: string; onMoved: () => void }) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<Array<{ id: string; title: string; node_type: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  if (nodeType === "life_area") return null;

  const toggle = async () => {
    if (open) { setOpen(false); return; }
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

  const term = query.trim().toLocaleLowerCase();
  const matches = candidates.filter((item) => item.title.toLocaleLowerCase().includes(term));

  return (
    <View style={styles.section}>
      <Pressable accessibilityRole="button" onPress={() => void toggle()} style={styles.button}>
        <Text style={styles.link}>{open ? "Cancel move" : "Move to another parent"}</Text>
      </Pressable>
      {open ? <>
        <TextInput value={query} onChangeText={setQuery} placeholder="Find a parent" placeholderTextColor="#77757D" style={styles.input} />
        {matches.slice(0, 30).map((item) => (
          <Pressable key={item.id} onPress={() => move(item.id, item.title)} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{item.title}</Text>
              <Text style={styles.meta}>{typeLabel(item.node_type)}</Text>
            </View>
          </Pressable>
        ))}
        {matches.length > 30 ? <Text style={styles.meta}>Type to narrow {matches.length} choices.</Text> : null}
        {!matches.length ? <Text style={styles.meta}>No item can be this one’s parent.</Text> : null}
        {nodeType !== "activity" ? <Pressable onPress={() => move(null, "")} style={styles.button}><Text style={styles.link}>Remove parent</Text></Pressable> : null}
      </> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  crumbs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  crumb: { color: "#D9B77E", fontSize: 12, paddingVertical: 4 },
  section: { gap: 8 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: "#EAE5DC", fontSize: 15, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", minHeight: 48, gap: 8, backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  rowTitle: { color: "#F4F1EA", fontSize: 13, fontWeight: "600" },
  meta: { color: "#96939B", fontSize: 11, marginTop: 2 },
  chevron: { color: "#D9B77E", fontSize: 20 },
  input: { color: "#F4F1EA", backgroundColor: "#151419", borderWidth: 1, borderColor: "#39363F", borderRadius: 9, paddingHorizontal: 11, minHeight: 44, fontSize: 12 },
  button: { minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: "#302F36", borderRadius: 9 },
  link: { color: "#D9B77E", fontSize: 12, fontWeight: "600" },
  error: { color: "#E7A19A", fontSize: 11 },
});
