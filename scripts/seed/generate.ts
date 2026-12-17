import { addDays, SeedBuilder } from "./builders.ts";
import { buildCast, buildStaff } from "./cast.ts";
import { buildCrowd } from "./crowd.ts";
import type { KerbieTopic } from "#/server/db/schema/values";

import { Rng, SEED, SEED_FROM, SEED_TO } from "./random.ts";
import { emptyPlan, type SeedContext, type SeedPlan } from "./types.ts";

// Everything the seed writes, generated in memory (4.9): the staff, the cast, then the crowd, from
// one fixed seed. The same context always gives the same plan.
export function generateSeed(ctx: SeedContext): SeedPlan {
  const root = new Rng(SEED);
  const b = new SeedBuilder(ctx, emptyPlan());
  const staff = buildStaff(b, root.fork("staff"));
  buildCast(b, root.fork("cast"), staff);
  buildCrowd(b, root.fork("crowd"), staff);
  renewalReminders(b, root.fork("renewals"));
  kerbieTopicLabels(b, root.fork("kerbie-topics"));
  return b.plan;
}

// Weights for a year of Kerbie questions (7.4b, decision 6): mostly Kerb's own topics, about 8%
// products Kerb doesn't sell (travel and van most), 6% off-topic, other and complaints
const TOPIC_WEIGHTS: readonly (readonly [KerbieTopic, number])[] = [
  ["car_cover", 160],
  ["claims", 140],
  ["excess", 120],
  ["payments", 100],
  ["home_cover", 90],
  ["renewals", 70],
  ["quotes", 70],
  ["documents", 60],
  ["policy_changes", 50],
  ["reviews", 30],
  ["account", 30],
  ["travel", 25],
  ["van", 20],
  ["pet", 12],
  ["motorbike", 8],
  ["landlord", 6],
  ["business", 6],
  ["life", 4],
  ["complaints", 15],
  ["off_topic", 25],
  ["other", 20],
  ["unlabelled", 5],
];

/** Products Kerb doesn't sell, with the asks Kerbie can't answer from its knowledge */
const HARD_TO_ANSWER: readonly KerbieTopic[] = [
  "van",
  "motorbike",
  "pet",
  "travel",
  "life",
  "landlord",
  "business",
  "other",
  "off_topic",
];

/** The London day of a moment, as the column's default gives it: en-CA writes 2026-06-01 */
const LONDON_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" });

const SEEDED_PAGES = ["/_site/", "/_site/reviews", "/quote/car", "/account", "/account/claims"];

/** About 3,000 labelled questions across the window, with no link to anyone (decision 6) */
function kerbieTopicLabels(b: SeedBuilder, rng: Rng) {
  for (let i = 0; i < 3_000; i++) {
    const topic = rng.weighted(TOPIC_WEIGHTS);
    const answered = !rng.chance(HARD_TO_ANSWER.includes(topic) ? 0.45 : 0.05);
    const createdAt = rng.dateBetween(SEED_FROM, SEED_TO);
    b.plan.kerbieTopics.push({
      createdAt,
      day: LONDON_DAY.format(createdAt),
      actor: rng.chance(0.7) ? "guest" : "customer",
      topic,
      answered,
      handedOff: rng.chance(answered ? 0.03 : 0.4),
      page: rng.pick(SEEDED_PAGES),
    });
  }
}

/** "Your policy renews soon" for active policies ending within 30 days of the window's end */
function renewalReminders(b: SeedBuilder, rng: Rng) {
  const scrubbed = new Set(b.plan.users.filter((u) => u.scrubbed).map((u) => u.id));
  const userOf = new Map(b.plan.customers.map((c) => [c.id, c.userId]));
  for (const policy of b.plan.policies) {
    if (policy.status !== "active") continue;
    const remindAt = addDays(new Date(`${policy.endsOn}T09:00:00Z`), -30);
    if (remindAt > SEED_TO) continue;
    const userId = userOf.get(policy.customerId)!;
    if (scrubbed.has(userId)) continue;
    b.notify(
      rng,
      userId,
      remindAt,
      "policy.renewal_due",
      "Your policy renews soon",
      `Policy ${policy.reference} renews on ${policy.endsOn}.`,
      "/account",
    );
  }
}
