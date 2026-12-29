import { t } from "../../src/theme";
import type { ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Hop } from "../../src/components/motion";

/** The chosen tab's icon fills in and hops. */
const icon = (name: "home" | "compass" | "time" | "pie-chart") => ({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) =>
  <Hop active={focused}><Ionicons name={focused ? name : `${name}-outline`} color={color as string} size={size} /></Hop>;

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        animation: "shift",
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: t("#D47A48"),
        tabBarInactiveTintColor: t("#929B9A"),
        // The phone's navigation bar sits below the tabs, not on top of them.
        tabBarStyle: { backgroundColor: t("#19242D"), borderTopColor: t("#35434A"), height: 66 + bottom, paddingTop: 8, paddingBottom: bottom + 7 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home") }} />
      <Tabs.Screen name="explore" options={{ title: "Explore", tabBarIcon: icon("compass") }} />
      <Tabs.Screen name="timeline" options={{ title: "Timeline", tabBarIcon: icon("time") }} />
      <Tabs.Screen name="resources" options={{ title: "Resources", tabBarIcon: icon("pie-chart") }} />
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
