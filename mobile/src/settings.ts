/** Small choices that belong to this phone rather than to the data. */
import * as SecureStore from "expo-secure-store";

export const readSetting = (key: string): string | null => {
  try { return SecureStore.getItem(key); } catch { return null; }
};
export const writeSetting = (key: string, value: string): void => {
  try { SecureStore.setItem(key, value); } catch { /* the default applies */ }
};
