import { useState, type ReactNode } from "react";
import { Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useSQLiteContext } from "expo-sqlite";

import { COVER_CHOICES, defaultCoverKey, type CoverKey } from "../covers/keys";
import { setCover } from "../db/covers";
import { Appear, pressed, Settle } from "./motion";
import { Chip, color, display, ui } from "./ui";

const PAINTED: Record<CoverKey, number> = {
  research: require("../../assets/covers/research.jpg"), career: require("../../assets/covers/career.jpg"),
  health: require("../../assets/covers/health.jpg"), personal: require("../../assets/covers/personal.jpg"),
  music: require("../../assets/covers/music.jpg"), fitness: require("../../assets/covers/fitness.jpg"),
  finance: require("../../assets/covers/finance.jpg"), dusk: require("../../assets/covers/dusk.jpg"),
  coast: require("../../assets/covers/coast.jpg"), forest: require("../../assets/covers/forest.jpg"),
};

export const coverSource = (title: string, id: string, photo?: string) => {
  if (photo?.startsWith("preset:")) return PAINTED[photo.slice(7) as CoverKey] ?? PAINTED.dusk;
  return photo ? { uri: photo } : PAINTED[defaultCoverKey(title, id)];
};

function Picture({ source, accent, height, children }: { source: number | { uri: string }; accent: string; height?: number; children: ReactNode }) {
  return (
    <View style={[{ borderRadius: 24, overflow: "hidden", justifyContent: "flex-end" }, height ? { height } : { aspectRatio: 1 }]}>
      <Settle style={StyleSheet.absoluteFill}><Image source={source} resizeMode="cover" style={{ width: "100%", height: "100%" }} /></Settle>
      <LinearGradient colors={["rgba(17,25,35,0.02)", "rgba(17,25,35,0.92)"]} style={{ padding: 15, paddingTop: 48, gap: 3 }}>
        <View style={{ width: 24, height: 3, borderRadius: 2, backgroundColor: accent, marginBottom: 4 }} />
        {children}
      </LinearGradient>
    </View>
  );
}

const name = { color: "#F0E5D2", fontFamily: display, fontSize: 23, lineHeight: 28 } as const;
const detail = { color: "#D8D2C5", fontSize: 12 } as const;

export function CoverTile({ index, id, title, photo, accent, lines, onPress }: {
  index: number; id: string; title: string; photo?: string; accent: string; lines: string[]; onPress: () => void;
}) {
  return (
    <Appear index={index} style={{ width: "48%" }}>
      <Pressable accessibilityRole="button" onPress={onPress} style={pressed({})}>
        <Picture source={coverSource(title, id, photo)} accent={accent}>
          <Text numberOfLines={2} style={name}>{title}</Text>
          {lines.map((line) => <Text key={line} numberOfLines={1} style={detail}>{line}</Text>)}
        </Picture>
      </Pressable>
    </Appear>
  );
}

export function CoverHeader({ id, title, photo, accent, summary }: { id: string; title: string; photo?: string; accent: string; summary: string }) {
  return (
    <Picture source={coverSource(title, id, photo)} accent={accent} height={180}>
      <Text style={detail}>{summary}</Text>
    </Picture>
  );
}

export function CoverControls({ nodeId, hasPhoto, act }: { nodeId: string; hasPhoto: boolean; act: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const choose = () => act(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.4, base64: true });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    if (!asset.base64) throw new Error("That photo could not be read.");
    await setCover(db, nodeId, { base64: asset.base64, mimeType: asset.mimeType ?? "image/jpeg" });
  });
  const choosePreset = (key: CoverKey) => {
    setOpen(false);
    void act(() => setCover(db, nodeId, { presetKey: key }));
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={ui.row}>
        <Text style={[ui.muted, { color: color.muted }]}>Picture</Text>
        <Chip label="Choose a photo" onPress={() => void choose()} />
        <Chip label="Presets" onPress={() => setOpen(true)} />
        {hasPhoto ? <Chip label="Use default" onPress={() => void act(() => setCover(db, nodeId, null))} /> : null}
      </View>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.62)" }}>
          <Pressable onPress={() => undefined} style={{ backgroundColor: color.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, maxHeight: "76%" }}>
            <View style={[ui.row, { justifyContent: "space-between", marginBottom: 12 }]}>
              <Text style={ui.title}>Choose a cover</Text>
              <Chip label="Close" onPress={() => setOpen(false)} />
            </View>
            <Text style={[ui.muted, { marginBottom: 12 }]}>Bundled images work offline. Your own photo can be used instead.</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {COVER_CHOICES.map((item) => (
                <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={`Use ${item.label} cover`} onPress={() => choosePreset(item.key)} style={{ width: "48%", borderRadius: 14, overflow: "hidden" }}>
                  <Image source={PAINTED[item.key]} style={{ width: "100%", height: 92 }} resizeMode="cover" />
                  <Text style={{ color: color.text, padding: 7, backgroundColor: color.surface }}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
