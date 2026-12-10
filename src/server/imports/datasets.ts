import {
  AD_PLATFORMS,
  COMPARISON_SITES,
  PLATFORMS_BY_CHANNEL,
  products,
  type ImportDataset,
} from "#/server/db/schema/values";

// The three staff import datasets (6.12, decisions 5–7): their columns in template order, how each
// column is checked, and the rules across columns. Pure, with no imports beyond the closed sets, so
// the page can show the same names and help text. No column holds personal data, and `campaign`,
// the only free text, is a slug, so a formula or a sentence can't get through.

/** A cell as read from a workbook (number, text, date) or a CSV (always text) */
export type Cell = string | number | Date | null;

export type RowData = Record<string, string | number | null>;

export interface RowProblem {
  column: string | null;
  message: string;
}

type ColumnRule =
  | { type: "date"; monday?: boolean }
  | { type: "count" }
  | { type: "pence" }
  | { type: "slug" }
  | { type: "oneOf"; values: readonly string[]; message: string; blankAllowed?: boolean };

export interface DatasetSpec {
  key: ImportDataset;
  name: string;
  columns: readonly string[];
  /** The columns whose values may appear once per batch */
  uniqueBy: readonly string[];
  /** The date column that places a row in the upload's month */
  monthBy: "week" | "send_date";
  /** One line per column, for the template's header notes and the page */
  help: Readonly<Record<string, string>>;
}

const PAID_CHANNELS = ["paid_search", "paid_social", "affiliate"] as const;

const PRODUCT_MESSAGE = "product must be car, home or business";
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const RULES: Readonly<Record<ImportDataset, Readonly<Record<string, ColumnRule>>>> = {
  marketing_spend: {
    week: { type: "date", monday: true },
    channel: {
      type: "oneOf",
      values: PAID_CHANNELS,
      message: `channel must be one of ${PAID_CHANNELS.join(", ")}`,
    },
    platform: {
      type: "oneOf",
      values: AD_PLATFORMS,
      message: `platform must be one of ${AD_PLATFORMS.join(", ")}`,
    },
    campaign: { type: "slug" },
    spend_pence: { type: "pence" },
    impressions: { type: "count" },
    clicks: { type: "count" },
  },
  comparison_site_fees: {
    week: { type: "date", monday: true },
    site: {
      type: "oneOf",
      values: COMPARISON_SITES,
      message: `site must be one of ${COMPARISON_SITES.join(", ")}`,
    },
    product: { type: "oneOf", values: products, message: PRODUCT_MESSAGE },
    appearances: { type: "count" },
    click_throughs: { type: "count" },
    sales_reported: { type: "count" },
    fee_pence: { type: "pence" },
  },
  email_campaigns: {
    send_date: { type: "date" },
    campaign: { type: "slug" },
    product: { type: "oneOf", values: products, message: PRODUCT_MESSAGE, blankAllowed: true },
    sent: { type: "count" },
    delivered: { type: "count" },
    opened: { type: "count" },
    clicked: { type: "count" },
    unsubscribed: { type: "count" },
    cost_pence: { type: "pence" },
  },
};

/** `[smaller, larger]`: the first can't be more than the second */
const SENSE: Readonly<Record<ImportDataset, readonly (readonly [string, string])[]>> = {
  marketing_spend: [["clicks", "impressions"]],
  comparison_site_fees: [["click_throughs", "appearances"]],
  email_campaigns: [
    ["delivered", "sent"],
    ["opened", "delivered"],
    ["clicked", "opened"],
    ["unsubscribed", "delivered"],
  ],
};

const HELP_WEEK = "The Monday the week starts, as a date or YYYY-MM-DD";
const HELP_CAMPAIGN = "Campaign key: a–z, 0–9, - and _ only, up to 64 characters";
const HELP_PENCE = "In pence, a whole number (£1,845.00 is 184500)";

