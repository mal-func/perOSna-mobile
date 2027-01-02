import { useEffect } from "react";
import { usePathname } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { listCurrentSessions, transitionLocalSession } from "../db/repository";
import { notifyChanged } from "../changes";

let here: { nodeId: string; sessionId: string } | null = null;
/** Remembers work begun by answering "yes" on an action's page. */
export const workHere = (nodeId: string, sessionId: string) => { here = { nodeId, sessionId }; };

/** Moves that work to Background once its action's pages are left. */
export function WorkingHere() {
  const db = useSQLiteContext();
  const path = usePathname();
  useEffect(() => {
    if (!here || path.endsWith(`/${here.nodeId}`)) return;
    const left = here;
    here = null;
    void (async () => {
      const session = (await listCurrentSessions(db)).find((item) => item.id === left.sessionId);
      if (session?.status !== "focus") return;
      await transitionLocalSession(db, session.id, { action: "set-mode", mode: "background", at: new Date().toISOString() });
      notifyChanged();
    })().catch(() => undefined);
  }, [db, path]);
  return null;
}
