import { t } from "../../src/theme";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, KeyboardAvoidingView } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { searchLocalNodes } from "../../src/db/repository";
import { listItems, type Item } from "../../src/db/items";
import { listPeople, type Person } from "../../src/db/people";
import { lastWorkedByNode, loadTree, pathLabel, subtree, type Tree } from "../../src/db/views";

type SearchResult = {
  id: string;
  node_type: string;
  title: string;
  description: string | null;
  status: string;
  created_at: string;
  updated_at: string;
};
type RelatedNode = { id: string; title: string; node_type: string; relationship_type: string; direction: "outgoing" | "incoming" };

const TYPE_LABELS: Record<string, string> = {
  life_area: "Life area", activity: "Activity", action: "Action", note: "Note", idea: "Idea",
};

export default function SearchScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { scopeNodeId: scopeParam } = useLocalSearchParams<{ scopeNodeId?: string }>();
  // An empty value means "everything": it clears a scope left over from an earlier visit.
  const scopeNodeId = typeof scopeParam === "string" && scopeParam ? scopeParam : undefined;
  const [scopeTitle, setScopeTitle] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [related, setRelated] = useState<RelatedNode[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedType, setSelectedType] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tree, setTree] = useState<Tree | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    let current = true;
    if (!query.trim() || scopeNodeId || selectedType) { setItems([]); return; }
    void listItems(db, query).then((found) => { if (current) setItems(found.slice(0, 20)); }).catch(() => undefined);
    return () => { current = false; };
  }, [db, query, scopeNodeId, selectedType]);
  useEffect(() => {
    let current = true;
    if (!query.trim() || scopeNodeId) { setPeople([]); return; }
    void listPeople(db, query).then((found) => { if (current) setPeople(found.slice(0, 20)); }).catch(() => undefined);
    return () => { current = false; };
  }, [db, query, scopeNodeId]);
  const [worked, setWorked] = useState<Map<string, string>>(new Map());
  useFocusEffect(useCallback(() => {
    void loadTree(db).then(setTree).catch(() => setTree(null));
    void lastWorkedByNode(db).then(setWorked).catch(() => undefined);
  }, [db]));
  const lastActive = (id: string): string | null => {
    const latest = tree ? [...subtree(tree, id)].flatMap((node) => worked.get(node) ?? []).sort().at(-1) : undefined;
    return latest ? `last active ${new Date(latest).toLocaleDateString()}` : null;
  };
  const searchRevision = useRef(0);
  const relationshipRevision = useRef(0);

  useEffect(() => {
    let current = true;
    if (!scopeNodeId) {
      setScopeTitle(null);
      return () => { current = false; };
    }
    void db.getFirstAsync<{ title: string }>(
      "SELECT title FROM memory_nodes WHERE id = ?",
      scopeNodeId,
    ).then((row) => {
      if (current) setScopeTitle(row?.title ?? "Unavailable item");
    }).catch(() => {
      if (current) setScopeTitle("Unavailable item");
    });
    return () => { current = false; };
  }, [db, scopeNodeId]);

  const runSearch = useCallback(async (term: string, archived: boolean, typeFilter: string | null = selectedType) => {
    const requestId = ++searchRevision.current;
    const normalized = term.trim();
    if (!normalized) {
      setResults([]);
      setHasMore(false);
      setLoadingMore(false);
      setSelected(null);
      setRelated([]);
      setError(null);
      setLoading(false);
      relationshipRevision.current += 1;
      return;
    }
    setLoading(true);
    try {
      const rows = await searchLocalNodes(db, normalized, {
        includeArchived: archived,
        scopeNodeId,
        nodeTypes: typeFilter ? [typeFilter] : undefined,
        limit: 101,
        offset: 0,
      });
      if (requestId !== searchRevision.current) return;
      setResults(rows.slice(0, 100));
      setHasMore(rows.length > 100);
      setError(null);
      if (selected && !rows.some((item) => item.id === selected.id)) {
        setSelected(null);
        setRelated([]);
      }
    } catch (cause) {
      if (requestId === searchRevision.current) {
        setError(cause instanceof Error ? cause.message : "Search failed.");
      }
    } finally {
      if (requestId === searchRevision.current) setLoading(false);
    }
  }, [db, selected, scopeNodeId, selectedType]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || !query.trim()) return;
    const requestId = searchRevision.current;
    setLoadingMore(true);
    try {
      const rows = await searchLocalNodes(db, query, {
        includeArchived, scopeNodeId, nodeTypes: selectedType ? [selectedType] : undefined, limit: 101, offset: results.length,
      });
      if (requestId !== searchRevision.current) return;
      setResults((current) => [...current, ...rows.slice(0, 100)]);
      setHasMore(rows.length > 100);
      setError(null);
    } catch (cause) {
      if (requestId === searchRevision.current) {
        setError(cause instanceof Error ? cause.message : "Could not load more search results.");
      }
    } finally {
      if (requestId === searchRevision.current) setLoadingMore(false);
    }
  }, [db, hasMore, loadingMore, query, includeArchived, scopeNodeId, selectedType, results.length]);

  useFocusEffect(useCallback(() => {
    void runSearch(query, includeArchived);
  }, [runSearch, query, includeArchived]));

  const openResult = async (item: SearchResult) => {
    const requestId = ++relationshipRevision.current;
    setSelected(item);
    setRelated([]);
    try {
      const rows = await db.getAllAsync<{
        id: string; title: string; node_type: string; relationship_type: string; direction: "outgoing" | "incoming";
      }>(
        `SELECT n.id, n.title, n.node_type, r.relationship_type, 'outgoing' AS direction
           FROM memory_relationships r JOIN memory_nodes n ON n.id = r.target_id
          WHERE r.source_id = ?
          UNION ALL
         SELECT n.id, n.title, n.node_type, r.relationship_type, 'incoming' AS direction
           FROM memory_relationships r JOIN memory_nodes n ON n.id = r.source_id
          WHERE r.target_id = ?
          ORDER BY direction, relationship_type, title COLLATE NOCASE`,
        item.id, item.id,
      );
      if (requestId === relationshipRevision.current) setRelated(rows);
    } catch (cause) {
      if (requestId === relationshipRevision.current) {
        setError(cause instanceof Error ? cause.message : "Could not load relationships.");
        setRelated([]);
      }
    }
  };

  const grouped = useMemo(() => {
    const groups = new Map<string, SearchResult[]>();
    for (const item of results) {
      const list = groups.get(item.node_type) ?? [];
      list.push(item);
      groups.set(item.node_type, list);
    }
    return [...groups.entries()].sort(([a], [b]) => (TYPE_LABELS[a] ?? a).localeCompare(TYPE_LABELS[b] ?? b));
  }, [results]);

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Text style={styles.heading}>Search</Text>
      {scopeNodeId ? (
        <View style={styles.scopeRow}>
          <Text style={styles.scopeText}>Within {scopeTitle ?? "selected item"} and its descendants</Text>
          <Pressable onPress={() => router.replace({ pathname: "/(tabs)/search", params: { scopeNodeId: "" } })}><Text style={styles.clear}>Search everything</Text></Pressable>
        </View>
      ) : null}
      <View style={styles.searchBox}>
        <Text style={styles.searchGlyph}>⌕</Text>
        <TextInput value={query} onChangeText={(value) => { setQuery(value); void runSearch(value, includeArchived); }}
          placeholder="Search your memory…" placeholderTextColor={t("#929B9A")} style={styles.searchInput}
          autoCapitalize="none" returnKeyType="search" />
        {query.length > 0 ? <Pressable onPress={() => { searchRevision.current += 1; relationshipRevision.current += 1; setQuery(""); setResults([]); setHasMore(false); setSelected(null); setRelated([]); setLoading(false); setLoadingMore(false); }}><Text style={styles.clear}>Clear</Text></Pressable> : null}
      </View>
      <Pressable onPress={() => { const next = !includeArchived; setIncludeArchived(next); void runSearch(query, next); }} style={styles.filterRow}>
        <View style={[styles.checkbox, includeArchived && styles.checkboxOn]} />
        <Text style={styles.filterText}>Include archived and inactive items</Text>
      </Pressable>
      <View style={styles.typeFilterHeader}>
        <Text style={styles.filterText}>FILTER BY TYPE</Text>
        <Text style={styles.filterText}>{selectedType ? TYPE_LABELS[selectedType] : "All types"}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeFilters}>
        <Pressable onPress={() => { setSelectedType(null); void runSearch(query, includeArchived, null); }}
          style={[styles.typeChip, selectedType === null && styles.typeChipActive]}>
          <Text style={[styles.typeChipText, selectedType === null && styles.typeChipTextActive]}>All</Text>
        </Pressable>
        {Object.entries(TYPE_LABELS).map(([type, name]) => (
          <Pressable key={type} onPress={() => { setSelectedType(type); void runSearch(query, includeArchived, type); }}
            style={[styles.typeChip, selectedType === type && styles.typeChipActive]}>
            <Text style={[styles.typeChipText, selectedType === type && styles.typeChipTextActive]}>{name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {loading ? <Text style={styles.meta}>Searching…</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {query.trim() ? <Text style={styles.resultCount}>{results.length} result{results.length === 1 ? "" : "s"}</Text> : null}
      {items.length ? <View style={styles.group}>
        <Text style={styles.groupTitle}>Items <Text style={styles.groupCount}>{items.length}</Text></Text>
        {items.map((item) => <Pressable key={item.id} onPress={() => router.push({ pathname: "/item/[id]", params: { id: item.id } })} style={styles.result}>
          <View style={styles.resultMain}><Text style={styles.resultTitle}>{item.name}</Text>
            <Text style={styles.resultMeta}>{[item.category, `${item.actions} actions`].filter(Boolean).join(" · ")}</Text></View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>)}
      </View> : null}
      {people.length ? <View style={styles.group}>
        <Text style={styles.groupTitle}>People <Text style={styles.groupCount}>{people.length}</Text></Text>
        {people.map((person) => <Pressable key={person.id} onPress={() => router.push({ pathname: "/person/[id]", params: { id: person.id } })} style={styles.result}>
          <View style={styles.resultMain}><Text style={styles.resultTitle}>{person.name}</Text>
            <Text style={styles.resultMeta}>{person.actions} associated actions</Text></View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>)}
      </View> : null}
      {grouped.map(([type, items]) => (
        <View key={type} style={styles.group}>
          <Text style={styles.groupTitle}>{TYPE_LABELS[type] ?? type.replace(/_/g, " ")} <Text style={styles.groupCount}>{items.length}</Text></Text>
          {items.map((item) => (
            <Pressable key={item.id} onPress={() => void openResult(item)} style={[styles.result, selected?.id === item.id && styles.resultSelected]}>
              <View style={styles.resultMain}>
                <Text style={styles.resultTitle}>{item.title}</Text>
                {item.description ? <Text numberOfLines={2} style={styles.resultDescription}>{item.description}</Text> : null}
                <Text style={styles.resultMeta}>{[tree && pathLabel(tree, item.id), item.status, lastActive(item.id) ?? `updated ${new Date(item.updated_at).toLocaleDateString()}`].filter(Boolean).join(" · ")}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          ))}
        </View>
      ))}
      {hasMore ? (
        <Pressable onPress={() => void loadMore()} disabled={loadingMore} style={styles.loadMore}>
          <Text style={styles.loadMoreText}>{loadingMore ? "Loading more…" : "Load more results"}</Text>
        </Pressable>
      ) : null}
      {query.trim() && !loading && results.length === 0 && items.length === 0 && people.length === 0 && !error ? <View style={styles.empty}><Text style={styles.emptyTitle}>No matching results</Text><Text style={styles.meta}>Try a broader term or include archived items.</Text></View> : null}
      {!query.trim() ? <View style={styles.empty}><Text style={styles.emptyTitle}>Search your whole memory</Text><Text style={styles.meta}>Life areas, activities, actions, notes, ideas, items and people.</Text></View> : null}

      {selected ? <View style={styles.detail}>
        <Text style={styles.detailEyebrow}>SELECTED ITEM · {TYPE_LABELS[selected.node_type] ?? selected.node_type}</Text>
        <Text style={styles.detailTitle}>{selected.title}</Text>
        <Pressable onPress={() => router.push(`/node/${selected.id}`)} style={styles.openItemButton}><Text style={styles.openItemText}>Open full item</Text></Pressable>
        {selected.description ? <Text style={styles.detailDescription}>{selected.description}</Text> : null}
        <Text style={styles.detailMeta}>Created {new Date(selected.created_at).toLocaleString()}</Text>
        <Text style={styles.sectionTitle}>Connected items</Text>
        {related.length ? related.map((item) => (
          <Pressable key={item.id + item.direction} style={styles.relatedRow} onPress={() => {
            const next = results.find((result) => result.id === item.id);
            if (next) void openResult(next);
            else {
              setQuery(item.title);
              void runSearch(item.title, includeArchived);
            }
          }}>
            <Text style={styles.relatedDirection}>{item.direction === "outgoing" ? "TO" : "FROM"}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.relatedTitle}>{item.title}</Text>
              <Text style={styles.resultMeta}>{item.relationship_type.replace(/_/g, " ")} · {TYPE_LABELS[item.node_type] ?? item.node_type}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        )) : <Text style={styles.meta}>No relationships recorded for this item.</Text>}
      </View> : null}
    </ScrollView></KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t("#111923") },
  content: { padding: 22, paddingTop: 64, paddingBottom: 44, gap: 13 },
  eyebrow: { color: t("#D47A48"), fontSize: 9, letterSpacing: 1.8, fontWeight: "700" },
  heading: { color: t("#F0E5D2"), fontSize: 32, fontWeight: "700" },
  description: { color: t("#929B9A"), fontSize: 12, lineHeight: 18 },
  scopeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, backgroundColor: t("#22313A"), borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9 },
  scopeText: { color: t("#D47A48"), fontSize: 10, flex: 1 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: t("#19242D"), borderColor: t("#35434A"), borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, minHeight: 50 },
  searchGlyph: { color: t("#D47A48"), fontSize: 23 },
  searchInput: { flex: 1, color: t("#F0E5D2"), fontSize: 13, paddingVertical: 10 },
  clear: { color: t("#D47A48"), fontSize: 10, fontWeight: "600" },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 3 },
  checkbox: { width: 15, height: 15, borderRadius: 4, borderWidth: 1, borderColor: t("#4A5A62") },
  checkboxOn: { backgroundColor: t("#D47A48"), borderColor: t("#D47A48") },
  filterText: { color: t("#929B9A"), fontSize: 10 },
  typeFilterHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  typeFilters: { gap: 7, paddingVertical: 2 },
  typeChip: { borderWidth: 1, borderColor: t("#35434A"), borderRadius: 16, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: t("#19242D") },
  typeChipActive: { borderColor: t("#8F5438"), backgroundColor: t("#3A302B") },
  typeChipText: { color: t("#929B9A"), fontSize: 9 },
  typeChipTextActive: { color: t("#E39A6E"), fontWeight: "700" },
    resultCount: { color: t("#B8B5AA"), fontSize: 10 },
  loadMore: { alignSelf: "center", backgroundColor: t("#22313A"), borderWidth: 1, borderColor: t("#35434A"), borderRadius: 9, paddingHorizontal: 16, paddingVertical: 10 },
  loadMoreText: { color: t("#D47A48"), fontSize: 11, fontWeight: "700" },
  group: { gap: 7, marginTop: 5 },
  groupTitle: { color: t("#D47A48"), fontSize: 10, letterSpacing: 1.2, fontWeight: "700", textTransform: "uppercase" },
  groupCount: { color: t("#929B9A"), fontWeight: "500" },
  result: { flexDirection: "row", alignItems: "center", backgroundColor: t("#19242D"), borderWidth: 1, borderColor: t("#35434A"), borderRadius: 11, padding: 12, gap: 10 },
  resultSelected: { borderColor: t("#8F5438"), backgroundColor: t("#22313A") },
  resultMain: { flex: 1, gap: 4 },
  resultTitle: { color: t("#F0E5D2"), fontSize: 13, fontWeight: "600" },
  resultDescription: { color: t("#929B9A"), fontSize: 10, lineHeight: 14 },
  resultMeta: { color: t("#929B9A"), fontSize: 8, letterSpacing: 0.3 },
  chevron: { color: t("#929B9A"), fontSize: 20 },
  empty: { padding: 18, borderWidth: 1, borderColor: t("#35434A"), borderStyle: "dashed", borderRadius: 14, gap: 6 },
  emptyTitle: { color: t("#F0E5D2"), fontSize: 13, fontWeight: "600" },
  meta: { color: t("#929B9A"), fontSize: 10, lineHeight: 15 },
  error: { color: t("#D46F65"), fontSize: 11 },
  detail: { backgroundColor: t("#22313A"), borderWidth: 1, borderColor: t("#35434A"), borderRadius: 15, padding: 15, gap: 9, marginTop: 5 },
  detailEyebrow: { color: t("#D47A48"), fontSize: 8, letterSpacing: 1.1, fontWeight: "700" },
  detailTitle: { color: t("#F0E5D2"), fontSize: 18, fontWeight: "700" },
  openItemButton: { alignSelf: "flex-start", backgroundColor: t("#3A302B"), borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  openItemText: { color: t("#E39A6E"), fontSize: 9, fontWeight: "700" },
  detailDescription: { color: t("#B8B5AA"), fontSize: 11, lineHeight: 17 },
  detailMeta: { color: t("#929B9A"), fontSize: 9 },
  sectionTitle: { color: t("#F0E5D2"), fontSize: 12, fontWeight: "700", marginTop: 5 },
  relatedRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t("#35434A") },
  relatedDirection: { color: t("#D47A48"), fontSize: 7, letterSpacing: 1, fontWeight: "700", width: 35 },
  relatedTitle: { color: t("#F0E5D2"), fontSize: 11, fontWeight: "600" },
});
