import { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { listOpenTasks, setTaskAssigneeBulk, setTaskStatusBulk, type OpenTask } from "../../src/db/repository";
import { Chip, ui } from "../../src/components/ui";

export default function TasksScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [tasks, setTasks] = useState<OpenTask[]>([]);
  const [people, setPeople] = useState<Array<{ id: string; title: string }>>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setTasks(await listOpenTasks(db));
      setPeople(await db.getAllAsync("SELECT id, title FROM memory_nodes WHERE node_type = 'person' AND status = 'active' ORDER BY title COLLATE NOCASE"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tasks.");
    }
  }, [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const apply = async (work: (ids: string[]) => Promise<unknown>) => {
    try {
      setError(null);
      await work([...selected]);
      setSelected(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update tasks.");
    }
    await refresh();
  };
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#101014" }} contentContainerStyle={{ padding: 22, paddingTop: 64, gap: 12 }}>
      <Text style={{ color: "#F4F1EA", fontSize: 30, fontWeight: "700" }}>Open tasks</Text>
      <Text style={ui.muted}>Ready tasks come first, ordered by priority and due date. A task waits when it “depends on” an unfinished task, or another is “prerequisite for” it.</Text>
      {selected.size ? <View style={ui.card}>
        <Text style={ui.title}>{selected.size} selected</Text>
        <View style={ui.row}>
          <Chip label="Mark completed" onPress={() => void apply((ids) => setTaskStatusBulk(db, ids, "completed"))} />
          <Chip label="Mark in progress" onPress={() => void apply((ids) => setTaskStatusBulk(db, ids, "in_progress"))} />
        </View>
        <Text style={ui.label}>ASSIGN TO</Text>
        <View style={ui.row}>
          <Chip label="Nobody" onPress={() => void apply((ids) => setTaskAssigneeBulk(db, ids, null))} />
          {people.map((person) => <Chip key={person.id} label={person.title} onPress={() => void apply((ids) => setTaskAssigneeBulk(db, ids, person.id))} />)}
        </View>
      </View> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {tasks.map((task) => <View key={task.id} style={ui.card}>
        <View style={ui.row}>
          <Chip label={selected.has(task.id) ? "✓" : "Select"} selected={selected.has(task.id)} onPress={() => toggle(task.id)} />
          <Pressable style={{ flex: 1 }} onPress={() => router.push(`/node/${task.id}`)}>
            <Text style={ui.title}>{task.title}</Text>
            <Text style={ui.muted}>
              {task.status === "in_progress" ? "In progress" : "To do"} · {task.priority}
              {task.dueDate ? ` · due ${task.dueDate}` : ""}
              {task.assigneeId ? ` · ${people.find((person) => person.id === task.assigneeId)?.title ?? "unavailable person"}` : ""}
            </Text>
            {task.blockedBy.length ? <Text style={ui.error}>Waiting on {task.blockedBy.join(", ")}</Text> : null}
          </Pressable>
        </View>
      </View>)}
      {!tasks.length ? <Text style={ui.muted}>No open tasks. Add tasks under an activity.</Text> : null}
    </ScrollView>
  );
}
