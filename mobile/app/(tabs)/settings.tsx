import { useEffect, useState } from "react";
import { AppState, Linking, Platform, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import * as Notifications from "expo-notifications";

import { Button, Card, Chip, Row, Screen, ui, useData } from "../../src/components/ui";
import { isLight, setLight } from "../../src/theme";
import { getInactivityThreshold, setInactivityThreshold } from "../../src/db/repository";
import { readSetting, writeSetting } from "../../src/settings";

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [light, setLightChoice] = useState(isLight);
  const { data, error, act, reload } = useData(async () => ({
    threshold: await getInactivityThreshold(db),
    notifications: (await Notifications.getPermissionsAsync()).granted,
    blocked: Platform.OS === "android" ? (await Promise.all(["perosna-reminders", "perosna-checkins-v2", "perosna-running"].map((id) => Notifications.getNotificationChannelAsync(id))))
      .filter((channel) => channel?.importance === Notifications.AndroidImportance.NONE).map((channel) => channel!.name) : [],
    checkins: readSetting("checkins") !== "off",
    ongoing: readSetting("ongoing") !== "off",
  }), [db]);
  // Coming back from the phone's settings shows what was changed there.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") void reload(); });
    return () => listener.remove();
  }, [reload]);

  const allow = () => act(async () => {
    const result = await Notifications.requestPermissionsAsync();
    if (!result.granted && !result.canAskAgain) await Linking.openSettings();
    setMessage(result.granted ? "Reminders are allowed." : "Reminders are still off.");
  });

  return (
    <Screen title="Settings" back={() => router.back()}>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {message ? <Text style={ui.success}>{message}</Text> : null}
      <Card title="Still working? check-ins">
        <Text style={ui.muted}>Asks about what is in Focus. With no answer in 15 minutes it moves to Background.</Text>
        <View style={ui.row}>{([[true, "On"], [false, "Off"]] as const).map(([value, label]) =>
          <Chip key={label} label={label} selected={data?.checkins === value} onPress={() => void act(async () => writeSetting("checkins", value ? "on" : "off"))} />)}</View>
        <Text style={ui.muted}>Ask after</Text>
        <View style={ui.row}>{([[1800, "30 min"], [3600, "1 hour"], [7200, "2 hours"], [14400, "4 hours"]] as const).map(([seconds, label]) =>
          <Chip key={seconds} label={label} selected={data?.threshold === seconds} onPress={() => void act(() => setInactivityThreshold(db, seconds))} />)}</View>
      </Card>
      <Card title="Ongoing notification">
        <View style={ui.row}>{([[true, "Show"], [false, "Hide"]] as const).map(([value, label]) =>
          <Chip key={label} label={label} selected={data?.ongoing === value} onPress={() => void act(async () => writeSetting("ongoing", value ? "on" : "off"))} />)}</View>
        <Text style={ui.muted}>Stays in the notification shade while something is running. Newer Android versions let you swipe it away; it returns at the next change.</Text>
      </Card>
      <Card title="Notifications">
        <Text style={ui.muted}>{data?.notifications ? "Notifications are allowed." : "Notifications are off, so reminders will not appear."}</Text>
        {data?.blocked.length ? <Text style={ui.error}>Turned off in phone settings: {data.blocked.join(", ")}.</Text> : null}
        {data && !data.notifications ? <Button subtle label="Allow notifications" onPress={() => void allow()} /> : null}
        <Text style={ui.muted}>Android may deliver reminders and check-ins a few minutes late to save battery.</Text>
        <Button subtle label="Phone notification settings" onPress={() => void Linking.openSettings()} />
      </Card>
      <Row title="Backup and restore" meta="Save or load your data as an encrypted file" onPress={() => router.push("/(tabs)/data")} />
      <Row title="History" meta="Everything that changed" onPress={() => router.push("/(tabs)/history")} />
      <Card title="Appearance">
        <View style={ui.row}>{([[false, "Dark"], [true, "Light"]] as const).map(([value, label]) =>
          <Chip key={label} label={label} selected={light === value} onPress={() => { setLight(value); setLightChoice(value); }} />)}</View>
        {light !== isLight ? <Text style={ui.muted}>Close PerOSna fully and open it again to switch.</Text> : null}
      </Card>
      <Row title="Reports" meta="Any dates, across everything" onPress={() => router.push("/(tabs)/reports")} />
      <Text style={ui.muted}>Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}. Everything stays on this phone.</Text>
    </Screen>
  );
}
