import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import type { HistoricalSegmentInput, TrackingSession } from "@perosna/domain";
import { correctLocalSession, listRecentSessions } from "../../src/db/repository";
function Button({ title, onPress, quiet = false }: { title: string; onPress: () => void; quiet?: boolean }) {
  return <Pressable onPress={onPress} style={[styles.button, quiet && styles.quietButton]}><Text style={[styles.buttonText, quiet && styles.quietText]}>{title}</Text></Pressable>;
}
export default function TimelineScreen() {
  const db = useSQLiteContext();
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [segmentsJson, setSegmentsJson] = useState("[]");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = useMemo(() => sessions.find((item) => item.id === selectedId) ?? null, [sessions, selectedId]);
  const refresh = useCallback(async () => setSessions(await listRecentSessions(db)), [db]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  const beginCorrection = (session: TrackingSession) => {
    setSelectedId(session.id); setReason(""); setMessage(null); setError(null);
    setSegmentsJson(JSON.stringify(session.segments.filter((segment) => segment.endedAt).map((segment) => ({ mode: segment.mode, startedAt: segment.startedAt, endedAt: segment.endedAt })), null, 2));
  };
  const saveCorrection = async () => {
    try {
      if (!selected) throw new Error("Select a session first.");
      const parsed = JSON.parse(segmentsJson) as HistoricalSegmentInput[];
      if (!Array.isArray(parsed) || !parsed.length) throw new Error("Enter at least one corrected segment.");
      await correctLocalSession(db, selected.id, reason, parsed);
      setSelectedId(null); setMessage("Historical correction saved; original history remains in the audit log."); setError(null); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save correction."); }
  };
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.eyebrow}>ACTUAL ACTIVITY</Text><Text style={styles.heading}>Timeline</Text>
    <Text style={styles.description}>Recorded sessions. Correct timestamps or modes with an append-only historical correction.</Text>
    {message ? <Text style={styles.success}>{message}</Text> : null}{error ? <Text style={styles.error}>{error}</Text> : null}
    {!sessions.length ? <Text style={styles.empty}>Your timeline will appear as you track activities.</Text> : sessions.map((session) => <View key={session.id} style={styles.card}>
      <View style={styles.row}><Text style={styles.title}>{session.title}</Text><Text style={styles.status}>{session.status.toUpperCase()}</Text></View>
      <Text style={styles.time}>{new Date(session.startedAt).toLocaleString()} {session.endedAt ? `— ${new Date(session.endedAt).toLocaleTimeString()}` : "— ongoing"}</Text>
      <Text style={styles.meta}>{session.segments.length} effective segment(s)</Text>
      <Button title={selectedId === session.id ? "Editing this session" : "Edit history"} quiet onPress={() => beginCorrection(session)} />
    </View>)}
    {selected ? <View style={styles.editor}>
      <Text style={styles.editorTitle}>Correct: {selected.title}</Text>
      <Text style={styles.hint}>Enter an array of segments. Each needs mode (focus/background), startedAt and endedAt as ISO timestamps with timezone offsets. Segments cannot overlap or extend beyond now.</Text>
      <Text style={styles.label}>REASON</Text><TextInput value={reason} onChangeText={setReason} placeholder="Why is this history being corrected?" placeholderTextColor="#77757D" style={styles.input}/>
      <Text style={styles.label}>CORRECTED SEGMENTS (JSON)</Text><TextInput value={segmentsJson} onChangeText={setSegmentsJson} multiline autoCapitalize="none" style={[styles.input, styles.json]}/>
      <View style={styles.row}><Button title="Save correction" onPress={() => void saveCorrection()}/><Button title="Close" quiet onPress={() => setSelectedId(null)}/></View>
    </View> : null}
  </ScrollView>;
}
const styles = StyleSheet.create({
 screen:{flex:1,backgroundColor:"#101014"},content:{padding:22,paddingTop:64,paddingBottom:40,gap:14},
 eyebrow:{color:"#D9B77E",fontSize:10,letterSpacing:2.4,fontWeight:"700"},heading:{color:"#F4F1EA",fontSize:32,fontWeight:"700"},
 description:{color:"#96939B",fontSize:13,lineHeight:19,marginBottom:8},empty:{color:"#77757D",fontSize:13,paddingVertical:16},
 card:{backgroundColor:"#1C1B21",borderColor:"#34323A",borderWidth:1,borderRadius:15,padding:15,gap:8},
 row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},title:{color:"#F4F1EA",fontSize:14,fontWeight:"600",flex:1},
 status:{color:"#D9B77E",fontSize:9,fontWeight:"700",letterSpacing:1},time:{color:"#AAA6AD",fontSize:11},meta:{color:"#77757D",fontSize:10},
 button:{borderRadius:9,backgroundColor:"#D9B77E",paddingVertical:9,paddingHorizontal:12,alignItems:"center"},buttonText:{color:"#17161A",fontWeight:"700",fontSize:11},
 quietButton:{backgroundColor:"#302F36",borderWidth:1,borderColor:"#514B40"},quietText:{color:"#D9B77E"},
 editor:{backgroundColor:"#242329",borderRadius:16,padding:15,gap:10,borderWidth:1,borderColor:"#514B40"},editorTitle:{color:"#F4F1EA",fontSize:15,fontWeight:"700"},
 hint:{color:"#9A969F",fontSize:10,lineHeight:15},label:{color:"#A7A1A9",fontSize:9,letterSpacing:1,fontWeight:"700"},
 input:{color:"#F4F1EA",backgroundColor:"#17161B",borderColor:"#3A3841",borderWidth:1,borderRadius:9,padding:10,fontSize:11},
 json:{minHeight:170,textAlignVertical:"top",fontFamily:"monospace"},success:{color:"#9EC6A7",fontSize:11},error:{color:"#E7A19A",fontSize:11}
});
