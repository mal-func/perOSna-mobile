import * as SecureStore from "expo-secure-store";

const ACCESS_KEY = "perosna.access-token";
const REFRESH_KEY = "perosna.refresh-token";
const USER_KEY = "perosna.user-id";

export type MobileSession = { accessToken: string; refreshToken: string; userId: string };

export async function readSession(): Promise<MobileSession | null> {
  const [accessToken, refreshToken, userId] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_KEY),
    SecureStore.getItemAsync(REFRESH_KEY),
    SecureStore.getItemAsync(USER_KEY),
  ]);
  return accessToken && refreshToken && userId ? { accessToken, refreshToken, userId } : null;
}

export async function saveSession(session: MobileSession): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, session.accessToken),
    SecureStore.setItemAsync(REFRESH_KEY, session.refreshToken),
    SecureStore.setItemAsync(USER_KEY, session.userId),
  ]);
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}
