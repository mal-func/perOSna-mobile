import { useEffect, useState } from "react";
import { FlatList, Text } from "react-native";

import { matching, type Option } from "../search/matching";
import { Button, Input, Row, Sheet, ui } from "./ui";

/** Chooses one thing out of any number: search, then scroll all the matches. */
export function NodePicker({ visible, title, options, onPick, onClose, extra }: {
  visible: boolean; title: string; options: Option[]; onPick: (id: string) => void; onClose: () => void;
  extra?: { label: string; onPress: () => void };
}) {
  const [query, setQuery] = useState("");
  useEffect(() => { if (!visible) setQuery(""); }, [visible]);
  const found = matching(options, query);
  return (
    <Sheet fixed visible={visible} title={title} onClose={onClose}>
      <Input value={query} onChangeText={setQuery} placeholder="Search by name" />
      {/* Only the rows on screen are drawn, so a long list stays quick. */}
      <FlatList data={found} keyExtractor={(item) => item.id} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 8 }}
        keyboardShouldPersistTaps="handled" initialNumToRender={12}
        renderItem={({ item }) => <Row title={item.title} meta={item.meta} onPress={() => onPick(item.id)} />}
        ListEmptyComponent={<Text style={ui.muted}>Nothing matches.</Text>} />
      {extra ? <Button subtle label={extra.label} onPress={extra.onPress} /> : null}
    </Sheet>
  );
}
