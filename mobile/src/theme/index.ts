/** The look is chosen once, when the app starts. Dark unless the owner picks light. */
import * as SecureStore from "expo-secure-store";

import { toLight } from "./convert";

const read = (): boolean => {
  try { return SecureStore.getItem("theme") === "light"; } catch { return false; }
};

export const isLight = read();
export const setLight = (light: boolean): void => SecureStore.setItem("theme", light ? "light" : "dark");
export const t = (dark: string): string => isLight ? toLight(dark) : dark;
