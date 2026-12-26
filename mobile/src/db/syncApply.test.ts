import { describe, expect, it, vi } from "vitest";
import type { SQLiteDatabase } from "expo-sqlite";
import { applyRemoteGraphEvent } from "./syncApply";

function fakeDb(getFirstAsync: ReturnType<typeof vi.fn>) {
  return {
    getFirstAsync,
    runAsync: vi.fn().mockResolvedValue({ changes: 1 }),
  } as unknown as SQLiteDatabase & { runAsync: ReturnType<typeof vi.fn> };
}

describe("remote graph event reconciliation", () => {
  it("materializes a remote node without creating a local outbound change", async () => {
    const db = fakeDb(vi.fn().mockResolvedValue(null));
    await applyRemoteGraphEvent(db, {
      id: "remote-event-1", eventType: "node_created", entityType: "node",
      entityId: "node-1", occurredAt: "2026-12-19T10:00:00.000Z",
      recordedAt: "2026-12-19T10:00:01.000Z",
      metadata: { nodeType: "activity", title: "Reading", description: "Book" },
    });
    expect(db.runAsync).toHaveBeenCalledTimes(1);
    expect(db.runAsync.mock.calls[0][0]).toContain("INSERT INTO memory_nodes");
    expect(db.runAsync.mock.calls[0]).toContain("node-1");
  });

  it("does not overwrite an entity with pending local changes", async () => {
    const db = fakeDb(vi.fn().mockResolvedValue({ id: "pending-change" }));
    await applyRemoteGraphEvent(db, {
      id: "remote-event-2", eventType: "node_updated", entityType: "node",
      entityId: "node-1", occurredAt: "2026-12-19T10:00:00.000Z",
      recordedAt: "2026-12-19T10:00:01.000Z",
      metadata: { title: "Remote title" },
    });
    expect(db.runAsync).not.toHaveBeenCalled();
  });

  it("creates a relationship only when both endpoints exist locally", async () => {
    const getFirstAsync = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "node-a" })
      .mockResolvedValueOnce({ id: "node-b" });
    const db = fakeDb(getFirstAsync);
    await applyRemoteGraphEvent(db, {
      id: "remote-event-3", eventType: "relationship_created", entityType: "relationship",
      entityId: "edge-1", occurredAt: "2026-12-19T10:00:00.000Z",
      recordedAt: "2026-12-19T10:00:01.000Z",
      metadata: { id: "edge-1", sourceId: "node-a", targetId: "node-b", relationshipType: "supports" },
    });
    expect(db.runAsync).toHaveBeenCalledTimes(1);
    expect(db.runAsync.mock.calls[0][0]).toContain("INSERT OR IGNORE INTO memory_relationships");
  });
});
