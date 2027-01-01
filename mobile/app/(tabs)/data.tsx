import { t } from "../../src/theme";
import { notifyChanged } from "../../src/components/ui";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, KeyboardAvoidingView } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { File, Paths } from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { exportEncryptedLocalBackup, importEncryptedLocalBackup, verifyEncryptedBackup } from "../../src/db/backup";
import { reconcileScheduledReminders } from "../../src/notifications";

type SelectedBackup = { uri: string; name: string };

export default function DataScreen() {
  const db = useSQLiteContext();
  const [selectedFile, setSelectedFile] = useState<SelectedBackup | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const canExport = passphrase.trim().length >= 12 && passphrase === confirmation;

  const backup = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const json = await exportEncryptedLocalBackup(db, passphrase);
      const filename = `perosna-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      const file = new File(Paths.cache, filename);
      file.create();
      await file.write(json);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("File sharing is unavailable on this device. The encrypted backup was created in app cache but could not be shared.");
      }
      await Sharing.shareAsync(file.uri, {
        dialogTitle: "Save or share your PerOSna encrypted backup",
        mimeType: "application/json",
        UTI: "public.json",
      });
      setMessage("Encrypted backup file created. Save it somewhere safe and keep the passphrase separately.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not export backup."); }
    finally { setBusy(false); }
  };

  const chooseBackup = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "application/octet-stream"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) throw new Error("No backup file was selected.");
      if (asset.size && asset.size > 250 * 1024 * 1024) {
        throw new Error("This backup is larger than the 250 MB import limit.");
      }
      setSelectedFile({ uri: asset.uri, name: asset.name });
      setMessage("Backup file selected. Enter its passphrase, then restore.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not select backup file."); }
    finally { setBusy(false); }
  };

  const readSelected = async () => {
    if (!selectedFile) throw new Error("Choose a backup file first.");
    const file = new File(selectedFile.uri);
    if (!file.exists) throw new Error("The selected backup file is no longer available. Select it again.");
    if (file.size && file.size > 250 * 1024 * 1024) {
      throw new Error("This backup is larger than the 250 MB import limit.");
    }
    return file.text();
  };

  const verify = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const { exportedAt, counts } = await verifyEncryptedBackup(await readSelected(), passphrase);
      const count = (table: string) => counts[table] ?? 0;
      setMessage(`Backup is readable. Made ${new Date(exportedAt).toLocaleString()}: ${count("memory_nodes")} items, ${count("memory_relationships")} links, ${count("tracking_sessions")} sessions. Nothing was changed.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not verify backup."); }
    finally { setBusy(false); }
  };

  const restore = async () => {
    if (!selectedFile) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const encrypted = await readSelected();
      const result = await importEncryptedLocalBackup(db, encrypted, passphrase);
      notifyChanged();
      setMessage(`Merge complete: ${result.inserted} row(s) added; ${result.skipped} existing/conflicting row(s) skipped.${result.demoted ? ` ${result.demoted} parent link(s) broke hierarchy rules and were kept as "related to".` : ""}`);
      setSelectedFile(null);
      // Schedule restored reminders on this device. The restore has already succeeded.
      await reconcileScheduledReminders(db).catch(() => undefined);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not restore backup."); }
    finally { setBusy(false); }
  };

  return <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.eyebrow}>LOCAL DATA</Text>
    <Text style={styles.heading}>Backup & restore</Text>
    <Text style={styles.description}>Export an encrypted snapshot of on-device SQLite data or merge a previous backup file. No account or server required.</Text>
    <View style={styles.panel}>
      <Text style={styles.title}>Backup passphrase</Text>
      <Text style={styles.copy}>Use at least 12 characters. The same passphrase is required to restore; PerOSna cannot recover it.</Text>
      <TextInput value={passphrase} onChangeText={setPassphrase} secureTextEntry placeholder="Enter backup passphrase" placeholderTextColor={t("#929B9A")} style={styles.password} autoCapitalize="none" autoCorrect={false} />
      <TextInput value={confirmation} onChangeText={setConfirmation} secureTextEntry placeholder="Repeat passphrase (needed to export)" placeholderTextColor={t("#929B9A")} style={styles.password} autoCapitalize="none" autoCorrect={false} />
    </View>
    <View style={styles.panel}>
      <Text style={styles.title}>Export encrypted backup file</Text>
      <Text style={styles.copy}>Creates a .json backup encrypted with PBKDF2-SHA256 and XChaCha20-Poly1305, then opens the system file share sheet so you can save it to Files or another location. Keep the passphrase separate.</Text>
      <Pressable disabled={busy || !canExport} onPress={() => void backup()} style={[styles.button, (busy || !canExport) && styles.disabled]}>
        <Text style={styles.buttonText}>{busy ? "Working…" : "Create and share backup file"}</Text>
      </Pressable>
    </View>
    <View style={styles.panel}>
      <Text style={styles.title}>Restore / merge backup file</Text>
      <Text style={styles.copy}>Choose a previously exported PerOSna backup file. Existing rows are preserved; duplicate keys are skipped. This is a non-destructive merge.</Text>
      <Pressable disabled={busy} onPress={() => void chooseBackup()} style={[styles.secondaryButton, busy && styles.disabled]}>
        <Text style={styles.secondaryButtonText}>{busy ? "Working…" : selectedFile ? "Choose a different file" : "Choose backup file"}</Text>
      </Pressable>
      {selectedFile ? <Text style={styles.selectedFile}>Selected: {selectedFile.name}</Text> : <Text style={styles.copy}>No backup file selected.</Text>}
      <Pressable disabled={busy || !selectedFile || passphrase.trim().length < 12} onPress={() => void verify()} style={[styles.secondaryButton, (busy || !selectedFile || passphrase.trim().length < 12) && styles.disabled]}>
        <Text style={styles.secondaryButtonText}>{busy ? "Working…" : "Verify file without restoring"}</Text>
      </Pressable>
      <Pressable disabled={busy || !selectedFile || passphrase.trim().length < 12} onPress={() => void restore()} style={[styles.button, (busy || !selectedFile || passphrase.trim().length < 12) && styles.disabled]}>
        <Text style={styles.buttonText}>{busy ? "Working…" : "Restore / merge selected file"}</Text>
      </Pressable>
    </View>
    {message ? <Text style={styles.success}>{message}</Text> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </ScrollView></KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t("#111923") }, content: { padding: 22, paddingTop: 64, paddingBottom: 40, gap: 14 },
  eyebrow: { color: t("#D47A48"), fontSize: 10, letterSpacing: 2.4, fontWeight: "700" }, heading: { color: t("#F0E5D2"), fontSize: 30, fontWeight: "700" },
  description: { color: t("#929B9A"), fontSize: 13, lineHeight: 19 }, panel: { backgroundColor: t("#19242D"), borderColor: t("#35434A"), borderWidth: 1, borderRadius: 15, padding: 15, gap: 11 },
  title: { color: t("#F0E5D2"), fontSize: 15, fontWeight: "700" }, copy: { color: t("#929B9A"), fontSize: 11, lineHeight: 17 },
  button: { backgroundColor: t("#D47A48"), borderRadius: 9, padding: 12, alignItems: "center" }, buttonText: { color: t("#111923"), fontSize: 11, fontWeight: "700" },
  secondaryButton: { backgroundColor: t("#22313A"), borderWidth: 1, borderColor: t("#35434A"), borderRadius: 9, padding: 12, alignItems: "center" },
  secondaryButtonText: { color: t("#D47A48"), fontSize: 11, fontWeight: "700" }, disabled: { opacity: 0.45 },
  password: { color: t("#F0E5D2"), backgroundColor: t("#22313A"), borderColor: t("#35434A"), borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 11 },
  selectedFile: { color: t("#D47A48"), fontSize: 10 }, success: { color: t("#86A88B"), fontSize: 11 }, error: { color: t("#D46F65"), fontSize: 11 },
});
