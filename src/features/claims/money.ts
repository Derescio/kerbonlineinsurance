// Money as a handler types it, and the settlement's default date (6.10, decision 14). Pure, so the
// dialog and the server share it.

const POUNDS = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** "1,840.00", "£1840" or "1840.5" in pence; null for anything that isn't a plain amount */
export function parsePounds(text: string): number | null {
  const cleaned = text.trim().replace(/^£/, "");
  const match = POUNDS.exec(cleaned);
  if (!match) return null;
  const [whole, fraction = ""] = cleaned.replaceAll(",", "").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** The ISO day `n` working days (Monday to Friday) after `isoDay` */
export function workingDaysFrom(isoDay: string, n: number): string {
  const day = new Date(`${isoDay}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    day.setUTCDate(day.getUTCDate() + 1);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left--;
  }
  return day.toISOString().slice(0, 10);
}
