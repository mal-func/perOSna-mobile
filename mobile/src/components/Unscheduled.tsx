import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { childrenOf, pathLabel, pathOf, subtree, type TimelineCard, type Tree } from "../db/views";
import { ScheduleSheet } from "./ScheduleSheet";
import { Chip, Input, Row, Select, ui, when } from "./ui";

/** Open actions with no time yet, under the axis, each one tap from being scheduled. */
export function Unscheduled({ tree, cards, onSaved }: { tree: Tree; cards: TimelineCard[]; onSaved: () => void }) {
  const router = useRouter();
  const [area, setArea] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newest, setNewest] = useState(false);
  const [limit, setLimit] = useState(6);
  const [planning, setPlanning] = useState<{ id: string; title: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const scope = area ? subtree(tree, area) : null;
  const term = query.trim().toLocaleLowerCase();
  const found = cards.filter((card) => (!scope || scope.has(card.nodeId)) && card.title.toLocaleLowerCase().includes(term));
  const ordered = newest ? [...found].reverse() : found;
  // Walk up from each task once, rather than down from every domain for every task.
  const holding = new Set<string>();
  for (const card of cards) for (const node of pathOf(tree, card.nodeId)) holding.add(node.id);
  const areas = childrenOf(tree, null, "life_area").filter((item) => holding.has(item.id));
  return (
    <View style={[ui.card, { gap: 9 }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
        <Text style={ui.title}>Not yet scheduled · {cards.length} {open ? "▴" : "▾"}</Text>
      </Pressable>
      {!open ? null : <>
      {cards.length > 6 ? <>
        <Select label="Domain" value={area} onChange={setArea} options={[{ value: null as string | null, label: "All domains" },
          ...areas.map((item) => ({ value: item.id as string | null, label: item.title }))]} />
        <Select label="Order" value={newest ? "new" : "old"} onChange={(next) => setNewest(next === "new")}
          options={[{ value: "old", label: "Oldest first" }, { value: "new", label: "Newest first" }]} />
        <Input value={query} onChangeText={setQuery} placeholder="Find a task" />
      </> : cards.length ? null : <Text style={ui.muted}>Every open task has a time.</Text>}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      {ordered.slice(0, limit).map((card) => <Row key={card.key} title={card.title}
        meta={[pathLabel(tree, card.nodeId), `added ${when(tree.get(card.nodeId)!.createdAt, true)}`].filter(Boolean).join(" · ")}
        onPress={() => router.push(`/node/${card.nodeId}`)}
        right={<Chip label="Schedule" onPress={() => setPlanning({ id: card.nodeId, title: card.title })} />} />)}
      {cards.length && !ordered.length ? <Text style={ui.muted}>No task matches.</Text> : null}
      {ordered.length > limit ? <Chip label={`Show more (${ordered.length - limit} left)`} onPress={() => setLimit(limit + 50)} />
        : limit > 6 && ordered.length > 6 ? <Chip label="Show fewer" onPress={() => setLimit(6)} /> : null}
      {planning ? <ScheduleSheet visible nodeId={planning.id} title={planning.title} onClose={() => setPlanning(null)}
        onSaved={(text) => { setMessage(text); onSaved(); }} /> : null}
      </>}
    </View>
  );
}
