/** 09:00 local on the given date; with `yearly`, on its next anniversary after `now`. */
export function reminderInstant(date: string, yearly: boolean, now: Date): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) throw new Error("Add a date as YYYY-MM-DD first.");
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const exact = new Date(year, month - 1, day, 9, 0);
  if (exact.getMonth() !== month - 1) throw new Error("That date does not exist.");
  const at = (inYear: number) => {
    // 29 February falls back to 28 February in other years.
    const last = new Date(inYear, month, 0).getDate();
    return new Date(inYear, month - 1, Math.min(day, last), 9, 0);
  };
  let result = exact;
  if (yearly) {
    result = at(now.getFullYear());
    if (result.getTime() <= now.getTime()) result = at(now.getFullYear() + 1);
  }
  if (result.getTime() <= now.getTime()) throw new Error("That date has passed. Use the next anniversary instead.");
  return result.toISOString();
}
