import type { HistoricalSegmentInput } from "@perosna/domain";

/** A correction segment as edited on screen: local "YYYY-MM-DD HH:MM" text. */
export interface SegmentDraft {
  mode: HistoricalSegmentInput["mode"];
  start: string;
  end: string;
  /** Exact stored instants, reused when the text is left unchanged so seconds are not lost. */
  original?: { start: string; end: string };
}

function toText(instant: string): string {
  const date = new Date(instant);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toInstant(text: string): string {
  const match = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})\s*$/.exec(text);
  if (match) {
    const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
    const date = new Date(year, month - 1, day, hour, minute);
    // Rejects rolled-over dates such as 30 February and times skipped by a clock change.
    if (toText(date.toISOString()) === `${match[1]}-${match[2]}-${match[3]} ${String(hour).padStart(2, "0")}:${match[5]}`) {
      return date.toISOString();
    }
  }
  throw new Error(`Use a real date and time as YYYY-MM-DD HH:MM (got “${text}”).`);
}

export function toDraft(mode: SegmentDraft["mode"], startedAt: string, endedAt: string): SegmentDraft {
  return { mode, start: toText(startedAt), end: toText(endedAt), original: { start: startedAt, end: endedAt } };
}

export function fromDraft(draft: SegmentDraft): HistoricalSegmentInput {
  const instant = (text: string, original?: string) => original && text === toText(original) ? original : toInstant(text);
  return {
    mode: draft.mode,
    startedAt: instant(draft.start, draft.original?.start),
    endedAt: instant(draft.end, draft.original?.end),
  };
}
