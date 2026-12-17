import { useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { exportLocalBackup, importLocalBackup } from "../../src/db/backup";
export default function DataScreen() {
 const db=useSQLiteContext(); const [raw,setRaw]=useState(""); const [message,setMessage]=useState<string|null>(null); const [error,setError]=useState<string|null>(null); const [busy,setBusy]=useState(false);
 const backup=async()=>{setBusy(true);setError(null);setMessage(null);try{const json=await exportLocalBackup(db);await Share.share({title:"PerOSna local backup",message:json});setMessage("Backup generated. Save the JSON in a private location. It is not encrypted.");}catch(cause){setError(cause instanceof Error?cause.message:"Could not export backup.");}finally{setBusy(false);}};
 const restore=async()=>{setBusy(true);setError(null);setMessage(null);try{const result=await importLocalBackup(db,raw);setMessage(`Merge complete: ${result.inserted} row(s) added; ${result.skipped} existing/conflicting row(s) skipped.`);setRaw("");}catch(cause){setError(cause instanceof Error?cause.message:"Could not restore backup.");}finally{setBusy(false);}};
 return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
  <Text style={styles.eyebrow}>LOCAL DATA</Text><Text style={styles.heading}>Backup & restore</Text>
  <Text style={styles.description}>Export your on-device SQLite data or merge a previous PerOSna JSON backup. No server required.</Text>
  <View style={styles.panel}><Text style={styles.title}>Export backup</Text><Text style={styles.copy}>Creates a JSON snapshot and opens Android's share sheet. Store it privately. This first version is not encrypted.</Text>
   <Pressable disabled={busy} onPress={()=>void backup()} style={styles.button}><Text style={styles.buttonText}>{busy?"Working…":"Export local data"}</Text></Pressable></View>
  <View style={styles.panel}><Text style={styles.title}>Restore / merge backup</Text><Text style={styles.copy}>Paste a previously exported JSON backup. Existing rows are preserved; duplicate primary keys are skipped. This is a merge, not destructive replacement.</Text>
   <TextInput value={raw} onChangeText={setRaw} multiline autoCapitalize="none" placeholder="Paste backup JSON here…" placeholderTextColor="#77757D" style={styles.input}/>
   <Pressable disabled={busy||!raw.trim()} onPress={()=>void restore()} style={[styles.button,(!raw.trim()||busy)&&styles.disabled]}><Text style={styles.buttonText}>{busy?"Working…":"Restore / merge"}</Text></Pressable></View>
  {message?<Text style={styles.success}>{message}</Text>:null}{error?<Text style={styles.error}>{error}</Text>:null}
 </ScrollView>;
}
const styles=StyleSheet.create({screen:{flex:1,backgroundColor:"#101014"},content:{padding:22,paddingTop:64,paddingBottom:40,gap:14},eyebrow:{color:"#D9B77E",fontSize:10,letterSpacing:2.4,fontWeight:"700"},heading:{color:"#F4F1EA",fontSize:30,fontWeight:"700"},description:{color:"#96939B",fontSize:13,lineHeight:19},panel:{backgroundColor:"#1C1B21",borderColor:"#34323A",borderWidth:1,borderRadius:15,padding:15,gap:11},title:{color:"#F4F1EA",fontSize:15,fontWeight:"700"},copy:{color:"#96939B",fontSize:11,lineHeight:17},button:{backgroundColor:"#D9B77E",borderRadius:9,padding:12,alignItems:"center"},buttonText:{color:"#17161A",fontSize:11,fontWeight:"700"},disabled:{opacity:.45},input:{minHeight:180,color:"#F4F1EA",backgroundColor:"#17161B",borderColor:"#3A3841",borderWidth:1,borderRadius:9,padding:10,fontSize:10,textAlignVertical:"top",fontFamily:"monospace"},success:{color:"#9EC6A7",fontSize:11},error:{color:"#E7A19A",fontSize:11}});
