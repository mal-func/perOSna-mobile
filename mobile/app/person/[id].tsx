import { useState } from "react";
import { Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { getPerson, listPersonActions, setPersonNote } from "../../src/db/people";
import { Button, Row, Screen, Section, Input, ui, useData } from "../../src/components/ui";

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const { data, error, act } = useData(async () => {
    const person = await getPerson(db, id);
    if (!person) return null;
    const actions = await listPersonActions(db, id);
    const activities = new Map<string, { id: string; title: string; lifeArea: string | null; actions: number }>();
    for (const action of actions) {
      if (!action.activity_id || !action.activity_title) continue;
      const existing = activities.get(action.activity_id);
      if (existing) existing.actions += 1;
      else activities.set(action.activity_id, {
        id: action.activity_id, title: action.activity_title, lifeArea: action.life_area_title, actions: 1,
      });
    }
    return { person, actions, activities: [...activities.values()] };
  }, [db, id]);

  if (!data) return <Screen back={() => router.back()} title="Person"><Text style={ui.muted}>{error ?? "Person not found."}</Text></Screen>;

  const value = note ?? data.person.note ?? "";
  return (
    <Screen back={() => router.back()} title={data.person.name} eyebrow="PERSON" subtitle={`${data.person.actions} associated actions`}>
      <Section title="Activities" />
      {data.activities.map((activity) => <Row key={activity.id} title={activity.title}
        meta={[`Life area: ${activity.lifeArea ?? "Uncategorised"}`, `${activity.actions} linked actions`].join(" · ")}
        onPress={() => router.push(`/node/${activity.id}`)} />)}
      {!data.activities.length ? <Text style={ui.muted}>No activities are linked to this person yet.</Text> : null}

      <Section title="Actions" />
      {data.actions.map((action) => <Row key={action.id} title={action.title}
        meta={[action.life_area_title, action.activity_title].filter(Boolean).join(" › ") || "Activity unavailable"}
        onPress={() => router.push(`/node/${action.id}`)} />)}
      {!data.actions.length ? <Text style={ui.muted}>Add this person to an action to build their activity history.</Text> : null}

      <Section title="About this person" />
      <Input multiline value={value} onChangeText={setNote} placeholder="Notes about this person" />
      {note !== null && note !== (data.person.note ?? "") ? <Button label="Save note"
        onPress={() => void act(() => setPersonNote(db, id, note)).then((ok) => { if (ok) setNote(null); })} /> : null}
    </Screen>
  );
}
