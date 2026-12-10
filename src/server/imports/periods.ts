// The months an import may be for (6.12, decision 26): this one and the 23 before it, in London.
// Pure, so the upload dialog offers the same list the server accepts.

export function allowedPeriods(now: Date): string[] {
  const [year, month] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
  })
    .format(now)
    .split("-")
    .map(Number) as [number, number];
  return Array.from({ length: 24 }, (_, i) =>
    new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7),
  );
}
