/** When each page was last opened. A device-local convenience, not part of the record. */
import * as FileSystem from "expo-file-system/legacy";

const file = () => FileSystem.documentDirectory ? `${FileSystem.documentDirectory}opened.json` : null;

export async function readOpened(): Promise<Record<string, string>> {
  try {
    const path = file();
    return path ? JSON.parse(await FileSystem.readAsStringAsync(path)) as Record<string, string> : {};
  } catch { return {}; }
}

export async function markOpened(id: string): Promise<void> {
  try {
    const path = file();
    if (path) await FileSystem.writeAsStringAsync(path, JSON.stringify({ ...await readOpened(), [id]: new Date().toISOString() }));
  } catch { /* only the ordering is lost */ }
}
