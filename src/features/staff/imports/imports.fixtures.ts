import type { ImportPage, ImportProblem, ImportUploadDetail, ImportUploadView } from "./types";

// The brief's sample data (12-figma-brief.md): Nadia Brooks's November uploads and Rosa Alvarez's
// October one, seen on 9 Dec 2026.

/** Wednesday 9 December 2026, 11:00 in London */
export const NOW = Date.parse("2026-12-09T11:00:00Z");

const line = (over: Partial<ImportUploadView["batches"][number]>) => ({
  id: "b",
  dataset: "marketing_spend" as const,
  rows: 52,
  status: "ready" as const,
  withdrawnAt: null,
  withdrawnBy: null,
  replacedByUploadAt: null,
  collectedAt: null,
  updatedAt: "2026-12-05T11:20:01.000Z",
  ...over,
});

export const checkingCsv: ImportUploadView = {
  id: "u-checking",
  period: "2026-11",
  format: "csv",
  dataset: "email_campaigns",
  fileName: "email-nov.csv",
  fileId: "f-checking",
  uploadedBy: "Nadia Brooks",
  createdAt: "2026-12-09T10:41:00.000Z",
  status: "checking",
  problemTotal: null,
  batches: [],
};

export const rejectedBook: ImportUploadView = {
  id: "u-rejected",
  period: "2026-11",
  format: "xlsx",
  dataset: null,
  fileName: "kerb-marketing-2026-11-v2.xlsx",
  fileId: "f-rejected",
  uploadedBy: "Nadia Brooks",
  createdAt: "2026-12-08T16:05:00.000Z",
  status: "rejected",
  problemTotal: 3,
  batches: [],
};

export const acceptedBook: ImportUploadView = {
  id: "u-accepted",
  period: "2026-11",
  format: "xlsx",
  dataset: null,
  fileName: "kerb-marketing-2026-11.xlsx",
  fileId: "f-accepted",
  uploadedBy: "Nadia Brooks",
  createdAt: "2026-12-05T11:20:00.000Z",
  status: "accepted",
  problemTotal: null,
  batches: [
    line({
      id: "b-spend",
      dataset: "marketing_spend",
      rows: 52,
      collectedAt: "2026-12-06T02:00:00.000Z",
    }),
    line({ id: "b-fees", dataset: "comparison_site_fees", rows: 48 }),
    line({
      id: "b-email",
      dataset: "email_campaigns",
      rows: 14,
      collectedAt: "2026-12-06T02:00:00.000Z",
    }),
  ],
};

export const draftBook: ImportUploadView = {
  id: "u-draft",
  period: "2026-11",
  format: "xlsx",
  dataset: null,
  fileName: "kerb-marketing-2026-11-draft.xlsx",
  fileId: "f-draft",
  uploadedBy: "Nadia Brooks",
  createdAt: "2026-12-02T09:14:00.000Z",
  status: "accepted",
  problemTotal: null,
  batches: [
    line({
      id: "b-old-spend",
      dataset: "marketing_spend",
      rows: 50,
      status: "superseded",
      replacedByUploadAt: "2026-12-05T11:20:00.000Z",
      collectedAt: "2026-12-03T02:00:00.000Z",
    }),
  ],
};

export const octoberBook: ImportUploadView = {
  id: "u-october",
  period: "2026-10",
  format: "xlsx",
  dataset: null,
  fileName: "kerb-marketing-2026-10.xlsx",
  fileId: "f-october",
  uploadedBy: "Rosa Alvarez",
  createdAt: "2026-11-04T15:32:00.000Z",
  status: "accepted",
  problemTotal: null,
  batches: [
    line({
      id: "b-oct-fees",
      dataset: "comparison_site_fees",
      rows: 52,
      status: "withdrawn",
      withdrawnAt: "2026-11-07T10:00:00.000Z",
      withdrawnBy: "Rosa Alvarez",
    }),
  ],
};

export const firstPage: ImportPage = {
  uploads: [checkingCsv, rejectedBook, acceptedBook, draftBook, octoberBook],
  next: { createdAt: "2026-11-04T15:32:00.000Z", id: "u-october" },
};

export const emptyPage: ImportPage = { uploads: [], next: null };

export const problems: ImportProblem[] = [
  {
    sheet: "marketing_spend",
    row: 14,
    column: "spend_pence",
    message: 'spend_pence must be a whole number of pence. Found "1,845.00"',
  },
  {
    sheet: "comparison_site_fees",
    row: 3,
    column: "site",
    message: "site must be one of comparethemarket, gocompare, moneysupermarket, confused",
  },
  {
    sheet: "email_campaigns",
    row: 9,
    column: "campaign",
    message: "campaign must use only a–z, 0–9, - and _",
  },
];

export const rejectedDetail: ImportUploadDetail = { ...rejectedBook, problems };

export const importedDetail: ImportUploadDetail = { ...acceptedBook, problems: [] };
