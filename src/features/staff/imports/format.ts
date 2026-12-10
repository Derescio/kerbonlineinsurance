import { DATASETS, monthLabel } from "#/server/imports/datasets";
import type { ImportDataset } from "#/server/db/schema/values";

// How the imports page writes times, months and dataset names (6.12 brief: "2 Dec, 09:14",
// "November 2026", "Marketing spend"). Times are London's.

export { monthLabel };

const dayTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const dayOnly = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
});

/** "2 Dec, 09:14" */
export function shortTime(iso: string): string {
  const parts = Object.fromEntries(
    dayTime.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  return `${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}`;
}

/** "5 Dec" */
export function shortDay(iso: string): string {
  return dayOnly.format(new Date(iso));
}

/** "Marketing spend" */
export function datasetName(dataset: ImportDataset): string {
  return DATASETS[dataset].name;
}

/** "marketing spend", inside a sentence */
export function datasetPhrase(dataset: ImportDataset): string {
  return DATASETS[dataset].name.toLowerCase();
}

export function rowsLabel(rows: number): string {
  return `${rows.toLocaleString("en-GB")} ${rows === 1 ? "row" : "rows"}`;
}

/** The format as the list writes it: "Workbook" or "CSV" */
export function formatLabel(format: "xlsx" | "csv"): string {
  return format === "xlsx" ? "Workbook" : "CSV";
}
