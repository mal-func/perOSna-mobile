import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { signIn } from "../src/auth/api";

export default function SignInScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!email.trim() || !password) { setError("Enter your email and password."); return; }
    setBusy(true); setError("");
    try { await signIn(email, password); router.replace("/(tabs)"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to sign in."); }
    finally { setBusy(false); }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.panel}>
        <Text style={styles.brand}>PerOSna</Text>
        <Text style={styles.heading}>Sign in</Text>
        <Text style={styles.subheading}>Your personal operating system</Text>
        <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="Email" placeholderTextColor="#85858C" value={email} onChangeText={setEmail} style={styles.input} />
        <TextInput autoComplete="password" secureTextEntry placeholder="Password" placeholderTextColor="#85858C" value={password} onChangeText={setPassword} onSubmitEditing={submit} style={styles.input} />
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" onPress={submit} disabled={busy} style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#17171B" /> : <Text style={styles.buttonText}>Continue</Text>}
        </Pressable>
        <Pressable onPress={() => router.replace("/(tabs)")} style={{ paddingVertical: 14 }}><Text style={{ color: "#D9B77E", textAlign: "center", fontWeight: "600" }}>Continue offline</Text></Pressable>
        <Text style={styles.footer}>Use the account associated with your PerOSna workspace.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#111115", justifyContent: "center", padding: 24 },
  panel: { width: "100%", maxWidth: 440, alignSelf: "center" },
  brand: { color: "#D9B77E", fontSize: 14, fontWeight: "700", letterSpacing: 2, marginBottom: 34, textTransform: "uppercase" },
  heading: { color: "#F5F2EC", fontSize: 32, fontWeight: "700" },
  subheading: { color: "#9A9AA2", fontSize: 14, marginTop: 8, marginBottom: 30 },
  input: { backgroundColor: "#1B1B21", borderColor: "#34343C", borderWidth: 1, borderRadius: 12, color: "#F5F2EC", paddingHorizontal: 16, paddingVertical: 15, marginBottom: 12, fontSize: 16 },
  button: { backgroundColor: "#D9B77E", borderRadius: 12, alignItems: "center", paddingVertical: 15, marginTop: 8 },
  buttonText: { color: "#17171B", fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.55 },
  error: { color: "#F28B82", marginBottom: 8 },
  footer: { color: "#777780", fontSize: 12, marginTop: 22, textAlign: "center" },
});
