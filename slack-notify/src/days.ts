// Days in UTC, which a text has as 2027-01-31.
const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

function textOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Midnight of `day`, or null when there is no such day. */
function startOf(day: string): Date | null {
  const date = new Date(DAY.test(day) ? `${day}T00:00:00Z` : Number.NaN);
  return !Number.isNaN(date.getTime()) && textOf(date) === day ? date : null;
}

export function isDay(text: string): boolean {
  return startOf(text) !== null;
}

/** The day that is `days` after today. */
export function dayAfter(now: Date, days: number): string {
  return textOf(new Date(now.getTime() + days * DAY_MS));
}

/** The days from today to `day`: 0 on that day, and negative after it. */
export function daysUntil(day: string, now: Date): number {
  const today = Math.floor(now.getTime() / DAY_MS);
  return (startOf(day)?.getTime() ?? 0) / DAY_MS - today;
}

/** The day of a time that a tool wrote and the full days since then, or null for another text. */
export function readPast(
  text: string,
  now: Date,
): { readonly day: string; readonly daysAgo: number } | null {
  const time = new Date(text);
  return Number.isNaN(time.getTime())
    ? null
    : {
        day: textOf(time),
        daysAgo: Math.max(0, Math.floor((now.getTime() - time.getTime()) / DAY_MS)),
      };
}
