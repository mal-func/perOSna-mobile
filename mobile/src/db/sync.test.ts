import { describe, expect, it } from "vitest";
import { toSyncEvent } from "./syncMapping";

describe("sync event mapping", () => {
  it("preserves local event identity as the idempotency key", () => {
    expect(toSyncEvent({
      id: "change-1", event_id: "event-1", event_type: "node_created", entity_type: "node", entity_id: "node-1",
      node_id: "node-1", session_id: null, occurred_at: "2026-12-19T10:00:00.000Z",
      metadata_json: JSON.stringify({ title: "Reading" }),
    })).toEqual({
      eventType: "node_created", entityType: "node", entityId: "node-1",
      nodeId: "node-1", sessionId: null, occurredAt: "2026-12-19T10:00:00.000Z",
      metadata: { title: "Reading" }, idempotencyKey: "change-1",
    });
  });

  it("rejects malformed event metadata before attempting network sync", () => {
    expect(() => toSyncEvent({
      id: "change-2", event_id: "event-2", event_type: "node_updated", entity_type: "node", entity_id: "node-1",
      node_id: null, session_id: null, occurred_at: "2026-12-19T10:00:00.000Z",
      metadata_json: "[]",
    })).toThrow("invalid event metadata");
  });
});
