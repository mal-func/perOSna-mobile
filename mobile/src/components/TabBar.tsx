import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { useRouter, useSegments } from "expo-router";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { t } from "../theme";
import { Hop } from "./motion";

const TABS = [
  { key: "index", label: "Home", icon: "home", href: "/" },
  { key: "explore", label: "Explore", icon: "compass", href: "/explore" },
  { key: "timeline", label: "Timeline", icon: "time", href: "/timeline" },
  { key: "resources", label: "Resources", icon: "pie-chart", href: "/resources" },
] as const;

/** The phone's own bottom inset, for surfaces such as sheets that cover the bar. */
const SystemBottom = createContext<number | null>(null);
export function useSystemBottom(): number {
  const system = useContext(SystemBottom);
  const insets = useSafeAreaInsets();
  return system ?? insets.bottom;
}

/**
 * Every screen with the four main destinations below it. One bar outside the
 * navigator, so it stays on detail pages while back and deep links work as before.
 */
export function TabFrame({ children }: { children: ReactNode }) {
  const router = useRouter();
  const segments = useSegments() as string[];
  const insets = useSafeAreaInsets();
  const [last, setLast] = useState<string>("index");
  const [typing, setTyping] = useState(false);
  const inTabs = segments[0] === "(tabs)" || segments.length === 0;
  const here = inTabs ? segments[1] ?? "index" : null;
  const tab = TABS.find((item) => item.key === here)?.key;
  useEffect(() => { if (tab) setLast(tab); }, [tab]);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setTyping(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const shown = !typing && segments[0] !== "sign-in";

  return (
    <SystemBottom.Provider value={insets.bottom}>
      {/* The bar takes the bottom inset, so screens above it must not add it again. */}
      <SafeAreaInsetsContext.Provider value={shown ? { ...insets, bottom: 0 } : insets}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
      {shown ? <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: t("#19242D"), borderTopColor: t("#35434A"), borderTopWidth: 1, paddingTop: 8, paddingBottom: insets.bottom + 7 }}>
        {TABS.map((item) => {
          const selected = item.key === (tab ?? last);
          const tint = selected ? t("#D47A48") : t("#929B9A");
          return <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected }} style={{ flex: 1, alignItems: "center", minHeight: 48, justifyContent: "center", gap: 2 }}
            onPress={() => { if (inTabs) router.navigate(item.href); else router.dismissTo(item.href); }}>
            <Hop active={selected}><Ionicons name={selected ? item.icon : `${item.icon}-outline`} color={tint} size={22} /></Hop>
            <Text style={{ color: tint, fontSize: 11, fontWeight: "600" }}>{item.label}</Text>
          </Pressable>;
        })}
      </View> : null}
    </SystemBottom.Provider>
  );
}
