import { describe, expect, it, vi } from "vitest";

let seed = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `30000000-0000-4000-8000-${(++seed).toString(16).padStart(12, "0")}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));
vi.mock("../notifications", () => ({}));

import { listCovers, setCover } from "../db/covers";
import { exportLocalBackup, importLocalBackup } from "../db/backup";
import { createNode } from "../db/repository";
import { testDatabase } from "../db/testDatabase";
import { activityPicture, defaultCoverKey } from "./keys";

describe("life area pictures", () => {
  it("matches the painted default to the name and is stable for any other", () => {
    expect(defaultCoverKey("My Music", "x")).toBe("music");
    expect(defaultCoverKey("Arts", "x")).toBe("music");
    expect(defaultCoverKey("Healthcare", "x")).toBe("health");
    expect(defaultCoverKey("Start-up", "abc")).toBe(defaultCoverKey("zzz", "abc"));
    expect(defaultCoverKey("Network", "abc")).toBe(defaultCoverKey("zzz", "abc"));
    expect(defaultCoverKey("Garden", "abc")).toBe(defaultCoverKey("Garden", "abc"));
  });

  it("never gives an activity its life area's picture unless its owner chose one", () => {
    const area = { id: "a", title: "Fitness" };
    for (const title of ["Fitness", "Gym", "Stretching", "Reading"]) {
      for (const id of ["x", "y", "z"]) expect(activityPicture({ id, title }, area)).not.toBe("preset:fitness");
    }
    expect(activityPicture({ id: "x", title: "Reading" }, area)).toBe("preset:research");
    expect(activityPicture({ id: "x", title: "Gym", photo: "preset:fitness" }, area)).toBe("preset:fitness");
  });

  it("keeps one chosen photo per area and can go back to the default", async () => {
    const db = (await testDatabase()).asExpoDatabase();
    const area = await createNode(db, { title: "Music", nodeType: "life_area" });
    await setCover(db, area, { base64: "AAAA", mimeType: "image/jpeg" });
    await setCover(db, area, { base64: "BBBB", mimeType: "image/png" });
    expect([...await listCovers(db)]).toEqual([[area, "data:image/png;base64,BBBB"]]);
    await setCover(db, area, null);
    expect((await listCovers(db)).size).toBe(0);
  });

  it("carries a bundled preset cover through backup and restore", async () => {
    const db = (await testDatabase()).asExpoDatabase();
    const area = await createNode(db, { title: "Trips", nodeType: "life_area" });
    await setCover(db, area, { presetKey: "coast" });
    const restored = (await testDatabase()).asExpoDatabase();
    await importLocalBackup(restored, await exportLocalBackup(db));
    expect((await listCovers(restored)).get(area)).toBe("preset:coast");
  });
});
