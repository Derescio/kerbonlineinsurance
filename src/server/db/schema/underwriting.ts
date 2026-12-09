import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, oneOf, updatedAt } from "./columns";
import { policyChanges } from "./policies";
import { quoteItems } from "./quotes";
import { staffMembers } from "./staff";
import { products, ratingVersionStatuses, reasonCodes, underwritingOutcomes } from "./values";

// One row per product and version of its rates (4.2, decision 13), filled in 4.8. Each quote item
// points at the version that rated it, so changing rates never changes an issued quote.
export const ratingVersions = pgTable(
  "rating_versions",
  {
    id: id(),
    product: text().notNull(),
    version: integer().notNull(),
    status: text().notNull().default("draft"),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    notes: text(),
    // Why prices moved from the version before, for the renewal reason line (6.3e, decision 15)
    priceChangeReason: text(),
    // SHA-256 of the version's tables (4.8, call 9): the deploy refuses to change a version whose
    // stored hash differs. Null on the test factories' draft versions.
    contentHash: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("rating_versions_product_check", oneOf(t.product, products)),
    check("rating_versions_version_check", sql`${t.version} > 0`),
    check("rating_versions_status_check", oneOf(t.status, ratingVersionStatuses)),
    check(
      "rating_versions_effective_to_check",
      sql`${t.effectiveTo} is null or ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
    unique().on(t.product, t.version),
    // Target of quote_items' composite key
    unique("rating_versions_id_product_unique").on(t.id, t.product),
    // Only one active version per product
    uniqueIndex("rating_versions_one_active_idx")
      .on(t.product)
      .where(sql`${t.status} = 'active'`),
    index().on(t.updatedAt),
  ],
);

// Every underwriting decision on a quote item, automatic (decided_by null) or by a handler (6.11),
// or on a referred policy change (6.11b): exactly one of the two is set. Append-only: the 0002
// trigger refuses UPDATE (decision 8). The current outcome is on quote_items / policy_changes.
export const underwritingDecisions = pgTable(
  "underwriting_decisions",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    quoteItemId: uuid().references(() => quoteItems.id, { onDelete: "cascade" }),
    policyChangeId: uuid().references(() => policyChanges.id, { onDelete: "restrict" }),
    outcome: text().notNull(),
    reasonCode: text(),
    // A handler's surcharge on approval, 0–100%
    loadingPercent: smallint(),
    decidedBy: text().references(() => staffMembers.userId),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check("underwriting_decisions_outcome_check", oneOf(t.outcome, underwritingOutcomes)),
    check(
      "underwriting_decisions_reason_code_check",
      sql`${t.outcome} = 'quoted' or ${t.reasonCode} is not null`,
    ),
    check("underwriting_decisions_reason_code_values_check", oneOf(t.reasonCode, reasonCodes)),
    check(
      "underwriting_decisions_loading_percent_check",
      sql`${t.loadingPercent} is null or (${t.outcome} = 'quoted' and ${t.loadingPercent} between 0 and 100)`,
    ),
    check(
      "underwriting_decisions_one_subject_check",
      sql`num_nonnulls(${t.quoteItemId}, ${t.policyChangeId}) = 1`,
    ),
    index().on(t.quoteItemId),
    index().on(t.policyChangeId),
    index().on(t.decidedBy),
    index().on(t.createdAt),
  ],
);
