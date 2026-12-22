import { useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { createNode, listWorkspaceNodes } from "../db/repository";

type NodeItem = { id: string; node_type: string; title: string; description: string | null; status: string; updated_at: string; properties_json: string };
type Props = { eyebrow: string; title: string; description: string; nodeTypes: string[]; createType: string };

const label = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

const readProperty = (json: string, key: string): string => {
  try {
    const parsed: unknown = JSON.parse(json || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    const value = (parsed as Record<string, unknown>)[key];
    return typeof value === "string" ? value : "";
  } catch { return ""; }
};

export function NodeWorkspace({ eyebrow, title, description, nodeTypes, createType }: Props) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [items, setItems] = useState<NodeItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeType, setActiveType] = useState(createType);
  const [query, setQuery] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const requestRevision = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestRevision.current;
    setLoadingMore(false);
    try {
      const page = await listWorkspaceNodes(db, nodeTypes, { query, limit: 100, offset: 0 });
      if (requestId !== requestRevision.current) return;
      setItems(page.items);
      setHasMore(page.hasMore);
      setError(null);
    } catch (cause) {
      if (requestId === requestRevision.current) {
        setError(cause instanceof Error ? cause.message : "Could not load this workspace.");
      }
    }
  }, [db, nodeTypes.join("|"), query]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const visible = items;

  const loadMore = async () => {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    const requestId = requestRevision.current;
    try {
      const page = await listWorkspaceNodes(db, nodeTypes, { query, limit: 100, offset: items.length });
      if (requestId !== requestRevision.current) return;
      setItems((current) => [...current, ...page.items]);
      setHasMore(page.hasMore);
    } catch (cause) {
      if (requestId === requestRevision.current) setError(cause instanceof Error ? cause.message : "Could not load more items.");
    } finally {
      if (requestId === requestRevision.current) setLoadingMore(false);
    }
  };

  const save = async () => {
    try {
      await createNode(db, { nodeType: activeType, title: draftTitle, description: draftDescription });
      setDraftTitle("");
      setDraftDescription("");
      setCreating(false);
      setError(null);
      setMessage(`${label(activeType)} added to your workspace.`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create item.");
    }
  };

  const activeCount = items.filter((item) => item.status === "active").length;
  const archivedCount = items.length - activeCount;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.heading}>{title}</Text>
      <Text style={styles.description}>{description}</Text>

      <View style={styles.stats}>
        <View style={styles.stat}><Text style={styles.statValue}>{activeCount}</Text><Text style={styles.statLabel}>ACTIVE SHOWN</Text></View>
        <View style={styles.stat}><Text style={styles.statValue}>{archivedCount}</Text><Text style={styles.statLabel}>ARCHIVED SHOWN</Text></View>
        <View style={styles.stat}><Text style={styles.statValue}>{items.length}</Text><Text style={styles.statLabel}>LOADED</Text></View>
      </View>

      <Pressable onPress={() => { setCreating((value) => !value); setError(null); }} style={styles.createButton}>
        <Text style={styles.createButtonText}>{creating ? "Close" : `+ Add ${label(createType).toLowerCase()}`}</Text>
      </Pressable>
      {creating ? <View style={styles.panel}>
        <Text style={styles.panelTitle}>Create an item</Text>
        {nodeTypes.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {nodeTypes.map((type) => <Pressable key={type} onPress={() => setActiveType(type)} style={[styles.chip, activeType === type && styles.chipActive]}>
            <Text style={[styles.chipText, activeType === type && styles.chipTextActive]}>{label(type)}</Text>
          </Pressable>)}
        </ScrollView> : null}
        <TextInput value={draftTitle} onChangeText={setDraftTitle} placeholder={`${label(activeType)} title`} placeholderTextColor="#77757D" style={styles.input} />
        <TextInput value={draftDescription} onChangeText={setDraftDescription} placeholder="Context, details or notes (optional)" placeholderTextColor="#77757D" multiline style={[styles.input, styles.multiline]} />
        <Pressable onPress={() => void save()} disabled={!draftTitle.trim()} style={[styles.saveButton, !draftTitle.trim() && styles.disabled]}>
          <Text style={styles.saveButtonText}>Create item</Text>
        </Pressable>
      </View> : null}
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <TextInput value={query} onChangeText={setQuery} placeholder={`Search ${title.toLowerCase()}…`} placeholderTextColor="#77757D" style={styles.search} />
      <View style={styles.listHeader}><Text style={styles.sectionTitle}>Your {title.toLowerCase()}</Text><Text style={styles.count}>{visible.length}</Text></View>
      {visible.map((item) => <Pressable key={item.id} onPress={() => router.push(`/node/${item.id}`)} style={styles.item}>
        <View style={styles.itemTop}>
          <View style={styles.itemMain}>
            <Text style={styles.itemTitle}>{item.title}</Text>
            <Text style={styles.itemType}>{label(item.node_type)} · {item.status}</Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </View>
        {item.node_type === "person" && readProperty(item.properties_json, "followUpDate") ? <Text style={styles.updated}>FOLLOW UP · {readProperty(item.properties_json, "followUpDate")}</Text> : null}
        {item.node_type === "person" && readProperty(item.properties_json, "preferredContact") ? <Text style={styles.itemDescription}>Contact · {readProperty(item.properties_json, "preferredContact")}</Text> : null}
        {["event", "moment"].includes(item.node_type) && readProperty(item.properties_json, "eventDate") ? <Text style={styles.updated}>{readProperty(item.properties_json, "milestoneStatus") || "planned"} · {readProperty(item.properties_json, "eventDate")}</Text> : null}
        {["task", "action"].includes(item.node_type) && readProperty(item.properties_json, "dueDate") ? <Text style={styles.updated}>DUE · {readProperty(item.properties_json, "dueDate")}</Text> : null}
        {item.description ? <Text numberOfLines={3} style={styles.itemDescription}>{item.description}</Text> : null}
        <Text style={styles.updated}>Updated {new Date(item.updated_at).toLocaleDateString()}</Text>
      </Pressable>)}
      {hasMore ? <Pressable onPress={() => void loadMore()} disabled={loadingMore} style={styles.loadMore}><Text style={styles.loadMoreText}>{loadingMore ? "Loading…" : "Load more"}</Text></Pressable> : null}
      {visible.length === 0 ? <View style={styles.empty}><Text style={styles.emptyTitle}>Nothing here yet</Text><Text style={styles.emptyText}>Add an item or create one in Library. Items stay connected to the same PerOSna graph.</Text></View> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#111115" },
  content: { padding: 20, paddingTop: 58, paddingBottom: 48, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2, fontWeight: "800" },
  heading: { color: "#F3F0EA", fontSize: 30, fontWeight: "700" },
  description: { color: "#9B98A1", fontSize: 13, lineHeight: 20 },
  stats: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, padding: 14, borderRadius: 14, backgroundColor: "#1B1B21", borderWidth: 1, borderColor: "#303036", gap: 4 },
  statValue: { color: "#F3F0EA", fontSize: 22, fontWeight: "700" },
  statLabel: { color: "#77757D", fontSize: 9, letterSpacing: 1.3, fontWeight: "700" },
  createButton: { backgroundColor: "#D9B77E", borderRadius: 12, padding: 14, alignItems: "center" },
  createButtonText: { color: "#201B14", fontWeight: "800", fontSize: 13 },
  panel: { backgroundColor: "#1B1B21", borderColor: "#383840", borderWidth: 1, borderRadius: 14, padding: 14, gap: 12 },
  panelTitle: { color: "#F3F0EA", fontWeight: "700", fontSize: 15 },
  chips: { gap: 8 },
  chip: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 20, backgroundColor: "#292930" },
  chipActive: { backgroundColor: "#D9B77E" },
  chipText: { color: "#B8B5BD", fontSize: 11, fontWeight: "600" },
  chipTextActive: { color: "#201B14" },
  input: { backgroundColor: "#111115", borderWidth: 1, borderColor: "#3A3941", borderRadius: 10, padding: 12, color: "#F3F0EA", fontSize: 14 },
  multiline: { minHeight: 76, textAlignVertical: "top" },
  saveButton: { backgroundColor: "#D9B77E", padding: 12, borderRadius: 10, alignItems: "center" },
  disabled: { opacity: 0.4 },
  saveButtonText: { color: "#201B14", fontWeight: "800" },
  success: { color: "#8BC9A0", fontSize: 12 },
  error: { color: "#E28E8E", fontSize: 12 },
  search: { backgroundColor: "#1B1B21", borderWidth: 1, borderColor: "#303036", borderRadius: 12, padding: 13, color: "#F3F0EA" },
  listHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  sectionTitle: { color: "#F3F0EA", fontSize: 17, fontWeight: "700" },
  count: { color: "#D9B77E", fontSize: 12, fontWeight: "700" },
  item: { backgroundColor: "#1B1B21", borderWidth: 1, borderColor: "#303036", borderRadius: 14, padding: 14, gap: 8 },
  itemTop: { flexDirection: "row", alignItems: "center" },
  itemMain: { flex: 1, gap: 4 },
  itemTitle: { color: "#F3F0EA", fontSize: 15, fontWeight: "700" },
  itemType: { color: "#D9B77E", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.8 },
  chevron: { color: "#77757D", fontSize: 24 },
  itemDescription: { color: "#A8A5AE", fontSize: 12, lineHeight: 18 },
  updated: { color: "#77757D", fontSize: 10 },
  loadMore: { alignSelf: "center", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, borderWidth: 1, borderColor: "#514B40", backgroundColor: "#242329" },
  loadMoreText: { color: "#D9B77E", fontSize: 11, fontWeight: "700" },
  empty: { padding: 22, borderRadius: 14, backgroundColor: "#1B1B21", alignItems: "center", gap: 8 },
  emptyTitle: { color: "#F3F0EA", fontWeight: "700" },
  emptyText: { color: "#92909A", fontSize: 12, textAlign: "center", lineHeight: 18 },
});
