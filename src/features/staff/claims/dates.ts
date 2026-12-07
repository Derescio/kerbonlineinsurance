import { ukDateFormat } from "#/lib/uk-date";

// Times on the staff claims pages, in London (6.10): "1 Dec, 09:12", "4 Dec 2026, 16:02"

const DAY_TIME = ukDateFormat({
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/London",
});
const LONG_TIME = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/London",
});
const LONG_DAY = ukDateFormat({
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const LONDON_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" });

export const dayTime = (d: Date) => DAY_TIME.format(d);

const YEAR = new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone: "Europe/London" });

/** "1 Dec, 09:12" this year; "9 Dec 2016, 05:32" in another (preview check) */
export function sentAt(d: Date, now: number): string {
  return YEAR.format(d) === YEAR.format(new Date(now)) ? DAY_TIME.format(d) : LONG_TIME.format(d);
}
export const longTime = (d: Date) => LONG_TIME.format(d);
/** An ISO day as "10 Dec 2026" */
export const longDay = (iso: string) => LONG_DAY.format(new Date(`${iso}T12:00:00Z`));

/** "today", "yesterday" or "5 days", by London day */
export function ageLabel(sent: Date, now: number): string {
  const days = Math.round(
    (Date.parse(LONDON_DAY.format(new Date(now))) - Date.parse(LONDON_DAY.format(sent))) /
      86_400_000,
  );
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days`;
}
