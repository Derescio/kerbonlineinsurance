import { todayIso } from "#/features/quote/schemas/dates";

// The one line of per-request data a customer's Kerbie is sent (fix after 7.5), after the cached
// prefix. It gives today's London date and the birth-date limits worked out in code: asked to do the
// sum itself, the model called someone born in Oct 2008 under 17 in December 2026.

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "17 Dec 2026" for an ISO day, `years` earlier; 29 Feb in a year without one is 1 Mar */
function yearsBefore(iso: string, years: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return DAY.format(new Date(Date.UTC(y - years, m - 1, d))).replace("Sept", "Sep");
}

/** About 50 fresh tokens a turn, never cached. Whole years first: the model compares those reliably */
export function todayLine(now: Date): string {
  const today = todayIso(now);
  const year = Number(today.slice(0, 4));
  return [
    `Today is ${yearsBefore(today, 0)}.`,
    `A driver born in ${year - 18} or earlier is 17 or over, and one born in ${year - 16} or later is under 17;`,
    `born in ${year - 17}, they're 17 or over only if born on or before ${yearsBefore(today, 17)}.`,
    `A driver born in ${year - 102} or earlier is over 100; born in ${year - 101}, only if born on or before ${yearsBefore(today, 101)}.`,
  ].join(" ");
}
