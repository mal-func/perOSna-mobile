import { useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { exportEncryptedLocalBackup, importEncryptedLocalBackup } from "../../src/db/backup";

export default function DataScreen() {
  const db = useSQLiteContext();
  const [raw, setRaw] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const backup = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const json = await exportEncryptedLocalBackup(db, passphrase);
      await Share.share({ title: "PerOSna encrypted local backup", message: json });
      setMessage("Encrypted backup generated. Keep the passphrase separately; it cannot be recovered.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not export backup."); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const result = await importEncryptedLocalBackup(db, raw, passphrase);
      setMessage(`Merge complete: ${result.inserted} row(s) added; ${result.skipped} existing/conflicting row(s) skipped.`);
      setRaw("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore backup."); }
    finally { setBusy(false); }
  };

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.eyebrow}>LOCAL DATA</Text>
    <Text style={styles.heading}>Backup & restore</Text>
    <Text style={styles.description}>Export an encrypted snapshot of on-device SQLite data or merge a previous encrypted backup. No server required.</Text>
    <View style={styles.panel}>
      <Text style={styles.title}>Backup passphrase</Text>
      <Text style={styles.copy}>Use at least 12 characters. The same passphrase is required to restore; PerOSna cannot recover it.</Text>
      <TextInput value={passphrase} onChangeText={setPassphrase} secureTextEntry placeholder="Enter backup passphrase" placeholderTextColor="#77757D" style={styles.password} />
    </View>
    <View style={styles.panel}>
      <Text style={styles.title}>Export encrypted backup</Text>
      <Text style={styles.copy}>Encrypts the JSON snapshot using PBKDF2-SHA256 and XChaCha20-Poly1305, then opens Android's share sheet. Keep the passphrase separate from the backup file.</Text>
      <Pressable disabled={busy || passphrase.trim().length < 12} onPress={() => void backup()} style={[styles.button, (busy || passphrase.trim().length < 12) && styles.disabled]}>
        <Text style={styles.buttonText}>{busy ? "Working…" : "Export encrypted data"}</Text>
      </Pressable>
    </View>
    <View style={styles.panel}>
      <Text style={styles.title}>Restore / merge backup</Text>
      <Text style={styles.copy}>Paste the encrypted backup JSON. Existing rows are preserved; duplicate keys are skipped. This is a merge, not destructive replacement.</Text>
      <TextInput value={raw} onChangeText={setRaw} multiline autoCapitalize="none" placeholder="Paste encrypted backup JSON here…" placeholderTextColor="#77757D" style={styles.input} />
      <Pressable disabled={busy || !raw.trim() || passphrase.trim().length < 12} onPress={() => void restore()} style={[styles.button, (busy || !raw.trim() || passphrase.trim().length < 12) && styles.disabled]}>
        <Text style={styles.buttonText}>{busy ? "Working…" : "Restore / merge"}</Text>
      </Pressable>
    </View>
    {message ? <Text style={styles.success}>{message}</Text> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101014" }, content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  eyebrow: { color: "#D9B77E", fontSize: 10, letterSpacing: 2.4, fontWeight: "700" }, heading: { color: "#F4F1EA", fontSize: 30, fontWeight: "700" },
  description: { color: "#96939B", fontSize: 13, lineHeight: 19 }, panel: { backgroundColor: "#1C1B21", borderColor: "#34323A", borderWidth: 1, borderRadius: 15, padding: 15, gap: 11 },
  title: { color: "#F4F1EA", fontSize: 15, fontWeight: "700" }, copy: { color: "#96939B", fontSize: 11, lineHeight: 17 },
  button: { backgroundColor: "#D9B77E", borderRadius: 9, padding: 12, alignItems: "center" }, buttonText: { color: "#17161A", fontSize: 11, fontWeight: "700" },
  disabled: { opacity: 0.45 }, password: { color: "#F4F1EA", backgroundColor: "#17161B", borderColor: "#3A3841", borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 11 },
  input: { minHeight: 180, color: "#F4F1EA", backgroundColor: "#17161B", borderColor: "#3A3841", borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 10, textAlignVertical: "top", fontFamily: "monospace" },
  success: { color: "#9EC6A7", fontSize: 11 }, error: { color: "#E7A19A", fontSize: 11 },
});
