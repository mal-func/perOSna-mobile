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
        <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="Email" placeholderTextColor="#8D8272" value={email} onChangeText={setEmail} style={styles.input} />
        <TextInput autoComplete="password" secureTextEntry placeholder="Password" placeholderTextColor="#8D8272" value={password} onChangeText={setPassword} onSubmitEditing={submit} style={styles.input} />
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" onPress={submit} disabled={busy} style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#1A1613" /> : <Text style={styles.buttonText}>Continue</Text>}
        </Pressable>
        <Pressable onPress={() => router.replace("/(tabs)")} style={{ paddingVertical: 14 }}><Text style={{ color: "#D6A75C", textAlign: "center", fontWeight: "600" }}>Continue offline</Text></Pressable>
        <Text style={styles.footer}>Use the account associated with your PerOSna workspace.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#15120F", justifyContent: "center", padding: 24 },
  panel: { width: "100%", maxWidth: 440, alignSelf: "center" },
  brand: { color: "#D6A75C", fontSize: 14, fontWeight: "700", letterSpacing: 2, marginBottom: 34, textTransform: "uppercase" },
  heading: { color: "#F3ECDF", fontSize: 32, fontWeight: "700" },
  subheading: { color: "#9F9484", fontSize: 14, marginTop: 8, marginBottom: 30 },
  input: { backgroundColor: "#1E1A16", borderColor: "#3A322A", borderWidth: 1, borderRadius: 12, color: "#F3ECDF", paddingHorizontal: 16, paddingVertical: 15, marginBottom: 12, fontSize: 16 },
  button: { backgroundColor: "#D6A75C", borderRadius: 12, alignItems: "center", paddingVertical: 15, marginTop: 8 },
  buttonText: { color: "#1A1613", fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.55 },
  error: { color: "#D08A6E", marginBottom: 8 },
  footer: { color: "#857A6B", fontSize: 12, marginTop: 22, textAlign: "center" },
});
