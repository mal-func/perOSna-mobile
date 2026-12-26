import { useState } from "react";
import { Linking, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import * as Notifications from "expo-notifications";

import { Button, Card, Chip, Row, Screen, ui, useData } from "../../src/components/ui";
import { isLight, setLight } from "../../src/theme";
import { getInactivityThreshold, setInactivityThreshold } from "../../src/db/repository";

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [light, setLightChoice] = useState(isLight);
  const { data, error, act } = useData(async () => ({
    threshold: await getInactivityThreshold(db),
    notifications: (await Notifications.getPermissionsAsync()).granted,
  }), [db]);

  const allow = () => act(async () => {
    const result = await Notifications.requestPermissionsAsync();
    if (!result.granted && !result.canAskAgain) await Linking.openSettings();
    setMessage(result.granted ? "Reminders are allowed." : "Reminders are still off.");
  });

  return (
    <Screen title="Settings" back={() => router.back()}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      <Card title="Ask if I'm still active after">
        <View style={ui.row}>{([[1800, "30 min"], [3600, "1 hour"], [7200, "2 hours"], [14400, "4 hours"]] as const).map(([seconds, label]) =>
          <Chip key={seconds} label={label} selected={data?.threshold === seconds} onPress={() => void act(() => setInactivityThreshold(db, seconds))} />)}</View>
      </Card>
      <Card title="Reminders">
        <Text style={ui.muted}>{data?.notifications ? "Notifications are allowed." : "Notifications are off, so reminders will not appear."}</Text>
        {data && !data.notifications ? <Button subtle label="Allow notifications" onPress={() => void allow()} /> : null}
      </Card>
      <Card title="Appearance">
        <View style={ui.row}>{([[false, "Dark"], [true, "Light"]] as const).map(([value, label]) =>
          <Chip key={label} label={label} selected={light === value} onPress={() => { setLight(value); setLightChoice(value); }} />)}</View>
        {light !== isLight ? <Text style={ui.muted}>Close PerOSna fully and open it again to switch.</Text> : null}
      </Card>
      <Row title="Reports" meta="Any dates, across everything" onPress={() => router.push("/(tabs)/reports")} />
      <Row title="Backup and restore" meta="Save or load your data as an encrypted file" onPress={() => router.push("/(tabs)/data")} />
      <Row title="History" meta="Everything that changed" onPress={() => router.push("/(tabs)/history")} />
      <Text style={ui.muted}>Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}. Everything stays on this phone.</Text>
    </Screen>
  );
}
