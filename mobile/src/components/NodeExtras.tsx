import { useCallback, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import {
  LIFECYCLE_TYPES, cancelLocalSchedule, createLocalSchedule, getResumption, listLocalSchedules,
  setCustomField, setLifecycle, type Lifecycle, type Resumption,
} from "../db/repository";
import { cancelScheduleReminder, scheduleLocalScheduleReminder } from "../notifications";
import { reminderInstant } from "../timeline/reminderDate";
import { Chip, ui } from "./ui";

type Properties = { custom?: Record<string, string>; lifecycle?: Lifecycle; eventDate?: string; followUpDate?: string };

/** Lifecycle, resumption summary, date reminders and custom fields for one item. */
export function NodeExtras({ nodeId, nodeType, title, refreshKey }: { nodeId: string; nodeType: string; title: string; refreshKey: unknown }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [properties, setProperties] = useState<Properties>({});
  const [summary, setSummary] = useState<Resumption | null>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const row = await db.getFirstAsync<{ properties_json: string }>("SELECT properties_json FROM memory_nodes WHERE id = ?", nodeId);
      setProperties(row ? JSON.parse(row.properties_json || "{}") as Properties : {});
      setSummary(await getResumption(db, nodeId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this item's details.");
    }
  }, [db, nodeId, refreshKey]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const run = async (work: () => Promise<string | void>) => {
    try {
      setError(null);
      setMessage((await work()) ?? null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
  };

  const reminderDate = nodeType === "person" ? properties.followUpDate : properties.eventDate;
  const remind = (yearly: boolean) => run(async () => {
    const fireAt = reminderInstant(reminderDate ?? "", yearly, new Date());
    // One dated reminder per item: replace any earlier one.
    for (const earlier of (await listLocalSchedules(db)).filter((item) => item.nodeId === nodeId && item.scheduleKind === "deadline" && item.status === "active")) {
      await cancelScheduleReminder(db, earlier.id);
      await cancelLocalSchedule(db, earlier.id);
    }
    const scheduleId = await createLocalSchedule(db, {
      nodeId, scheduleKind: "deadline", deadlineAt: fireAt,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    const result = await scheduleLocalScheduleReminder(db, scheduleId, title, fireAt);
    return result === "scheduled" ? `Reminder set for ${new Date(fireAt).toLocaleString()}.`
      : result === "permission_denied" ? "Saved, but notifications are not allowed for this app."
      : "Saved, but the phone could not schedule it yet. It will be retried.";
  });

  return (
    <View style={{ gap: 13 }}>
      {LIFECYCLE_TYPES.includes(nodeType) ? <View style={ui.card}>
        <Text style={ui.title}>State</Text>
        <View style={ui.row}>
          {(["ongoing", "paused", "completed"] as const).map((state) => <Chip key={state}
            label={state === "ongoing" ? "Ongoing" : state === "paused" ? "On hold" : "Completed"}
            selected={(properties.lifecycle ?? "ongoing") === state}
            onPress={() => void run(() => setLifecycle(db, nodeId, state))} />)}
        </View>
      </View> : null}

      {["person", "event", "moment"].includes(nodeType) ? <View style={ui.card}>
        <Text style={ui.title}>{nodeType === "person" ? "Follow-up reminder" : "Date reminder"}</Text>
        <Text style={ui.muted}>{reminderDate ? `Date: ${reminderDate}. Reminds at 09:00 once.` : "Edit this item and add a date first."}</Text>
        {reminderDate ? <View style={ui.row}>
          <Chip label="Remind me on that date" onPress={() => void remind(false)} />
          <Chip label="Remind on next anniversary" onPress={() => void remind(true)} />
        </View> : null}
      </View> : null}

      {summary && (summary.sessions.length || summary.tasks.length || summary.checkpoints.length) ? <View style={ui.card}>
        <Text style={ui.title}>Picking this back up</Text>
        {summary.tasks.length ? <Text style={ui.label}>OPEN TASKS</Text> : null}
        {summary.tasks.slice(0, 5).map((task) => <Pressable key={task.id} onPress={() => router.push(`/node/${task.id}`)}>
          <Text style={ui.text}>• {task.title}{task.blockedBy.length ? ` (waiting on ${task.blockedBy.join(", ")})` : ""}</Text>
        </Pressable>)}
        {summary.checkpoints.length ? <Text style={ui.label}>OPEN CHECKPOINTS</Text> : null}
        {summary.checkpoints.slice(0, 5).map((item) => <Text key={item.id} style={ui.text}>• {item.title} · {item.node_title}</Text>)}
        {summary.sessions.length ? <Text style={ui.label}>LAST SESSIONS</Text> : null}
        {summary.sessions.map((session) => <Pressable key={session.id} onPress={() => router.push(`/node/${session.node_id}`)}>
          <Text style={ui.text}>{new Date(session.started_at).toLocaleDateString()} · {session.node_title}{session.context_note ? ` — ${session.context_note}` : ""}</Text>
        </Pressable>)}
        {summary.events.length ? <Text style={ui.label}>LATEST CHANGES UNDER THIS ITEM</Text> : null}
        {summary.events.slice(0, 8).map((event) => <Text key={event.id} style={ui.muted}>
          {new Date(event.occurred_at).toLocaleDateString()} · {event.node_title}: {event.event_type.replace(/_/g, " ")}
        </Text>)}
      </View> : null}

      <View style={ui.card}>
        <Text style={ui.title}>Custom fields</Text>
        {Object.entries(properties.custom ?? {}).map(([field, text]) => <View key={field} style={ui.row}>
          <Pressable style={{ flex: 1 }} onPress={() => { setName(field); setValue(text); }}>
            <Text style={ui.text}>{field}: {text}</Text>
          </Pressable>
          <Chip label="Remove" onPress={() => void run(() => setCustomField(db, nodeId, field, ""))} />
        </View>)}
        <TextInput value={name} onChangeText={setName} placeholder="Field name, e.g. ISBN" placeholderTextColor="#77757D" style={ui.input} />
        <TextInput value={value} onChangeText={setValue} placeholder="Value" placeholderTextColor="#77757D" style={ui.input} />
        <View style={ui.row}><Chip label="Save field" onPress={() => void run(async () => {
          if (!value.trim()) throw new Error("Enter a value.");
          await setCustomField(db, nodeId, name, value);
          setName("");
          setValue("");
        })} /></View>
      </View>
      {message ? <Text style={ui.success}>{message}</Text> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </View>
  );
}
