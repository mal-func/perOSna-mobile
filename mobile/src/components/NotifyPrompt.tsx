import { useEffect, useState } from "react";
import { Linking, Text } from "react-native";
import * as Notifications from "expo-notifications";

import { Button, Card, notifyChanged, ui } from "./ui";

/** Offered only while something is running and the phone would show nothing about it. */
export function NotifyPrompt({ running }: { running: boolean }) {
  const [state, setState] = useState<"unknown" | "off" | "fine">("unknown");
  useEffect(() => {
    if (running) void Notifications.getPermissionsAsync().then((result) => setState(result.granted ? "fine" : "off"), () => setState("fine"));
  }, [running]);
  if (!running || state !== "off") return null;
  const allow = async () => {
    const result = await Notifications.requestPermissionsAsync();
    if (result.granted) { setState("fine"); notifyChanged(); } else if (!result.canAskAgain) await Linking.openSettings();
  };
  return (
    <Card>
      <Text style={ui.muted}>Allow notifications to see and pause this from outside the app.</Text>
      <Button subtle label="Allow notifications" onPress={() => void allow()} />
    </Card>
  );
}
