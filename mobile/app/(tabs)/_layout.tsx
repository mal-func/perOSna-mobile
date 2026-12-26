import { t } from "../../src/theme";
import type { ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const icon = (name: keyof typeof Ionicons.glyphMap) => ({ color, size }: { color: ColorValue; size: number }) =>
  <Ionicons name={name} color={color as string} size={size} />;

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: t("#D6A75C"),
        tabBarInactiveTintColor: t("#8D8272"),
        // The phone's navigation bar sits below the tabs, not on top of them.
        tabBarStyle: { backgroundColor: t("#1A1613"), borderTopColor: t("#322B24"), height: 62 + bottom, paddingTop: 6, paddingBottom: bottom + 6 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home-outline") }} />
      <Tabs.Screen name="explore" options={{ title: "Explore", tabBarIcon: icon("compass-outline") }} />
      <Tabs.Screen name="timeline" options={{ title: "Timeline", tabBarIcon: icon("time-outline") }} />
      <Tabs.Screen name="resources" options={{ title: "Resources", tabBarIcon: icon("pie-chart-outline") }} />
      <Tabs.Screen name="calendar" options={{ href: null }} />
      <Tabs.Screen name="search" options={{ href: null }} />
      <Tabs.Screen name="graph" options={{ href: null }} />
      <Tabs.Screen name="data" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen name="history" options={{ href: null }} />
      <Tabs.Screen name="reports" options={{ href: null }} />
    </Tabs>
  );
}
