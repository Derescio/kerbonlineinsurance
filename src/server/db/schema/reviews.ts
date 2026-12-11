import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, oneOf, updatedAt } from "./columns";
import { policies } from "./policies";
import { reviewRejectReasons, reviewStatuses, reviewTags, type ReviewTag } from "./values";

// One review per policy, by the customer who holds it (4.2, decision 9; the UI is 6.7)
export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    policyId: uuid().notNull().unique("reviews_policy_id_unique"),
    customerId: uuid().notNull(),
    rating: smallint().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    // Any of reviewTags, in the list's order (6.7, decision 4)
    tags: text()
      .array()
      .$type<ReviewTag[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: text().notNull().default("pending"),
    // One of reviewRejectReasons on a rejected review (6.8, decision 6), otherwise null
    moderationReason: text(),
    publishedAt: timestamp({ withTimezone: true }),
    // When staff last decided (6.8, decision 7); a customer's edit clears it. Not $onUpdate.
    moderatedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("reviews_rating_check", sql`${t.rating} between 1 and 5`),
    check("reviews_status_check", oneOf(t.status, reviewStatuses)),
    check(
      "reviews_tags_check",
      sql`${t.tags} <@ array[${sql.raw(reviewTags.map((tag) => `'${tag}'`).join(", "))}]::text[]`,
    ),
    check(
      "reviews_moderation_reason_check",
      sql`${t.moderationReason} is null or ${oneOf(t.moderationReason, reviewRejectReasons)}`,
    ),
    check(
      "reviews_published_at_check",
      sql`(${t.status} = 'published') = (${t.publishedAt} is not null)`,
    ),
    foreignKey({
      name: "reviews_policy_fk",
      columns: [t.policyId, t.customerId],
      foreignColumns: [policies.id, policies.customerId],
    }).onDelete("cascade"),
    index().on(t.customerId),
    index().on(t.status),
    index().on(t.createdAt),
    index().on(t.updatedAt),
  ],
);
