/** Calendar days as local 'YYYY-MM-DD' strings, so a plan never shifts with the clock or DST. */
export type Day = string;

const pad = (n: number) => String(n).padStart(2, '0');

export const toDay = (d: Date | number): Day => {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
};
export const todayDay = (): Day => toDay(Date.now());

const utc = (d: Day) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: Day, n: number): Day => new Date(utc(d) + n * 86_400_000).toISOString().slice(0, 10);
/** Whole days from a to b (negative when b is earlier). */
export const daysBetween = (a: Day, b: Day): number => Math.round((utc(b) - utc(a)) / 86_400_000);

/** Local midnight at the start of a day, in epoch ms. */
export const dayStart = (d: Day): number => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).getTime();
};

export function dayLabel(d: Day, today: Day = todayDay()): string {
  const n = daysBetween(today, d);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  const far = Math.abs(n) > 300;
  return new Date(dayStart(d)).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', ...(far ? { year: 'numeric' as const } : {}),
  });
}