export const DATASETS: Readonly<Record<ImportDataset, DatasetSpec>> = {
  marketing_spend: {
    key: "marketing_spend",
    name: "Marketing spend",
    columns: Object.keys(RULES.marketing_spend),
    uniqueBy: ["week", "channel", "platform", "campaign"],
    monthBy: "week",
    help: {
      week: HELP_WEEK,
      channel: `One of ${PAID_CHANNELS.join(", ")}`,
      platform: PAID_CHANNELS.map(
        (c) => `${c}: ${[...PLATFORMS_BY_CHANNEL[c], "other"].join(", ")}`,
      ).join("; "),
      campaign: HELP_CAMPAIGN,
      spend_pence: HELP_PENCE,
      impressions: "A whole number",
      clicks: "A whole number, no more than impressions",
    },
  },
  comparison_site_fees: {
    key: "comparison_site_fees",
    name: "Comparison site fees",
    columns: Object.keys(RULES.comparison_site_fees),
    uniqueBy: ["week", "site", "product"],
    monthBy: "week",
    help: {
      week: HELP_WEEK,
      site: `One of ${COMPARISON_SITES.join(", ")}`,
      product: "car, home or business",
      appearances: "A whole number",
      click_throughs: "A whole number, no more than appearances",
      sales_reported: "Sales the site reports, a whole number",
      fee_pence: HELP_PENCE,
    },
  },
  email_campaigns: {
    key: "email_campaigns",
    name: "Email campaigns",
    columns: Object.keys(RULES.email_campaigns),
    uniqueBy: ["send_date", "campaign", "product"],
    monthBy: "send_date",
    help: {
      send_date: "The day it was sent, as a date or YYYY-MM-DD",
      campaign: HELP_CAMPAIGN,
      product: "car, home or business; blank when it isn’t about one product",
      sent: "A whole number",
      delivered: "A whole number, no more than sent",
      opened: "A whole number, no more than delivered",
      clicked: "A whole number, no more than opened",
      unsubscribed: "A whole number, no more than delivered",
      cost_pence: HELP_PENCE,
    },
  },
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** `2026-11` → "November 2026" */
export function monthLabel(period: string): string {
  const [year, month] = period.split("-");
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

function blank(cell: Cell): boolean {
  return cell === null || (typeof cell === "string" && cell.trim() === "");
}

/** `YYYY-MM-DD` for a real calendar date, else null */
function isoDate(cell: Cell): string | null {
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? null : cell.toISOString().slice(0, 10);
  }
  if (typeof cell !== "string") return null;
  const text = cell.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
}

function wholeNumber(cell: Cell): number | null {
  if (typeof cell === "number") {
    return Number.isSafeInteger(cell) && cell >= 0 ? cell : null;
  }
  if (typeof cell === "string" && /^\d{1,15}$/.test(cell.trim())) return Number(cell.trim());
  return null;
}

/**
 * What the cell held, for the problem's message, so an uploader sees what was read: text as
 * typed, a number as it is (a formula's 184500.00000000003 included), a date cell as YYYY-MM-DD.
 * Nothing for a blank cell.
 */
function found(cell: Cell): string {
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? "" : `. Found "${cell.toISOString().slice(0, 10)}"`;
  }
  if (typeof cell === "number") return `. Found "${cell}"`;
  return typeof cell === "string" && cell.trim() !== "" ? `. Found "${cell.trim()}"` : "";
}

