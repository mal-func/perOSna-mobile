import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { cancelOccurrenceReminder, cancelScheduleReminder, dismissOccurrenceReminder, dismissScheduleReminder, scheduleLocalScheduleReminder, scheduleOccurrenceReminder, snoozeOccurrenceReminder, snoozeScheduleReminder } from "../../src/notifications";
import type { RecurrenceFrequency, ScheduleKind, TaskOccurrence } from "@perosna/domain";
import {
  createLocalRecurrenceRule,
  createLocalSchedule,
  listLocalOccurrences,
  listLocalRecurrenceRules,
  listLocalSchedules,
  listSchedulableNodes,
  materializeLocalOccurrences,
  updateLocalOccurrence,
  updateLocalRecurrenceRule,
  updateLocalRecurrenceRuleStatus,
  updateLocalSchedule,
  cancelLocalSchedule,
  type LocalSchedule,
} from "../../src/db/repository";

type NodeOption = { id: string; nodeType: string; title: string };
const pad = (value: number) => String(value).padStart(2, "0");
const localDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = () => localDate(new Date());
const inThirtyDays = () => {
  const date = new Date();
  return localDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 30));
};
const tomorrowAtNine = () => {
  const date = new Date();
  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return localDate(tomorrow) + "T09:00";
};
const tomorrowAtTen = () => tomorrowAtNine().replace("T09:00", "T10:00");
const toLocalInput = (value: string) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const localIso = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid local date and time.");
  return date.toISOString();
};

function Action({ label, onPress, quiet = false }: { label: string; onPress: () => void; quiet?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[styles.action, quiet && styles.quietAction]}>
      <Text style={[styles.actionText, quiet && styles.quietActionText]}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, value, onChangeText, placeholder }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#6F6D76"
        style={styles.input}
        autoCapitalize="none"
      />
    </View>
  );
}

