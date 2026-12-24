import { Alert, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { addNodeAttachment, deleteNodeAttachment, getNodeAttachmentData, listNodeAttachments, type LocalNodeAttachment } from "../db/repository";
import { Button, Chip, Row, ui, useData } from "./ui";

export function Attachments({ nodeId, archived }: { nodeId: string; archived: boolean }) {
  const db = useSQLiteContext();
  const { data, error, act } = useData(() => listNodeAttachments(db, nodeId), [db, nodeId]);

  const add = () => act(async () => {
    const selection = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
    const asset = selection.canceled ? null : selection.assets[0];
    if (!asset) return;
    const info = typeof asset.size === "number" ? null : await FileSystem.getInfoAsync(asset.uri);
    const size = info ? (info.exists ? info.size : undefined) : asset.size;
    if (typeof size !== "number") throw new Error("Could not determine the selected file size.");
    if (size > 5 * 1024 * 1024) throw new Error("Attachments must be 5 MB or smaller.");
    const contentBase64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
    await addNodeAttachment(db, { nodeId, fileName: asset.name, mimeType: asset.mimeType, sizeBytes: size, contentBase64 });
  });

  const share = (attachment: LocalNodeAttachment) => act(async () => {
    const data = await getNodeAttachmentData(db, attachment.id);
    if (!data) throw new Error("Attachment not found.");
    if (!FileSystem.cacheDirectory) throw new Error("Temporary file storage is unavailable.");
    const uri = `${FileSystem.cacheDirectory}perosna-${attachment.id}-${data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    try {
      await FileSystem.writeAsStringAsync(uri, data.contentBase64, { encoding: FileSystem.EncodingType.Base64 });
      await Sharing.shareAsync(uri, { mimeType: data.mimeType, dialogTitle: data.fileName });
    } finally {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
    }
  });

  return (
    <View style={ui.card}>
      <Text style={ui.title}>Files</Text>
      {data?.map((attachment) => <Row key={attachment.id} title={attachment.fileName} meta="Tap to open or share" onPress={() => void share(attachment)}
        right={archived ? null : <Chip label="Remove" onPress={() => Alert.alert("Remove attachment?", attachment.fileName, [
          { text: "Keep", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void act(() => deleteNodeAttachment(db, attachment.id)) },
        ])} />} />)}
      {!archived ? <Button subtle label="Attach a file" onPress={() => void add()} /> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </View>
  );
}