/** One column's value as stored, or the problem with it */
function checkCell(
  column: string,
  rule: ColumnRule,
  cell: Cell,
): { value: string | number | null } | { problem: string } {
  switch (rule.type) {
    case "date": {
      const date = isoDate(cell);
      if (!date) return { problem: `${column} must be a date (YYYY-MM-DD)${found(cell)}` };
      if (rule.monday && new Date(`${date}T00:00:00Z`).getUTCDay() !== 1) {
        return { problem: `${column} must be a Monday${found(date)}` };
      }
      return { value: date };
    }
    case "count":
    case "pence": {
      const value = wholeNumber(cell);
      if (value !== null) return { value };
      const what = rule.type === "pence" ? "a whole number of pence" : "a whole number";
      return { problem: `${column} must be ${what}${found(cell)}` };
    }
    case "slug": {
      const text = typeof cell === "string" ? cell.trim() : "";
      return SLUG.test(text)
        ? { value: text }
        : { problem: `${column} must use only a–z, 0–9, - and _${found(cell)}` };
    }
    case "oneOf": {
      if (rule.blankAllowed && blank(cell)) return { value: null };
      const text = typeof cell === "string" ? cell.trim() : "";
      return rule.values.includes(text)
        ? { value: text }
        : { problem: `${rule.message}${found(cell)}` };
    }
  }
}

/**
 * Checks one row of a dataset, its cells keyed by column name, for the upload's month (`YYYY-MM`).
 * Every problem in the row is reported, in column order; the cross-column checks run only on
 * columns that passed their own.
 */
export function checkRow(
  dataset: ImportDataset,
  cells: Readonly<Record<string, Cell>>,
  period: string,
): { ok: true; data: RowData } | { ok: false; problems: RowProblem[] } {
  const rules = RULES[dataset];
  const spec = DATASETS[dataset];
  const data: RowData = {};
  const problems: RowProblem[] = [];
  for (const column of spec.columns) {
    const result = checkCell(column, rules[column]!, cells[column] ?? null);
    if ("problem" in result) {
      problems.push({ column, message: result.problem });
      continue;
    }
    data[column] = result.value;
    if (column === spec.monthBy && String(result.value).slice(0, 7) !== period) {
      const label = column === "week" ? "Week" : "Send date";
      problems.push({ column, message: `${label} ${result.value} isn’t in ${monthLabel(period)}` });
    }
  }
  // A paid channel's platform must be one of its own (or other), so spend by platform adds up
  const channel = data.channel;
  const platform = data.platform;
  if (
    dataset === "marketing_spend" &&
    typeof channel === "string" &&
    typeof platform === "string" &&
    platform !== "other"
  ) {
    const own: readonly string[] =
      PLATFORMS_BY_CHANNEL[channel as keyof typeof PLATFORMS_BY_CHANNEL];
    if (!own.includes(platform)) {
      problems.push({
        column: "platform",
        message: `platform for ${channel} must be one of ${[...own, "other"].join(", ")}. Found "${platform}"`,
      });
    }
  }
  for (const [smaller, larger] of SENSE[dataset]) {
    const a = data[smaller];
    const b = data[larger];
    if (typeof a === "number" && typeof b === "number" && a > b) {
      problems.push({ column: smaller, message: `${smaller} can’t be more than ${larger}` });
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, data };
}

const normalise = (header: string) => header.trim().toLowerCase();

/**
 * Matches a sheet's header row to the dataset's columns, ignoring case and surrounding spaces;
 * `order` is the dataset's column for each header in turn.
 */
export function matchHeaders(
  dataset: ImportDataset,
  headers: readonly string[],
): { ok: true; order: string[] } | { ok: false; problems: RowProblem[] } {
  const columns = DATASETS[dataset].columns;
  const order = headers.map(normalise);
  const problems: RowProblem[] = [];
  for (const [i, header] of order.entries()) {
    if (header === "") {
      problems.push({ column: null, message: `Column ${i + 1} has no header` });
    } else if (!columns.includes(header)) {
      problems.push({ column: header, message: `Unknown column '${headers[i]!.trim()}'` });
    }
  }
  const seen = new Set<string>();
  for (const header of order) {
    if (columns.includes(header) && seen.has(header)) {
      problems.push({ column: header, message: `Column '${header}' appears twice` });
    }
    seen.add(header);
  }
  for (const column of columns) {
    if (!seen.has(column)) problems.push({ column, message: `Missing column '${column}'` });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, order };
}
