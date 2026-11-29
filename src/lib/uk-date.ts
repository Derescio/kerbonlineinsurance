// British dates, as Kerb shows them: "15 Sep 2027". en-GB's short month for September is "Sept",
// which reads oddly beside the other three-letter months, so it's trimmed to "Sep".

export function ukDateFormat(options: Intl.DateTimeFormatOptions): { format(date: Date): string } {
  const format = new Intl.DateTimeFormat("en-GB", options);
  return { format: (date) => format.format(date).replace(/\bSept\b/, "Sep") };
}