export default function PlanScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { scheduleId: routeScheduleId, date: routeDate } = useLocalSearchParams<{ scheduleId?: string; date?: string }>();
  const openedRouteSchedule = useRef<string | null>(null);
  const [nodes, setNodes] = useState<NodeOption[]>([]);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<LocalSchedule[]>([]);
  const [occurrences, setOccurrences] = useState<TaskOccurrence[]>([]);
  const [rules, setRules] = useState<import("@perosna/domain").RecurrenceRule[]>([]);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>("weekly");
  const [interval, setInterval] = useState("1");
  const [endDate, setEndDate] = useState("");
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [startAt, setStartAt] = useState(tomorrowAtNine());
    const [endAt, setEndAt] = useState(tomorrowAtTen());
  const [scheduleKind, setScheduleKind] = useState<ScheduleKind>("time_block");
  const [periodStartDate, setPeriodStartDate] = useState(today());
  const [periodEndDate, setPeriodEndDate] = useState(inThirtyDays());
  const [deadlineAt, setDeadlineAt] = useState(tomorrowAtNine());
  const [targetMinutes, setTargetMinutes] = useState("");
  const [startDate, setStartDate] = useState(today());
  const [weekdays, setWeekdays] = useState<number[]>([0, 2, 4]);
  const [localTime, setLocalTime] = useState("09:00");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState(today());
  const [reminderKeys, setReminderKeys] = useState<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    const nextRules = await listLocalRecurrenceRules(db);
    for (const rule of nextRules) {
      if (rule.status === "active") {
        await materializeLocalOccurrences(db, rule.id, today(), inThirtyDays());
      }
    }
    const [nextNodes, nextSchedules, nextOccurrences, reminders] = await Promise.all([
      listSchedulableNodes(db),
      listLocalSchedules(db),
      listLocalOccurrences(db, today(), inThirtyDays()),
      db.getAllAsync<{ idempotency_key: string }>("SELECT idempotency_key FROM reminders WHERE status IN ('scheduled', 'failed', 'due') AND idempotency_key IS NOT NULL"),
    ]);
    setRules(nextRules);
    setNodes(nextNodes);
    setSchedules(nextSchedules);
    setOccurrences(nextOccurrences);
    setReminderKeys(new Set(reminders.map((reminder) => reminder.idempotency_key)));
    setSelectedNode((current) => current ?? nextNodes[0]?.id ?? null);
  }, [db]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const saveSchedule = async () => {
    try {
      if (scheduleKind !== "availability" && !selectedNode) throw new Error("Choose a target item for this schedule.");
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
      const targetDurationSeconds = targetMinutes.trim() ? Number(targetMinutes) * 60 : null;
      if (targetDurationSeconds !== null && (!Number.isInteger(Number(targetMinutes)) || targetDurationSeconds < 0)) {
        throw new Error("Target duration must be a non-negative whole number of minutes.");
      }
      const input = scheduleKind === "time_block"
        ? { nodeId: selectedNode, scheduleKind, plannedStartAt: localIso(startAt), plannedEndAt: localIso(endAt), targetDurationSeconds, timezone }
        : scheduleKind === "period"
          ? { nodeId: selectedNode, scheduleKind, plannedStartDate: periodStartDate, plannedEndDate: periodEndDate, targetDurationSeconds, timezone }
          : scheduleKind === "deadline"
            ? { nodeId: selectedNode, scheduleKind, deadlineAt: localIso(deadlineAt), timezone }
            : { nodeId: null, scheduleKind, plannedStartDate: periodStartDate, plannedEndDate: periodEndDate, timezone };
      await createLocalSchedule(db, input);
      setMessage("Schedule saved locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save schedule.");
    }
  };

  const saveRecurrence = async () => {
    try {
      if (!selectedNode) throw new Error("Create a schedulable activity or task in Explore first.");
      if (editingRuleId) {
        await updateLocalRecurrenceRule(db, editingRuleId, {
          frequency, interval: Number(interval),
          byWeekday: frequency === "weekly" || frequency === "custom" ? (weekdays.length ? weekdays : null) : null,
          localTime: localTime.trim() || null,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
          startDate, endDate: endDate.trim() || null,
        });
        setEditingRuleId(null);
        setMessage("Recurrence definition updated. Existing generated occurrences are preserved; future generation uses the new rule.");
        setError(null);
        await refresh();
        return;
      }
      const ruleId = await createLocalRecurrenceRule(db, {
        nodeId: selectedNode,
        frequency,
        interval: Number(interval),
        byWeekday: frequency === "weekly" || frequency === "custom" ? (weekdays.length ? weekdays : null) : null,
        localTime: localTime.trim() || null,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
        startDate,
        endDate: endDate.trim() || null,
        maxOccurrences: null,
        durationSeconds: 3600,
        reminderOffsetSeconds: null,
      });
      const count = await materializeLocalOccurrences(db, ruleId, startDate, inThirtyDays());
      setMessage(count + " upcoming occurrence(s) generated.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create recurrence.");
    }
  };

  const beginRuleEdit = (rule: import("@perosna/domain").RecurrenceRule) => {
    setEditingRuleId(rule.id);
    setSelectedNode(rule.nodeId);
    setFrequency(rule.frequency);
    setInterval(String(rule.interval));
    setWeekdays(rule.byWeekday ?? []);
    setStartDate(rule.startDate);
    setEndDate(rule.endDate ?? "");
    setLocalTime(rule.localTime ?? "");
    setMessage(null);
    setError(null);
  };

  const changeRuleStatus = async (rule: import("@perosna/domain").RecurrenceRule, status: "active" | "paused" | "ended") => {
    try {
      await updateLocalRecurrenceRuleStatus(db, rule.id, status);
      setMessage(status === "paused" ? "Recurrence paused. Existing occurrences are preserved." : status === "ended" ? "Recurrence ended. Existing history is preserved." : "Recurrence resumed.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update recurrence.");
    }
  };

  const toggleWeekday = (day: number) => {
    setWeekdays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort());
  };

  const beginScheduleEdit = (item: LocalSchedule) => {
    setEditingScheduleId(item.id);
    setScheduleKind(item.scheduleKind);
    setStartAt(item.plannedStartAt ? toLocalInput(item.plannedStartAt) : "");
    setEndAt(item.plannedEndAt ? toLocalInput(item.plannedEndAt) : "");
    setPeriodStartDate(item.plannedStartDate ?? today());
    setPeriodEndDate(item.plannedEndDate ?? inThirtyDays());
    setDeadlineAt(item.deadlineAt ? toLocalInput(item.deadlineAt) : tomorrowAtNine());
    setError(null);
    setMessage(null);
  };

  useEffect(() => {
    if (routeDate && /^\d{4}-\d{2}-\d{2}$/.test(routeDate)) setSelectedDate(routeDate);
    if (!routeScheduleId || !schedules.length || openedRouteSchedule.current === routeScheduleId) return;
    const item = schedules.find((schedule) => schedule.id === routeScheduleId);
    if (!item) return;
    openedRouteSchedule.current = routeScheduleId;
    beginScheduleEdit(item);
    router.setParams({ scheduleId: undefined });
  }, [routeScheduleId, routeDate, schedules, router]);

  const saveScheduleEdit = async () => {
    try {
      if (!editingScheduleId) return;
      const item = schedules.find((schedule) => schedule.id === editingScheduleId);
      if (!item) throw new Error("Schedule not found.");
      const changes = item.scheduleKind === "time_block"
        ? { plannedStartAt: localIso(startAt), plannedEndAt: localIso(endAt) }
        : item.scheduleKind === "deadline"
          ? { deadlineAt: localIso(deadlineAt) }
          : { plannedStartDate: periodStartDate, plannedEndDate: periodEndDate };
      await updateLocalSchedule(db, editingScheduleId, changes);
      setEditingScheduleId(null);
      setMessage("Schedule updated.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update schedule.");
    }
  };

  const remindSchedule = async (item: LocalSchedule) => {
    try {
      const reminderAnchor = item.plannedStartAt ?? item.deadlineAt;
      if (!reminderAnchor) throw new Error("This schedule has no explicit time for a reminder.");
      const fireAt = new Date(Math.max(Date.now() + 1000, Date.parse(reminderAnchor) - 10 * 60 * 1000)).toISOString();
      const delivery = await scheduleLocalScheduleReminder(
        db, item.id, nodes.find((node) => node.id === item.nodeId)?.title ?? "PerOSna reminder", fireAt,
      );
      setMessage(delivery === "scheduled"
        ? "One-off local reminder scheduled for 10 minutes before this schedule."
        : delivery === "permission_denied"
          ? "Reminder saved locally, but Android notifications are disabled."
          : "Reminder saved locally; Android could not schedule delivery and will retry on app launch.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not schedule reminder.");
    }
  };

  const snoozeSchedule = async (item: LocalSchedule) => {
    try {
      await snoozeScheduleReminder(db, item.id, new Date(Date.now() + 10 * 60 * 1000).toISOString());
      setMessage("Schedule reminder snoozed for 10 minutes.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not snooze schedule reminder.");
    }
  };

  const dismissSchedule = async (item: LocalSchedule) => {
    try {
      await dismissScheduleReminder(db, item.id);
      setMessage("Schedule reminder dismissed.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss schedule reminder.");
    }
  };

  const cancelSchedule = async (item: LocalSchedule) => {
    try {
      await cancelScheduleReminder(db, item.id);
      await cancelLocalSchedule(db, item.id);
      if (editingScheduleId === item.id) setEditingScheduleId(null);
      setMessage("Schedule cancelled.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel schedule.");
    }
  };

  const remindOccurrence = async (item: TaskOccurrence) => {
    try {
      if (!item.scheduledStartAt) throw new Error("This occurrence has no scheduled time for a reminder.");
      const fireAt = new Date(Math.max(Date.now() + 1000, Date.parse(item.scheduledStartAt) - 10 * 60 * 1000)).toISOString();
      const delivery = await scheduleOccurrenceReminder(db, item, nodes.find((node) => node.id === item.nodeId)?.title ?? "PerOSna reminder", fireAt);
      setMessage(delivery === "scheduled"
        ? "Local reminder scheduled for 10 minutes before this occurrence."
        : delivery === "permission_denied"
          ? "Reminder saved on this phone, but notifications are disabled. Allow notifications in Android settings; PerOSna will retry scheduling when the app opens."
          : "Reminder saved on this phone, but Android could not schedule its notification. PerOSna will retry when the app opens.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not schedule reminder.");
    }
  };

  const completeOccurrence = async (item: TaskOccurrence) => {
    try {
      await cancelOccurrenceReminder(db, item.id);
      await updateLocalOccurrence(db, item.id, "completed");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update occurrence.");
    }
  };

  const cancelReminder = async (item: TaskOccurrence) => {
    try {
      await cancelOccurrenceReminder(db, item.id);
      setMessage("Reminder cancelled.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel reminder.");
    }
  };

  const snoozeOccurrence = async (item: TaskOccurrence) => {
    try {
      await snoozeOccurrenceReminder(db, item.id, new Date(Date.now() + 10 * 60 * 1000).toISOString());
      setMessage("Reminder snoozed for 10 minutes.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not snooze reminder.");
    }
  };

  const dismissOccurrence = async (item: TaskOccurrence) => {
    try {
      await dismissOccurrenceReminder(db, item.id);
      setMessage("Reminder dismissed.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss reminder.");
    }
  };

  const selectedTitle = nodes.find((node) => node.id === selectedNode)?.title ?? "Choose a target";
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() + index);
    return { date: localDate(date), label: date.toLocaleDateString([], { weekday: "short" }), day: date.getDate() };
  });
  const daySchedules = schedules.filter((item) => {
    const key = item.plannedStartAt ? localDate(new Date(item.plannedStartAt)) : item.plannedStartDate ?? (item.deadlineAt ? localDate(new Date(item.deadlineAt)) : null);
    return key === selectedDate;
  });
  const dayOccurrences = occurrences.filter((item) => {
    const key = item.scheduledStartAt ? localDate(new Date(item.scheduledStartAt)) : item.scheduledDate;
    return key === selectedDate;
  });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>PLAN & REPEAT</Text>
      <Text style={styles.heading}>Planning</Text>
      <Text style={styles.description}>Schedules and recurring work are separate from actual tracking.</Text>

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Target</Text>
        <Text style={styles.muted}>Choose a schedulable node from your hierarchy.</Text>
        <View style={styles.chips}>
          {nodes.map((node) => (
            <Pressable key={node.id} onPress={() => setSelectedNode(node.id)} style={[styles.chip, selectedNode === node.id && styles.selectedChip]}>
              <Text style={[styles.chipText, selectedNode === node.id && styles.selectedChipText]}>{node.title}</Text>
            </Pressable>
          ))}
          {!nodes.length ? <Text style={styles.muted}>Add an activity or task in Explore to begin.</Text> : null}
        </View>
        <Text style={styles.selectedTarget}>Selected: {selectedTitle}</Text>
      </View>

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>One-time schedule</Text>
        <View style={styles.chips}>
          {(["time_block", "period", "deadline", "availability"] as ScheduleKind[]).map((kind) => (
            <Pressable key={kind} onPress={() => setScheduleKind(kind)} style={[styles.chip, scheduleKind === kind && styles.selectedChip]}>
              <Text style={[styles.chipText, scheduleKind === kind && styles.selectedChipText]}>{kind.replace("_", " ")}</Text>
            </Pressable>
          ))}
        </View>
        {scheduleKind === "time_block" ? <>
          <Field label="START (LOCAL TIME)" value={startAt} onChangeText={setStartAt} placeholder="YYYY-MM-DDTHH:mm" />
          <Field label="END (LOCAL TIME)" value={endAt} onChangeText={setEndAt} placeholder="YYYY-MM-DDTHH:mm" />
        </> : null}
        {scheduleKind === "period" || scheduleKind === "availability" ? <>
          <Field label="START DATE (DATE ONLY)" value={periodStartDate} onChangeText={setPeriodStartDate} placeholder="YYYY-MM-DD" />
          <Field label="END DATE (DATE ONLY)" value={periodEndDate} onChangeText={setPeriodEndDate} placeholder="YYYY-MM-DD" />
        </> : null}
        {scheduleKind === "deadline" ? <Field label="DEADLINE (LOCAL TIME)" value={deadlineAt} onChangeText={setDeadlineAt} placeholder="YYYY-MM-DDTHH:mm" /> : null}
        {scheduleKind === "period" ? <Field label="TARGET DURATION (MINUTES, OPTIONAL)" value={targetMinutes} onChangeText={setTargetMinutes} placeholder="e.g. 180" /> : null}
        <Action label={"Save " + scheduleKind.replace("_", " ")} onPress={() => void saveSchedule()} />
      </View>

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Recurring schedule</Text>
        <View style={styles.chips}>
          {(["daily", "weekly", "monthly", "custom"] as RecurrenceFrequency[]).map((value) => (
            <Pressable key={value} onPress={() => setFrequency(value)} style={[styles.chip, frequency === value && styles.selectedChip]}>
              <Text style={[styles.chipText, frequency === value && styles.selectedChipText]}>{value}</Text>
            </Pressable>
          ))}
        </View>
        <Field label="START DATE" value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DD" />
        <Field label="END DATE (OPTIONAL)" value={endDate} onChangeText={setEndDate} placeholder="YYYY-MM-DD or blank" />
        <Field label="INTERVAL" value={interval} onChangeText={setInterval} placeholder="Every N periods" />
        <Field label="LOCAL TIME" value={localTime} onChangeText={setLocalTime} placeholder="09:00" />
        {frequency === "weekly" || frequency === "custom" ? (
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>WEEKDAYS (MONDAY FIRST)</Text>
            <View style={styles.chips}>
              {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
                <Pressable key={index} onPress={() => toggleWeekday(index)} style={[styles.dayChip, weekdays.includes(index) && styles.selectedChip]}>
                  <Text style={[styles.chipText, weekdays.includes(index) && styles.selectedChipText]}>{day}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        <Action label={editingRuleId ? "Save recurrence changes" : "Create recurrence and generate next 30 days"} onPress={() => void saveRecurrence()} />
        {editingRuleId ? <Action label="Cancel rule editing" quiet onPress={() => setEditingRuleId(null)} /> : null}
      </View>

      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Recurrence rules</Text>
        <Text style={styles.count}>{rules.length}</Text>
      </View>
      {rules.map((rule) => (
        <View key={rule.id} style={styles.listCard}>
          <Text style={styles.cardTitle}>{nodes.find((node) => node.id === rule.nodeId)?.title ?? "Recurring item"}</Text>
          <Text style={styles.cardMeta}>{rule.frequency} · every {rule.interval} · {rule.localTime ?? "all day"} · {rule.timezone}</Text>
          <Text style={styles.cardMeta}>Starts {rule.startDate} · {rule.status.toUpperCase()}</Text>
          {rule.status !== "ended" ? <View style={styles.occurrenceRow}>
            <Action label="Edit rule" quiet onPress={() => beginRuleEdit(rule)} />
            {rule.status === "active"
              ? <Action label="Pause" quiet onPress={() => void changeRuleStatus(rule, "paused")} />
              : <Action label="Resume" quiet onPress={() => void changeRuleStatus(rule, "active")} />}
            <Action label="End permanently" quiet onPress={() => void changeRuleStatus(rule, "ended")} />
          </View> : <Text style={styles.cardMeta}>Ended rules are read-only. Generated history remains available.</Text>}
        </View>
      ))}
      {!rules.length ? <Text style={styles.muted}>No recurrence rules created yet.</Text> : null}

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Next seven days</Text>
        <View style={styles.chips}>
          {weekDays.map((day) => (
            <Pressable key={day.date} onPress={() => setSelectedDate(day.date)} style={[styles.dayChip, selectedDate === day.date && styles.selectedChip]}>
              <Text style={[styles.chipText, selectedDate === day.date && styles.selectedChipText]}>{day.label} {day.day}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.selectedTarget}>{selectedDate}</Text>
      </View>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Schedules on this day</Text>
        <Text style={styles.count}>{daySchedules.length}</Text>
      </View>
      {daySchedules.map((item) => (
        <View key={item.id} style={styles.listCard}>
          <Text style={styles.cardTitle}>{nodes.find((node) => node.id === item.nodeId)?.title ?? "Availability"}</Text>
          <Text style={styles.cardMeta}>{item.scheduleKind.replace("_", " ")} · {item.plannedStartAt ? new Date(item.plannedStartAt).toLocaleString() : item.deadlineAt ? "Deadline · " + new Date(item.deadlineAt).toLocaleString() : item.plannedStartDate}</Text>
          {item.plannedEndAt ? <Text style={styles.cardMeta}>Until {new Date(item.plannedEndAt).toLocaleString()}</Text> : null}
          {editingScheduleId === item.id ? (
            <>
              {item.scheduleKind === "time_block" ? <>
                <Field label="START (LOCAL TIME)" value={startAt} onChangeText={setStartAt} placeholder="YYYY-MM-DDTHH:mm" />
                <Field label="END (LOCAL TIME)" value={endAt} onChangeText={setEndAt} placeholder="YYYY-MM-DDTHH:mm" />
              </> : null}
              {item.scheduleKind === "deadline" ? <Field label="DEADLINE (LOCAL TIME)" value={deadlineAt} onChangeText={setDeadlineAt} placeholder="YYYY-MM-DDTHH:mm" /> : null}
              {item.scheduleKind === "period" || item.scheduleKind === "availability" ? <>
                <Field label="START DATE (DATE ONLY)" value={periodStartDate} onChangeText={setPeriodStartDate} placeholder="YYYY-MM-DD" />
                <Field label="END DATE (DATE ONLY)" value={periodEndDate} onChangeText={setPeriodEndDate} placeholder="YYYY-MM-DD" />
              </> : null}
              <View style={styles.occurrenceRow}>
                <Action label="Save changes" onPress={() => void saveScheduleEdit()} />
                <Action label="Discard" quiet onPress={() => setEditingScheduleId(null)} />
              </View>
            </>
          ) : (
            <View style={styles.occurrenceRow}>
              <Action label="Edit" quiet onPress={() => beginScheduleEdit(item)} />
              {item.plannedStartAt || item.deadlineAt ? <Action label="Remind me" quiet onPress={() => void remindSchedule(item)} /> : null}
              {reminderKeys.has("schedule:" + item.id) ? <>
                <Action label="Snooze 10m" quiet onPress={() => void snoozeSchedule(item)} />
                <Action label="Dismiss reminder" quiet onPress={() => void dismissSchedule(item)} />
              </> : null}
              <Action label="Cancel schedule" quiet onPress={() => void cancelSchedule(item)} />
            </View>
          )}
        </View>
      ))}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Occurrences on this day</Text>
        <Text style={styles.count}>{dayOccurrences.filter((item) => item.status !== "completed").length}</Text>
      </View>
      {dayOccurrences.map((item) => (
        <View key={item.id} style={styles.listCard}>
          <View style={styles.occurrenceRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{nodes.find((node) => node.id === item.nodeId)?.title ?? "Task"}</Text>
              <Text style={styles.cardMeta}>{item.scheduledStartAt ? new Date(item.scheduledStartAt).toLocaleString() : item.scheduledDate}</Text>
              <Text style={styles.cardMeta}>{item.status.replace("_", " ")}</Text>
            </View>
            {item.status !== "completed" && item.status !== "skipped" && item.status !== "dismissed" && item.status !== "rescheduled" ? (
              <>
                <Action label="Complete" quiet onPress={() => void completeOccurrence(item)} />
                {item.scheduledStartAt ? <Action label="Remind me" quiet onPress={() => void remindOccurrence(item)} /> : null}
                {reminderKeys.has("occurrence:" + item.id) ? <>
                  <Action label="Snooze 10m" quiet onPress={() => void snoozeOccurrence(item)} />
                  <Action label="Dismiss reminder" quiet onPress={() => void dismissOccurrence(item)} />
                  <Action label="Cancel reminder" quiet onPress={() => void cancelReminder(item)} />
                </> : null}
              </>
            ) : null}
          </View>
        </View>
      ))}
      {!daySchedules.length && !dayOccurrences.length ? <Text style={styles.muted}>Nothing planned for this day.</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#17171B" },
  content: { padding: 20, paddingTop: 28, paddingBottom: 44, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, fontWeight: "700", letterSpacing: 2 },
  heading: { color: "#F4F1EA", fontSize: 30, fontWeight: "700", marginTop: -8 },
  description: { color: "#A09DA6", fontSize: 13, lineHeight: 19, marginTop: -8 },
  panel: { backgroundColor: "#222127", borderColor: "#37353D", borderWidth: 1, borderRadius: 16, padding: 15, gap: 12 },
  sectionTitle: { color: "#F0ECE4", fontSize: 15, fontWeight: "600" },
  muted: { color: "#85828B", fontSize: 11, lineHeight: 16 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 9, backgroundColor: "#302F36", borderWidth: 1, borderColor: "#3A3841" },
  selectedChip: { backgroundColor: "#4A3E2D", borderColor: "#B99661" },
  chipText: { color: "#B7B3BD", fontSize: 11, textTransform: "capitalize" },
  selectedChipText: { color: "#F0D4A5", fontWeight: "700" },
  selectedTarget: { color: "#D9B77E", fontSize: 11 },
  field: { gap: 6 },
  fieldLabel: { color: "#8F8C95", fontSize: 9, letterSpacing: 1.1, fontWeight: "700" },
  input: { backgroundColor: "#19181E", borderColor: "#3A3841", borderWidth: 1, borderRadius: 10, color: "#F4F1EA", paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 },
  action: { backgroundColor: "#D9B77E", paddingHorizontal: 12, paddingVertical: 10, borderRadius: 9, alignItems: "center" },
  actionText: { color: "#221D16", fontSize: 11, fontWeight: "700" },
  quietAction: { backgroundColor: "#302F36", borderWidth: 1, borderColor: "#514B40" },
  quietActionText: { color: "#D9B77E" },
  dayChip: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "#302F36" },
  success: { color: "#9EC6A7", fontSize: 11 },
  error: { color: "#E7A19A", fontSize: 11 },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 5 },
  count: { color: "#D9B77E", fontSize: 11 },
  listCard: { backgroundColor: "#222127", borderColor: "#37353D", borderWidth: 1, borderRadius: 13, padding: 13, gap: 5 },
  cardTitle: { color: "#F0ECE4", fontSize: 12, fontWeight: "600" },
  cardMeta: { color: "#8D8992", fontSize: 10 },
  occurrenceRow: { flexDirection: "row", alignItems: "center", gap: 10 },
});
