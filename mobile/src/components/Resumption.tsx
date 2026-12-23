import { useCallback, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  COMPLETABLE_TYPES, addCheckpoint, changeCheckpoint, getResumption,
  setNodeCompleted, updateNodeContext,
} from "../db/repository";
import { typeLabel } from "./Hierarchy";

type Resumption = NonNullable<Awaited<ReturnType<typeof getResumption>>>;

const duration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

export function ResumptionPanel({ nodeId, archived, refreshKey, onChanged }: {
  nodeId: string; archived: boolean; refreshKey: unknown; onChanged: () => void;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [data, setData] = useState<Resumption | null>(null);
  const [nextStep, setNextStep] = useState("");
  const [note, setNote] = useState("");
  const [checkpoint, setCheckpoint] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const next = await getResumption(db, nodeId);
    setData(next);
    setNextStep(next?.nextStep ?? "");
    setNote(next?.reentryNote ?? "");
  }, [db, nodeId]);
  useFocusEffect(useCallback(() => {
    load().catch(() => setError("Could not load where you left off."));
  }, [load, refreshKey]));

  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setError(null);
      await load();
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save that change.");
    }
  };

  if (!data) return error ? <Text style={styles.error}>{error}</Text> : null;
  const completable = COMPLETABLE_TYPES.includes(data.nodeType);
  const open = data.tasks.filter((task) => !task.completed_at);
  const done = data.tasks.filter((task) => task.completed_at);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Where you left off</Text>
      <Text style={styles.meta}>
        {data.lastActivityAt ? `Last activity ${new Date(data.lastActivityAt).toLocaleString()}` : "No tracked activity yet"}
        {`\nFocus ${duration(data.focusSeconds)} · Background ${duration(data.backgroundSeconds)}`}
      </Text>

      {completable ? <>
        <Text style={styles.meta}>{data.completedAt ? `Completed ${new Date(data.completedAt).toLocaleDateString()}` : "Open"}</Text>
        {!archived ? <Pressable onPress={() => void act(() => setNodeCompleted(db, nodeId, !data.completedAt))} style={styles.button}>
          <Text style={styles.link}>{data.completedAt ? "Reopen" : "Mark completed"}</Text>
        </Pressable> : null}
      </> : null}

      <Text style={styles.label}>NEXT STEP</Text>
      <TextInput editable={!archived} value={nextStep} onChangeText={setNextStep} placeholder="The very next thing to do" placeholderTextColor="#77757D" style={styles.input} />
      {!archived && nextStep !== data.nextStep ? <Pressable onPress={() => void act(() => updateNodeContext(db, nodeId, { nextStep }))} style={styles.button}><Text style={styles.link}>Save next step</Text></Pressable> : null}

      <Text style={styles.label}>RE-ENTRY NOTE</Text>
      <TextInput editable={!archived} value={note} onChangeText={setNote} multiline placeholder="What were you doing and thinking?" placeholderTextColor="#77757D" style={[styles.input, styles.note]} />
      {!archived && note !== data.reentryNote ? <Pressable onPress={() => void act(() => updateNodeContext(db, nodeId, { reentryNote: note }))} style={styles.button}><Text style={styles.link}>Save note</Text></Pressable> : null}

      <Text style={styles.label}>CHECKPOINTS</Text>
      {data.checkpoints.map((item) => (
        <View key={item.id} style={styles.row}>
          <Pressable disabled={archived} accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(item.completed_at) }} onPress={() => void act(() => changeCheckpoint(db, item.id, item.completed_at ? "reopen" : "complete"))} style={styles.check}>
            <Text style={styles.body}>{item.completed_at ? "☑" : "☐"} {item.title}</Text>
            {item.completed_at ? <Text style={styles.meta}>Done {new Date(item.completed_at).toLocaleString()}</Text> : null}
          </Pressable>
          {!archived ? <Pressable hitSlop={10} onPress={() => Alert.alert("Remove checkpoint?", item.title, [
            { text: "Cancel", style: "cancel" },
            { text: "Remove", style: "destructive", onPress: () => void act(() => changeCheckpoint(db, item.id, "remove")) },
          ])}><Text style={styles.meta}>Remove</Text></Pressable> : null}
        </View>
      ))}
      {!archived ? <TextInput value={checkpoint} onChangeText={setCheckpoint} placeholder="Add a checkpoint, then press done" placeholderTextColor="#77757D" style={styles.input} returnKeyType="done"
        onSubmitEditing={() => { if (checkpoint.trim()) void act(async () => { await addCheckpoint(db, nodeId, checkpoint); setCheckpoint(""); }); }} /> : null}

      {data.tasks.length ? <>
        <Text style={styles.label}>TASKS · {open.length} OPEN · {done.length} DONE</Text>
        {[...open, ...done].map((task) => (
          <View key={task.id} style={styles.row}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(task.completed_at) }} hitSlop={8} onPress={() => void act(() => setNodeCompleted(db, task.id, !task.completed_at))}>
              <Text style={styles.body}>{task.completed_at ? "☑" : "☐"}</Text>
            </Pressable>
            <Pressable onPress={() => router.push(`/node/${task.id}`)} style={styles.check}><Text style={styles.body}>{task.title}</Text></Pressable>
          </View>
        ))}
      </> : null}

      {data.linked.length ? <>
        <Text style={styles.label}>LINKED RESOURCES, NOTES AND PEOPLE</Text>
        {data.linked.map((item) => (
          <Pressable key={item.id} onPress={() => router.push(`/node/${item.id}`)} style={styles.row}>
            <Text style={styles.body}>{item.title}</Text><Text style={styles.meta}>{typeLabel(item.node_type)}</Text>
          </Pressable>
        ))}
      </> : null}

      {data.recentSessions.length ? <>
        <Text style={styles.label}>RECENT SESSIONS</Text>
        {data.recentSessions.map((session) => (
          <Text key={session.id} style={styles.meta}>{new Date(session.startedAt).toLocaleString()} · {session.status}</Text>
        ))}
      </> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 15, padding: 14, gap: 9 },
  title: { color: "#EAE5DC", fontSize: 15, fontWeight: "700" },
  label: { color: "#D9B77E", fontSize: 10, letterSpacing: 1.2, fontWeight: "700", marginTop: 6 },
  body: { color: "#F4F1EA", fontSize: 13 },
  meta: { color: "#96939B", fontSize: 11, lineHeight: 17 },
  input: { color: "#F4F1EA", backgroundColor: "#151419", borderWidth: 1, borderColor: "#39363F", borderRadius: 9, paddingHorizontal: 11, minHeight: 44, fontSize: 12 },
  note: { minHeight: 70, textAlignVertical: "top", paddingTop: 10 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 40 },
  check: { flex: 1 },
  button: { minHeight: 44, alignItems: "center", justifyContent: "center", backgroundColor: "#302F36", borderRadius: 9 },
  link: { color: "#D9B77E", fontSize: 12, fontWeight: "600" },
  error: { color: "#E7A19A", fontSize: 11 },
});
