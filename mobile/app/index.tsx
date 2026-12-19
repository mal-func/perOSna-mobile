import { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { readSession } from "../src/auth/session";

export default function Index() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { let active = true; readSession().then((session) => { if (active) setSignedIn(Boolean(session)); }).catch(() => { if (active) setSignedIn(false); }); return () => { active = false; }; }, []);
  if (signedIn === null) return <View style={{ flex: 1, backgroundColor: "#111115", alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#D9B77E" /></View>;
  return <Redirect href={signedIn ? "/(tabs)" : "/sign-in"} />;
}
