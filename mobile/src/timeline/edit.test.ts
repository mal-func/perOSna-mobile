import { describe, expect, it } from "vitest";
import type { TrackingSession } from "@perosna/domain";

import { changed, focusOverlaps, retime, timeProblem } from "./edit";

const at = (time: string, day = 1) => Date.parse(`2026-05-0${day}T${time}:00Z`);
const text = (time: number) => new Date(time).toISOString();
const session = (id: string, spans: Array<[string, string | null, ("focus" | "background")?]>): TrackingSession => ({
  id, nodeId: null, title: id, status: "completed", startedAt: text(at(spans[0]![0])), endedAt: null,
  currentStateSince: null, focusGroupId: null, persistentBackground: false,
  segments: spans.map(([start, end, mode], index) => ({ id: `${id}${index}`, sessionId: id, mode: mode ?? "focus", startedAt: text(at(start)), endedAt: end ? text(at(end)) : null })),
});
const plain = (list: Array<{ mode: string; startedAt: string; endedAt: string }>) => list.map((item) => [item.mode, item.startedAt.slice(11, 16), item.endedAt.slice(11, 16)]);
const now = at("23:00");

describe("retime", () => {
  const paused = session("a", [["09:00", "10:00"], ["11:00", "12:00", "background"]]);

  it("extends the outer stretches and keeps the pause between", () => {
    expect(plain(retime(paused, at("08:00"), at("13:00"), now))).toEqual([["focus", "08:00", "10:00"], ["background", "11:00", "13:00"]]);
  });

  it("drops stretches outside the new times", () => {
    expect(plain(retime(paused, at("11:15"), at("11:45"), now))).toEqual([["background", "11:15", "11:45"]]);
    expect(plain(retime(paused, at("09:15"), at("09:45"), now))).toEqual([["focus", "09:15", "09:45"]]);
  });

  it("ends a session left running and can change its mode", () => {
    expect(plain(retime(session("b", [["09:00", null]]), at("09:00"), at("09:30"), now, "background"))).toEqual([["background", "09:00", "09:30"]]);
  });

  it("covers a window that fell inside a pause", () => {
    expect(plain(retime(paused, at("10:10"), at("10:40"), now))).toEqual([["background", "10:10", "10:40"]]);
  });
});

describe("checks", () => {
  it("explains impossible times and allows an end past midnight", () => {
    const show = (time: number) => new Date(time).toISOString().slice(11, 16);
    expect(timeProblem(at("10:00"), at("09:00"), now, show)).toMatch(/must be after the start/);
    expect(timeProblem(at("22:00"), at("23:30"), now, show)).toMatch(/not happened yet/);
    expect(timeProblem(at("23:30"), at("00:30", 2), at("09:00", 2), show)).toBeNull();
  });

  it("names only other Focus time that really overlaps", () => {
    const others = [session("self", [["09:00", "10:00"]]), session("Reading", [["09:30", "10:30"]]), session("Music", [["09:00", "10:00", "background"]])];
    const found = focusOverlaps(others, "self", retime(others[0]!, at("09:00"), at("10:00"), now), now);
    expect(found).toEqual([{ title: "Reading", start: at("09:30"), end: at("10:00") }]);
    expect(focusOverlaps(others, "self", retime(others[0]!, at("09:00"), at("09:30"), now), now)).toEqual([]);
    expect(focusOverlaps(others, "self", retime(others[0]!, at("09:00"), at("10:00"), now, "background"), now)).toEqual([]);
  });

  it("measures the time gained and freed", () => {
    const one = session("a", [["09:00", "10:00"]]);
    expect(changed(retime(one, at("09:00"), at("10:00"), now), retime(one, at("09:30"), at("10:15"), now)))
      .toEqual({ added: 15 * 60_000, freed: 30 * 60_000 });
  });
});
