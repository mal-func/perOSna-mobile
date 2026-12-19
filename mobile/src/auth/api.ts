import { clearSession, readSession, saveSession, type MobileSession } from "./session";

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4000/api/v1").replace(/\/$/, "");

type Envelope<T> = { success: true; data: T } | { success: false; error?: { message?: string } };
type AuthResponse = { accessToken: string; refreshToken: string; tokenType: "Bearer"; user: { id: string; email: string; name: string } };

async function request<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = await response.json() as Envelope<T>;
  if (!response.ok || !body.success) {
    throw new Error((!body.success ? body.error?.message : undefined) ?? `Request failed (${response.status}).`);
  }
  return body.data;
}

export async function signIn(email: string, password: string): Promise<void> {
  const result = await request<AuthResponse>("/auth/mobile/login", {
    method: "POST", body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  await saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken, userId: result.user.id });
}

async function refreshSession(current: MobileSession): Promise<MobileSession> {
  const next = await request<AuthResponse>("/auth/mobile/refresh", {
    method: "POST", body: JSON.stringify({ refreshToken: current.refreshToken }),
  });
  const session = { accessToken: next.accessToken, refreshToken: next.refreshToken, userId: next.user.id };
  await saveSession(session);
  return session;
}

export async function authenticatedRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let session = await readSession();
  if (!session) throw new Error("Sign in is required.");
  try {
    return await request<T>(path, init, session.accessToken);
  } catch (error) {
    if (!(error instanceof Error) || !/401|expired|invalid/i.test(error.message)) throw error;
    try {
      session = await refreshSession(session);
      return await request<T>(path, init, session.accessToken);
    } catch (refreshError) {
      await clearSession();
      throw refreshError;
    }
  }
}

export async function signOut(): Promise<void> {
  const session = await readSession();
  if (session) {
    try {
      await request("/auth/mobile/logout", {
        method: "POST", body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
    } finally {
      await clearSession();
    }
  }
}
