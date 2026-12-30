/** Local calendar dates as "YYYY-MM-DD", and the grid a month is drawn on. */
const two = (value: number) => String(value).padStart(2, "0");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const dayKey = (at: number | Date): string => {
  const date = new Date(at);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

/** Noon, so that a clock change never moves it to another day. */
export const dayFromKey = (key: string): Date => {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year!, month! - 1, day!, 12);
};

/** "30 December 2026". */
export const dateTitle = (key: string): string => {
  const date = dayFromKey(key);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
};

export const monthTitle = (year: number, month: number): string => {
  const date = new Date(year, month, 1);
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
};

/** Weeks starting Monday; blanks pad the first and last week. */
export function monthGrid(year: number, month: number): Array<Array<string | null>> {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: count }, (_, index) => dayKey(new Date(year, month, index + 1, 12))),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}
