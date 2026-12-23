import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { archiveNode, createNode, restoreNode, listNodeRelationships, listRecentSessions, startLocalSession, setTaskStatus, transitionLocalSession, updateLocalSessionContextNote, updateNode, addNodeAttachment, listNodeAttachments, getNodeAttachmentData, deleteNodeAttachment, type LocalNodeAttachment, type LocalRelationship, type TaskStatus } from "../../src/db/repository";
import { canContain, type TrackingSession } from "@perosna/domain";
import { NodeExtras } from "../../src/components/NodeExtras";
import { Checkpoints } from "../../src/components/Checkpoints";
import { Breadcrumbs, ChildList, MoveControl } from "../../src/components/Hierarchy";

type NodeRecord = { id: string; node_type: string; title: string; description: string | null; properties_json: string; status: string; created_at: string; updated_at: string };
type RecentEvent = { id: string; event_type: string; occurred_at: string };
type PersonOption = { id: string; title: string };
const CHILD_TYPES = ["subject", "pursuit", "project", "activity", "task", "action", "topic", "chapter", "note", "idea", "resource"];
const childTypesFor = (parentType: string) => CHILD_TYPES.filter((type) => canContain(parentType, type));
const titleCase = (value: string) => value.replace(/\b\w/g, (letter) => letter.toUpperCase());
function readNodeProperty(propertiesJson: string, key: string): string {
  try {
    const value: unknown = JSON.parse(propertiesJson || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const property = (value as Record<string, unknown>)[key];
      return typeof property === "string" ? property : "";
    }
  } catch {
    // Keep the rest of the node usable even if legacy properties are malformed.
  }
  return "";
}
function readTaskStatus(propertiesJson: string): TaskStatus {
  const value = readNodeProperty(propertiesJson, "taskStatus");
  return value === "in_progress" || value === "completed" ? value : "todo";
}
function formatSessionDuration(session: TrackingSession, nowMs: number): string {
  const seconds = session.segments.reduce((total, segment) => {
    const start = Date.parse(segment.startedAt);
    const end = segment.endedAt ? Date.parse(segment.endedAt) : nowMs;
    return total + (Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, (end - start) / 1000) : 0);
  }, 0);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export default function NodeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const db = useSQLiteContext();
  const [node, setNode] = useState<NodeRecord | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [reentryNote, setReentryNote] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [checkpoint, setCheckpoint] = useState("");
  const [resourceUrl, setResourceUrl] = useState("");
  const [source, setSource] = useState("");
  const [creator, setCreator] = useState("");
  const [personRole, setPersonRole] = useState("");
  const [personContext, setPersonContext] = useState("");
  const [preferredContact, setPreferredContact] = useState("");
  const [lastContactDate, setLastContactDate] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [milestoneStatus, setMilestoneStatus] = useState<"planned" | "achieved" | "celebrated" | "cancelled">("planned");
  const [milestoneReflection, setMilestoneReflection] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [taskPriority, setTaskPriority] = useState<"low" | "normal" | "high" | "urgent">("normal");
  const [estimatedMinutes, setEstimatedMinutes] = useState("");
  const [assignedPersonId, setAssignedPersonId] = useState<string | null>(null);
  const [peopleOptions, setPeopleOptions] = useState<PersonOption[]>([]);
  const [eventLocation, setEventLocation] = useState("");
  const [placeAddress, setPlaceAddress] = useState("");
  const [taskStatusValue, setTaskStatusValue] = useState<TaskStatus>("todo");
  const [relationships, setRelationships] = useState<LocalRelationship[]>([]);
  const [attachments, setAttachments] = useState<LocalNodeAttachment[]>([]);
  const [latestSession, setLatestSession] = useState<TrackingSession | null>(null);
  const [sessionContextNote, setSessionContextNote] = useState("");
  const [recentEvents, setRecentEvents] = useState<RecentEvent[]>([]);
  const [childTitle, setChildTitle] = useState("");
  const [childType, setChildType] = useState("task");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const refresh = useCallback(async () => {
    const [record, sessions, events, latestSessionRecord, people] = await Promise.all([
      db.getFirstAsync<NodeRecord>(
        "SELECT id, node_type, title, description, properties_json, status, created_at, updated_at FROM memory_nodes WHERE id = ?",
        id,
      ),
      listRecentSessions(db, id),
      db.getAllAsync<RecentEvent>(
        `SELECT id, event_type, occurred_at FROM domain_events
          WHERE node_id = ? OR entity_id = ?
          ORDER BY occurred_at DESC, id DESC LIMIT 8`,
        id, id,
      ),
      db.getFirstAsync<{ context_note: string | null }>(
        "SELECT context_note FROM tracking_sessions WHERE node_id = ? ORDER BY started_at DESC, id DESC LIMIT 1",
        id,
      ),
      db.getAllAsync<PersonOption>(
        "SELECT id, title FROM memory_nodes WHERE node_type = 'person' AND status = 'active' ORDER BY title COLLATE NOCASE",
      ),
    ]);
    setNode(record);
    setPeopleOptions(people);
    if (record) {
      setTitle(record.title);
      setDescription(record.description ?? "");
      setReentryNote(readNodeProperty(record.properties_json, "reentryNote"));
      setNextStep(readNodeProperty(record.properties_json, "nextStep"));
      setCheckpoint(readNodeProperty(record.properties_json, "checkpoint"));
      setResourceUrl(readNodeProperty(record.properties_json, "resourceUrl"));
      setSource(readNodeProperty(record.properties_json, "source"));
      setCreator(readNodeProperty(record.properties_json, "creator"));
      setPersonRole(readNodeProperty(record.properties_json, "personRole"));
      setPersonContext(readNodeProperty(record.properties_json, "personContext"));
      setPreferredContact(readNodeProperty(record.properties_json, "preferredContact"));
      setLastContactDate(readNodeProperty(record.properties_json, "lastContactDate"));
      setFollowUpDate(readNodeProperty(record.properties_json, "followUpDate"));
      setEventDate(readNodeProperty(record.properties_json, "eventDate"));
      const storedMilestoneStatus = readNodeProperty(record.properties_json, "milestoneStatus");
      setMilestoneStatus(["planned", "achieved", "celebrated", "cancelled"].includes(storedMilestoneStatus)
        ? storedMilestoneStatus as "planned" | "achieved" | "celebrated" | "cancelled" : "planned");
      setMilestoneReflection(readNodeProperty(record.properties_json, "milestoneReflection"));
      setDueDate(readNodeProperty(record.properties_json, "dueDate"));
      const storedPriority = readNodeProperty(record.properties_json, "taskPriority");
      setTaskPriority((["low", "normal", "high", "urgent"].includes(storedPriority) ? storedPriority : "normal") as "low" | "normal" | "high" | "urgent");
      setEstimatedMinutes(readNodeProperty(record.properties_json, "estimatedMinutes"));
      setAssignedPersonId(readNodeProperty(record.properties_json, "assignedPersonId") || null);
      setEventLocation(readNodeProperty(record.properties_json, "eventLocation"));
      setPlaceAddress(readNodeProperty(record.properties_json, "placeAddress"));
      setTaskStatusValue(readTaskStatus(record.properties_json));
      setRelationships(await listNodeRelationships(db, record.id));
      setAttachments(await listNodeAttachments(db, record.id));
      setLatestSession(sessions.find((session) => session.nodeId === record.id) ?? null);
      setSessionContextNote(latestSessionRecord?.context_note ?? "");
      setRecentEvents(events);
    }
  }, [db, id]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const save = async () => {
    try {
      await updateNode(db, id, { title, description, reentryNote, nextStep, checkpoint, resourceUrl, source, creator, personRole, personContext, preferredContact, lastContactDate, followUpDate, eventDate, dueDate, taskPriority, estimatedMinutes: estimatedMinutes.trim() ? Number(estimatedMinutes) : null, assignedPersonId, milestoneStatus, milestoneReflection, eventLocation, placeAddress });
      setEditing(false);
      setMessage("Changes saved locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save item.");
    }
  };
  const startFocus = async () => {
    try {
      await startLocalSession(db, { nodeId: id, title: node?.title ?? "Untitled", mode: "focus" });
      setMessage("Focus session started and saved on this phone.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start a focus session.");
    }
  };

  const addAttachment = async () => {
    try {
      const selection = await DocumentPicker.getDocumentAsync({
        type: "*/*", copyToCacheDirectory: true, multiple: false,
      });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      if (!asset) throw new Error("No file was selected.");
      const picked = typeof asset.size === "number" ? null : await FileSystem.getInfoAsync(asset.uri);
      const fileInfo = picked ? (picked.exists ? picked.size : undefined) : asset.size;
      if (typeof fileInfo !== "number") throw new Error("Could not determine the selected file size.");
      if (fileInfo > 5 * 1024 * 1024) throw new Error("Attachments must be 5 MB or smaller.");
      const contentBase64 = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      await addNodeAttachment(db, {
        nodeId: id, fileName: asset.name, mimeType: asset.mimeType,
        sizeBytes: fileInfo, contentBase64,
      });
      setMessage("File attached and stored offline. It will be included in encrypted backups.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not attach this file.");
    }
  };

  const shareAttachment = async (attachment: LocalNodeAttachment) => {
    let temporaryUri: string | null = null;
    try {
      const data = await getNodeAttachmentData(db, attachment.id);
      if (!data) throw new Error("Attachment not found.");
      if (!FileSystem.cacheDirectory) throw new Error("Temporary file storage is unavailable.");
      const safeName = data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
      temporaryUri = FileSystem.cacheDirectory + "perosna-" + attachment.id + "-" + safeName;
      await FileSystem.writeAsStringAsync(temporaryUri, data.contentBase64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      await Sharing.shareAsync(temporaryUri, { mimeType: data.mimeType, dialogTitle: data.fileName });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open this attachment.");
    } finally {
      if (temporaryUri) await FileSystem.deleteAsync(temporaryUri, { idempotent: true }).catch(() => undefined);
    }
  };

  const removeAttachment = (attachment: LocalNodeAttachment) => Alert.alert(
    "Remove attachment?",
    `Delete ${attachment.fileName} from this resource and its local backups?`,
    [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void (async () => {
        try {
          await deleteNodeAttachment(db, attachment.id);
          setMessage("Attachment removed.");
          setError(null);
          await refresh();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not remove attachment.");
        }
      })() },
    ],
  );

  const saveSessionContextNote = async () => {
    if (!latestSession) return;
    try {
      await updateLocalSessionContextNote(db, latestSession.id, sessionContextNote);
      setMessage("Session note saved locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save session note.");
    }
  };

  const changeTaskStatus = async (status: TaskStatus) => {
    try {
      await setTaskStatus(db, id, status);
      setTaskStatusValue(status);
      setMessage(`Task marked ${status.replace("_", " ")}.`);
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update task status.");
    }
  };

  const addConnectedItem = async () => {
    try {
      await createNode(db, { title: childTitle, nodeType: selectedChildType, parentId: id });
      setChildTitle("");
      setMessage("Connected item created locally.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create connected item.");
    }
  };

  const resumeLastSession = async () => {
    if (!latestSession || latestSession.status !== "paused") return;
    try {
      await transitionLocalSession(db, latestSession.id, { action: "resume", mode: "focus", at: new Date().toISOString() });
      setMessage("Previous session resumed.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resume the previous session.");
    }
  };

  const restore = async () => {
    try {
      await restoreNode(db, id);
      setMessage("Item restored to active views.");
      setError(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restore item.");
    }
  };

  const archive = () => Alert.alert(
    "Archive this item?",
    "It will be hidden from active views. Its relationships and history will remain stored.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Archive", style: "destructive", onPress: () => void (async () => {
        try {
          await archiveNode(db, id);
          router.back();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not archive item.");
        }
      })() },
    ],
  );

  if (!node) return <View style={styles.screen}><Text style={styles.missing}>Item not found.</Text><Pressable onPress={() => router.back()}><Text style={styles.back}>Go back</Text></Pressable></View>;

  const childOptions = childTypesFor(node?.node_type ?? "");
  const selectedChildType = childOptions.includes(childType) ? childType : childOptions[0] ?? "note";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
      <Breadcrumbs nodeId={node.id} refreshKey={relationships} />
      <Text style={styles.eyebrow}>{titleCase(node.node_type)} · {node.status}</Text>
      {editing ? <>
        <TextInput value={title} onChangeText={setTitle} style={styles.titleInput} placeholder="Title" placeholderTextColor="#77757D" />
        <Text style={styles.label}>DESCRIPTION / CONTENT</Text>
        <TextInput value={description} onChangeText={setDescription} multiline style={styles.bodyInput} placeholder="Add context, notes or details…" placeholderTextColor="#77757D" />
        <Text style={styles.label}>WHERE YOU LEFT OFF · RE-ENTRY NOTE</Text>
        <TextInput value={reentryNote} onChangeText={setReentryNote} multiline style={styles.bodyInput} placeholder="What were you exploring? What should you do or read next?" placeholderTextColor="#77757D" />
        <Text style={styles.label}>NEXT STEP</Text>
        <TextInput value={nextStep} onChangeText={setNextStep} multiline style={styles.bodyInput} placeholder="The next concrete action…" placeholderTextColor="#77757D" />
        <Text style={styles.label}>DONE WHEN</Text>
        <TextInput value={checkpoint} onChangeText={setCheckpoint} multiline style={styles.bodyInput} placeholder="What should be true when this is done?" placeholderTextColor="#77757D" />
        {["task", "action"].includes(node.node_type) ? <>
          <Text style={styles.label}>PRIORITY</Text>
          <View style={styles.taskStatusRow}>
            {(["low", "normal", "high", "urgent"] as const).map((priority) => (
              <Pressable key={priority} onPress={() => setTaskPriority(priority)}
                style={[styles.taskStatusChip, taskPriority === priority && styles.taskStatusChipActive]}>
                <Text style={[styles.taskStatusText, taskPriority === priority && styles.taskStatusTextActive]}>{titleCase(priority)}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>ESTIMATED EFFORT (MINUTES)</Text>
          <TextInput value={estimatedMinutes} onChangeText={setEstimatedMinutes} keyboardType="number-pad"
            style={styles.bodyInput} placeholder="e.g. 45" placeholderTextColor="#77757D" />
          <Text style={styles.label}>ASSIGNED TO</Text>
          <View style={styles.taskStatusRow}>
            <Pressable onPress={() => setAssignedPersonId(null)}
              style={[styles.taskStatusChip, assignedPersonId === null && styles.taskStatusChipActive]}>
              <Text style={[styles.taskStatusText, assignedPersonId === null && styles.taskStatusTextActive]}>Unassigned</Text>
            </Pressable>
            {peopleOptions.map((person) => <Pressable key={person.id} onPress={() => setAssignedPersonId(person.id)}
              style={[styles.taskStatusChip, assignedPersonId === person.id && styles.taskStatusChipActive]}>
              <Text style={[styles.taskStatusText, assignedPersonId === person.id && styles.taskStatusTextActive]}>{person.title}</Text>
            </Pressable>)}
          </View>
          <Text style={styles.label}>DUE DATE (YYYY-MM-DD)</Text>
          <TextInput value={dueDate} onChangeText={setDueDate} style={styles.bodyInput} placeholder="YYYY-MM-DD" placeholderTextColor="#77757D" />
        </> : null}
        {["resource", "artifact"].includes(node.node_type) ? <>
          <Text style={styles.label}>RESOURCE URL</Text>
          <TextInput value={resourceUrl} onChangeText={setResourceUrl} autoCapitalize="none" keyboardType="url" style={styles.bodyInput} placeholder="https://…" placeholderTextColor="#77757D" />
          <Text style={styles.label}>SOURCE / PUBLICATION</Text>
          <TextInput value={source} onChangeText={setSource} style={styles.bodyInput} placeholder="Where this came from" placeholderTextColor="#77757D" />
          <Text style={styles.label}>AUTHOR / CREATOR</Text>
          <TextInput value={creator} onChangeText={setCreator} style={styles.bodyInput} placeholder="Author or creator" placeholderTextColor="#77757D" />
        </> : null}
        {node.node_type === "person" ? <>
          <Text style={styles.label}>ROLE / RELATIONSHIP</Text>
          <TextInput value={personRole} onChangeText={setPersonRole} style={styles.bodyInput} placeholder="Role or how you know them" placeholderTextColor="#77757D" />
          <Text style={styles.label}>PREFERRED CONTACT</Text>
          <TextInput value={preferredContact} onChangeText={setPreferredContact} style={styles.bodyInput}
            placeholder="Email, phone, messaging app or preferred channel" placeholderTextColor="#77757D" />
          <Text style={styles.label}>LAST CONTACT DATE (YYYY-MM-DD)</Text>
          <TextInput value={lastContactDate} onChangeText={setLastContactDate} style={styles.bodyInput}
            placeholder="YYYY-MM-DD" placeholderTextColor="#77757D" />
          <Text style={styles.label}>FOLLOW-UP DATE (YYYY-MM-DD)</Text>
          <TextInput value={followUpDate} onChangeText={setFollowUpDate} style={styles.bodyInput}
            placeholder="YYYY-MM-DD" placeholderTextColor="#77757D" />
          <Text style={styles.label}>SOCIAL CONTEXT</Text>
          <TextInput value={personContext} onChangeText={setPersonContext} multiline style={styles.bodyInput} placeholder="Useful context, shared interests, follow-up…" placeholderTextColor="#77757D" />
        </> : null}
        {["event", "moment"].includes(node.node_type) ? <>
          <Text style={styles.label}>DATE (YYYY-MM-DD)</Text>
          <TextInput value={eventDate} onChangeText={setEventDate} style={styles.bodyInput} placeholder="YYYY-MM-DD" placeholderTextColor="#77757D" />
          <Text style={styles.label}>LOCATION</Text>
          <TextInput value={eventLocation} onChangeText={setEventLocation} style={styles.bodyInput} placeholder="Where it happened" placeholderTextColor="#77757D" />
        </> : null}
        {["event", "moment"].includes(node.node_type) ? <>
          <Text style={styles.label}>MILESTONE STATUS</Text>
          <View style={styles.taskStatusRow}>
            {(["planned", "achieved", "celebrated", "cancelled"] as const).map((status) => (
              <Pressable key={status} onPress={() => setMilestoneStatus(status)}
                style={[styles.taskStatusChip, milestoneStatus === status && styles.taskStatusChipActive]}>
                <Text style={[styles.taskStatusText, milestoneStatus === status && styles.taskStatusTextActive]}>
                  {titleCase(status)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>MILESTONE REFLECTION</Text>
          <TextInput value={milestoneReflection} onChangeText={setMilestoneReflection} multiline
            style={styles.bodyInput} placeholder="What changed, what did you learn, or why does this matter?"
            placeholderTextColor="#77757D" />
        </> : null}
        {node.node_type === "place" ? <>
          <Text style={styles.label}>ADDRESS / LOCATION DETAILS</Text>
          <TextInput value={placeAddress} onChangeText={setPlaceAddress} multiline style={styles.bodyInput} placeholder="Address or useful location details" placeholderTextColor="#77757D" />
        </> : null}
        <View style={styles.actions}>
          <Pressable onPress={() => void save()} style={styles.primary}><Text style={styles.primaryText}>Save changes</Text></Pressable>
          <Pressable onPress={() => { setEditing(false); setTitle(node.title); setDescription(node.description ?? ""); setReentryNote(readNodeProperty(node.properties_json, "reentryNote")); setNextStep(readNodeProperty(node.properties_json, "nextStep")); setCheckpoint(readNodeProperty(node.properties_json, "checkpoint")); setResourceUrl(readNodeProperty(node.properties_json, "resourceUrl")); setSource(readNodeProperty(node.properties_json, "source")); setCreator(readNodeProperty(node.properties_json, "creator")); setPersonRole(readNodeProperty(node.properties_json, "personRole")); setPersonContext(readNodeProperty(node.properties_json, "personContext")); setPreferredContact(readNodeProperty(node.properties_json, "preferredContact")); setLastContactDate(readNodeProperty(node.properties_json, "lastContactDate")); setFollowUpDate(readNodeProperty(node.properties_json, "followUpDate")); setEventDate(readNodeProperty(node.properties_json, "eventDate")); setMilestoneStatus((["planned", "achieved", "celebrated", "cancelled"].includes(readNodeProperty(node.properties_json, "milestoneStatus")) ? readNodeProperty(node.properties_json, "milestoneStatus") : "planned") as "planned" | "achieved" | "celebrated" | "cancelled"); setMilestoneReflection(readNodeProperty(node.properties_json, "milestoneReflection")); setDueDate(readNodeProperty(node.properties_json, "dueDate")); setTaskPriority((["low", "normal", "high", "urgent"].includes(readNodeProperty(node.properties_json, "taskPriority")) ? readNodeProperty(node.properties_json, "taskPriority") : "normal") as "low" | "normal" | "high" | "urgent"); setEstimatedMinutes(readNodeProperty(node.properties_json, "estimatedMinutes")); setAssignedPersonId(readNodeProperty(node.properties_json, "assignedPersonId") || null); setEventLocation(readNodeProperty(node.properties_json, "eventLocation")); setPlaceAddress(readNodeProperty(node.properties_json, "placeAddress")); setTaskStatusValue(readTaskStatus(node.properties_json)); }} style={styles.secondary}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
        </View>
      </> : <>
        <Text style={styles.heading}>{node.title}</Text>
        {node.description ? <Text style={styles.body}>{node.description}</Text> : <Text style={styles.muted}>No description yet.</Text>}
        {node.status === "active" ? <View style={styles.actions}>
          <Pressable onPress={() => void startFocus()} style={styles.primary}><Text style={styles.primaryText}>Start focus</Text></Pressable>
          <Pressable onPress={() => router.push({ pathname: "/(tabs)/search", params: { scopeNodeId: node.id } })} style={styles.secondary}>
            <Text style={styles.secondaryText}>Search within this branch</Text>
          </Pressable>
        </View> : null}
        {["task", "action"].includes(node.node_type) ? (
          <View style={styles.contextCard}>
            <Text style={styles.sectionTitle}>Task status</Text>
            {dueDate ? <Text style={styles.contextMeta}>Due {dueDate}</Text> : <Text style={styles.contextMeta}>No due date set.</Text>}
            <Text style={styles.contextMeta}>Priority · {titleCase(taskPriority)}{estimatedMinutes ? ` · ${estimatedMinutes} min estimated` : ""}</Text>
            {assignedPersonId ? <Text style={styles.contextMeta}>Assigned to · {peopleOptions.find((person) => person.id === assignedPersonId)?.title ?? "Unavailable person"}</Text> : <Text style={styles.contextMeta}>Unassigned</Text>}
            <View style={styles.taskStatusRow}>
              {(["todo", "in_progress", "completed"] as TaskStatus[]).map((status) => (
                <Pressable key={status} accessibilityRole="button" disabled={node.status !== "active"}
                  accessibilityState={{ selected: taskStatusValue === status, disabled: node.status !== "active" }}
                  onPress={() => void changeTaskStatus(status)}
                  style={[styles.taskStatusChip, taskStatusValue === status && styles.taskStatusChipActive, node.status !== "active" && styles.disabled]}>
                  <Text style={[styles.taskStatusText, taskStatusValue === status && styles.taskStatusTextActive]}>
                    {status === "todo" ? "To do" : status === "in_progress" ? "In progress" : "Completed"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        <View style={styles.contextCard}>
          <Text style={styles.sectionTitle}>Where you left off</Text>
          {reentryNote ? <Text style={styles.body}>{reentryNote}</Text> : <Text style={styles.muted}>Add a short re-entry note while editing to remember the next step.</Text>}
          {nextStep ? <><Text style={styles.contextMeta}>NEXT STEP</Text><Text style={styles.body}>{nextStep}</Text></> : null}
          {checkpoint ? <><Text style={styles.contextMeta}>DONE WHEN</Text><Text style={styles.body}>{checkpoint}</Text></> : null}
          {latestSession ? <>
            <Text style={styles.contextMeta}>Last session · {latestSession.status.toUpperCase()} · {new Date(latestSession.startedAt).toLocaleString()}</Text>
            <Text style={styles.contextMeta}>{formatSessionDuration(latestSession, nowMs)} recorded</Text>
            <Text style={styles.contextMeta}>SESSION NOTE</Text>
            <TextInput value={sessionContextNote} onChangeText={setSessionContextNote} multiline
              style={[styles.bodyInput, { minHeight: 90 }]} placeholder="What happened in this session? What should carry forward?"
              placeholderTextColor="#77757D" />
            <Pressable onPress={() => void saveSessionContextNote()} style={styles.secondary}>
              <Text style={styles.secondaryText}>Save session note</Text>
            </Pressable>
            {latestSession.status === "paused" ? <Pressable onPress={() => void resumeLastSession()} style={styles.secondary}><Text style={styles.secondaryText}>Resume previous session</Text></Pressable> : null}
          </> : <Text style={styles.contextMeta}>No tracking sessions recorded for this item yet.</Text>}
        </View>
        <Checkpoints key={node.id} nodeId={node.id} archived={node.status === "archived"} />
        <View style={styles.actions}>
          {node.status === "active" ? <>
            <Pressable onPress={() => setEditing(true)} style={styles.primary}><Text style={styles.primaryText}>Edit item</Text></Pressable>
            <Pressable onPress={archive} style={styles.secondary}><Text style={styles.archiveText}>Archive</Text></Pressable>
          </> : <Pressable onPress={() => void restore()} style={styles.primary}><Text style={styles.primaryText}>Restore item</Text></Pressable>}
        </View>
      </>}
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {["resource", "artifact"].includes(node.node_type) ? <View style={styles.contextCard}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Attachments · {attachments.length}</Text>
          <Pressable onPress={() => void addAttachment()} style={styles.secondary}>
            <Text style={styles.secondaryText}>Add file</Text>
          </Pressable>
        </View>
        {attachments.length ? attachments.map((attachment) => (
          <View key={attachment.id} style={styles.relationship}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.relatedTitle}>{attachment.fileName}</Text>
              <Text style={styles.metaText}>{attachment.mimeType} · {(attachment.sizeBytes / 1024).toFixed(0)} KB</Text>
            </View>
            <Pressable onPress={() => void shareAttachment(attachment)} style={styles.secondary}>
              <Text style={styles.secondaryText}>Open / share</Text>
            </Pressable>
            <Pressable onPress={() => removeAttachment(attachment)}><Text style={styles.archiveText}>Remove</Text></Pressable>
          </View>
        )) : <Text style={styles.muted}>No files attached. Files are stored in the local database and included in encrypted backups.</Text>}
      </View> : null}
      {["resource", "artifact"].includes(node.node_type) ? <View style={styles.contextCard}>
        <Text style={styles.sectionTitle}>Resource details</Text>
        {resourceUrl ? <Text style={styles.body}>URL: {resourceUrl}</Text> : null}
        {source ? <Text style={styles.body}>Source: {source}</Text> : null}
        {creator ? <Text style={styles.body}>Author / creator: {creator}</Text> : null}
        {!resourceUrl && !source && !creator ? <Text style={styles.muted}>No resource metadata recorded.</Text> : null}
      </View> : null}
      {node.node_type === "person" ? <View style={styles.contextCard}>
        <Text style={styles.sectionTitle}>People context</Text>
        {personRole ? <Text style={styles.body}>Role: {personRole}</Text> : null}
        {personContext ? <Text style={styles.body}>{personContext}</Text> : null}
        {preferredContact ? <Text style={styles.body}>Preferred contact: {preferredContact}</Text> : null}
        {lastContactDate ? <Text style={styles.contextMeta}>Last contact: {lastContactDate}</Text> : null}
        {followUpDate ? <Text style={styles.contextMeta}>Follow up: {followUpDate}</Text> : null}
        {!personRole && !personContext ? <Text style={styles.muted}>No person context recorded.</Text> : null}
      </View> : null}
      {["event", "moment"].includes(node.node_type) ? <View style={styles.contextCard}>
        <Text style={styles.sectionTitle}>Milestone</Text>
        <Text style={styles.contextMeta}>STATUS · {titleCase(milestoneStatus)}</Text>
        {milestoneReflection ? <Text style={styles.body}>{milestoneReflection}</Text> : null}
        {eventDate ? <Text style={styles.body}>Date: {eventDate}</Text> : null}
        {eventLocation ? <Text style={styles.body}>Location: {eventLocation}</Text> : null}
        {!eventDate && !eventLocation ? <Text style={styles.muted}>No event details recorded.</Text> : null}
      </View> : null}
      {node.node_type === "place" ? <View style={styles.contextCard}>
        <Text style={styles.sectionTitle}>Place details</Text>
        {placeAddress ? <Text style={styles.body}>{placeAddress}</Text> : <Text style={styles.muted}>No address recorded.</Text>}
      </View> : null}
      {node.status === "active" && !editing ? <NodeExtras key={`extras-${node.id}`} nodeId={node.id} nodeType={node.node_type} title={node.title} refreshKey={node.updated_at} /> : null}
      <ChildList nodeId={node.id} refreshKey={relationships} />
      {node.status !== "archived" ? <MoveControl key={node.id} nodeId={node.id} nodeType={node.node_type} onMoved={() => void refresh()} /> : null}
      <View style={styles.metaCard}>
        <Text style={styles.metaText}>Created {new Date(node.created_at).toLocaleString()}</Text>
        <Text style={styles.metaText}>Updated {new Date(node.updated_at).toLocaleString()}</Text>
        <Text style={styles.metaText}>ID {node.id}</Text>
      </View>
      <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Recent activity</Text><Text style={styles.count}>{recentEvents.length}</Text></View>
      {recentEvents.length ? recentEvents.map((event) => <View key={event.id} style={styles.eventRow}>
        <Text style={styles.eventTitle}>{event.event_type.replace(/_/g, " ")}</Text>
        <Text style={styles.metaText}>{new Date(event.occurred_at).toLocaleString()}</Text>
      </View>) : <Text style={styles.muted}>Activity history will appear here as you work with this item.</Text>}
      {node.status === "active" ? <View style={styles.contextCard}>
        <Text style={styles.sectionTitle}>Add something under this item</Text>
        <Text style={styles.muted}>Create a child item here. PerOSna will connect it to this parent in the hierarchy.</Text>
        <View style={styles.childTypes}>
          {childTypesFor(node.node_type).map((type) =>
            <Pressable key={type} onPress={() => setChildType(type)} style={[styles.childType, selectedChildType === type && styles.childTypeActive]}>
              <Text style={[styles.childTypeText, selectedChildType === type && styles.childTypeTextActive]}>{titleCase(type)}</Text>
            </Pressable>
          )}
        </View>
        <TextInput value={childTitle} onChangeText={setChildTitle} style={styles.childInput} placeholder="Name the connected item…" placeholderTextColor="#77757D" returnKeyType="done" onSubmitEditing={() => void addConnectedItem()} />
        <Pressable onPress={() => void addConnectedItem()} disabled={!childTitle.trim()} style={[styles.primary, !childTitle.trim() && styles.disabled]}>
          <Text style={styles.primaryText}>Create connected item</Text>
        </Pressable>
      </View> : null}
      <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Relationships</Text><Text style={styles.count}>{relationships.length}</Text></View>
      <Pressable onPress={() => router.push({ pathname: "/(tabs)/graph", params: { rootId: id } })} style={styles.manageConnections}>
        <Text style={styles.manageConnectionsText}>Manage connections and relationship types</Text>
      </Pressable>
      {relationships.length ? relationships.map((item) => <Pressable key={item.id} onPress={() => router.push(`/node/${item.relatedNodeId}`)} style={styles.relationship}>
        <Text style={styles.direction}>{item.direction === "outgoing" ? "TO" : "FROM"}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.relatedTitle}>{item.relatedNodeTitle}</Text>
          <Text style={styles.metaText}>{item.relationshipType} · {titleCase(item.relatedNodeType)}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>) : <Text style={styles.muted}>No relationships connected yet. Use Graph to add connections.</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" },
  content: { padding: 22, paddingTop: 64, paddingBottom: 44, gap: 13 },
  back: { color: "#D9B77E", fontSize: 12, fontWeight: "700" },
  eyebrow: { color: "#A99C84", fontSize: 9, letterSpacing: 1.2, textTransform: "uppercase" },
  heading: { color: "#F4F1EA", fontSize: 28, fontWeight: "700" },
  titleInput: { color: "#F4F1EA", fontSize: 24, fontWeight: "700", backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#46414A", borderRadius: 11, padding: 12 },
  label: { color: "#A7A1A9", fontSize: 9, letterSpacing: 1, fontWeight: "700" },
  body: { color: "#C0BBC2", fontSize: 13, lineHeight: 20 },
  bodyInput: { color: "#F4F1EA", backgroundColor: "#1C1B21", borderWidth: 1, borderColor: "#46414A", borderRadius: 11, padding: 12, minHeight: 180, textAlignVertical: "top", fontSize: 12 },
  muted: { color: "#85828B", fontSize: 11, lineHeight: 16 },
  actions: { flexDirection: "row", gap: 8 },
  primary: { backgroundColor: "#D9B77E", borderRadius: 9, paddingHorizontal: 14, paddingVertical: 10 },
  primaryText: { color: "#17161A", fontSize: 10, fontWeight: "700" },
  secondary: { backgroundColor: "#302F36", borderRadius: 9, paddingHorizontal: 14, paddingVertical: 10 },
  secondaryText: { color: "#D9B77E", fontSize: 10, fontWeight: "700" },
  archiveText: { color: "#C98D83", fontSize: 10, fontWeight: "700" },
  metaCard: { backgroundColor: "#1C1B21", borderRadius: 11, padding: 12, gap: 5, borderWidth: 1, borderColor: "#34323A" },
  taskStatusRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  taskStatusChip: { borderWidth: 1, borderColor: "#514B40", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 8, backgroundColor: "#302F36" },
  taskStatusChipActive: { backgroundColor: "#4A3E2D", borderColor: "#D9B77E" },
  taskStatusText: { color: "#A7A3AB", fontSize: 10 },
  taskStatusTextActive: { color: "#F0D4A5", fontWeight: "700" },
  contextCard: { backgroundColor: "#242329", borderRadius: 13, padding: 14, gap: 8, borderWidth: 1, borderColor: "#4A4238" },
  contextMeta: { color: "#A7A1A9", fontSize: 10, lineHeight: 15 },
  childTypes: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  childType: { backgroundColor: "#302F36", borderRadius: 16, paddingHorizontal: 9, paddingVertical: 7 },
  childTypeActive: { backgroundColor: "#4A3E2D", borderWidth: 1, borderColor: "#A78B5C" },
  childTypeText: { color: "#B7B3BD", fontSize: 9 },
  childTypeTextActive: { color: "#E5C995", fontWeight: "700" },
  childInput: { backgroundColor: "#17161B", borderWidth: 1, borderColor: "#3A3841", borderRadius: 9, padding: 10, color: "#F4F1EA", fontSize: 12 },
  disabled: { opacity: 0.4 },
  manageConnections: { alignSelf: "flex-start", backgroundColor: "#302F36", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  manageConnectionsText: { color: "#D9B77E", fontSize: 9, fontWeight: "700" },
  eventRow: { backgroundColor: "#1C1B21", borderRadius: 9, padding: 10, gap: 4, borderWidth: 1, borderColor: "#34323A" },
  eventTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600", textTransform: "capitalize" },
  metaText: { color: "#85828B", fontSize: 8 },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
  sectionTitle: { color: "#EAE5DC", fontSize: 14, fontWeight: "700" },
  count: { color: "#85828B", fontSize: 9 },
  relationship: { flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: "#1C1B21", borderRadius: 10, padding: 11, borderWidth: 1, borderColor: "#34323A" },
  direction: { color: "#D9B77E", fontSize: 8, width: 34, fontWeight: "700" },
  relatedTitle: { color: "#EAE5DC", fontSize: 11, fontWeight: "600" },
  chevron: { color: "#A69B89", fontSize: 20 },
  success: { color: "#9EC6A7", fontSize: 10 },
  error: { color: "#E7A19A", fontSize: 10 },
  missing: { color: "#F4F1EA", padding: 22, paddingTop: 70 },
});
