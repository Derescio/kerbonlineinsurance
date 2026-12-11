import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Acquisition } from "#/features/quote/acquisition";
import { completeHomeJourney, completeJourney } from "#/features/quote/journey-fixtures";
import type { Journey } from "#/features/quote/journey-store";
import { resolveActor } from "#/server/auth/actor";
import { clearReferenceCaches, getCatalogue, upsertReferenceData } from "#/server/data/reference";
import { closeDb, getDb } from "#/server/db/client";
import { quotes } from "#/server/db/schema";
import { withTx } from "#/server/db/tx";
import { CATALOGUE_SOURCES } from "#/server/reference/catalogue/index";
import { RATING_SOURCES } from "#/server/reference/rating/index";
import { SECRET } from "#/test/auth";
import { getOwnerDb, REFERENCE_TABLES, truncateAll, truncateExcept } from "#/test/db";
import { makeUser } from "#/test/factories";

import { saveBundleQuoteFor, saveCarQuote, saveCarQuoteFor, saveHomeQuoteFor } from "./save";

// The visit's acquisition on every saved quote (6.14, decisions 7 and 9): each save stores what the
// browser sorted, a missing one is direct (a tab from before the release), an invalid one is
// refused, and a gate reuse keeps the first save's.

const NOW = new Date("2026-11-11T12:00:00Z");
const ctx = { headers: new Headers() };
const SEARCH: Acquisition = {
  channel: "paid_search",
  platform: "google",
  campaign: "car-brand-search",
};
const EMAIL: Acquisition = { channel: "email", platform: null, campaign: "cross-sell-home" };

async function golf(): Promise<Journey> {
  const journey = completeJourney();
  const row = (await getCatalogue(getDb())).find(
    (r) => r.make === "Volkswagen" && r.model === "Golf" && r.year === 2021,
  )!;
  journey.vehicle = { ...journey.vehicle!, variant: row.variant, catalogueVariantId: row.id };
  return journey;
}

function home(): Journey {
  const journey = completeHomeJourney();
  journey.homeAbout = {
    firstName: "Alex",
    lastName: "Morgan",
    dateOfBirth: "1991-05-12",
    status: "employed",
    occupation: "plumber",
  };
  return journey;
}

async function stored(quoteId: string): Promise<Acquisition> {
  const [row] = await getDb()
    .select({
      channel: quotes.acquisitionChannel,
      platform: quotes.acquisitionPlatform,
      campaign: quotes.acquisitionCampaign,
    })
    .from(quotes)
    .where(eq(quotes.id, quoteId));
  return row as Acquisition;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Kerb <hello@example.com>");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA");
  await truncateAll();
  clearReferenceCaches();
  await upsertReferenceData(getOwnerDb(), {
    rating: structuredClone(RATING_SOURCES),
    catalogue: structuredClone(CATALOGUE_SOURCES),
  });
});
beforeEach(async () => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await truncateExcept(REFERENCE_TABLES);
  clearReferenceCaches();
});
afterEach(() => warn.mockRestore());
afterAll(async () => {
  vi.unstubAllEnvs();
  await closeDb();
});

describe("a saved quote's acquisition (6.14)", () => {
  it("each save stores the visit's acquisition", async () => {
    const user = await makeUser();
    const car = await withTx(getDb(), async (tx) =>
      saveCarQuoteFor(tx, user.id, {
        journey: await golf(),
        now: NOW,
        acquisition: SEARCH,
      }),
    );
    expect(car).toMatchObject({ status: "saved" });
    if (car.status === "saved") expect(await stored(car.quoteId)).toEqual(SEARCH);

    const other = await makeUser();
    const house = await withTx(getDb(), (tx) =>
      saveHomeQuoteFor(tx, other.id, { journey: home(), now: NOW, acquisition: EMAIL }),
    );
    expect(house).toMatchObject({ status: "saved" });
    if (house.status === "saved") expect(await stored(house.quoteId)).toEqual(EMAIL);

    const third = await makeUser();
    const affiliate: Acquisition = { channel: "affiliate", platform: "awin", campaign: null };
    const both = await withTx(getDb(), async (tx) =>
      saveBundleQuoteFor(tx, third.id, {
        car: await golf(),
        home: home(),
        now: NOW,
        acquisition: affiliate,
      }),
    );
    expect(both).toMatchObject({ status: "saved" });
    if (both.status === "saved") expect(await stored(both.quoteId)).toEqual(affiliate);
  });

  it("a save without acquisition stores direct", async () => {
    const user = await makeUser();
    const saved = await withTx(getDb(), async (tx) =>
      saveCarQuoteFor(tx, user.id, { journey: await golf(), now: NOW }),
    );
    expect(saved).toMatchObject({ status: "saved" });
    if (saved.status === "saved") {
      expect(await stored(saved.quoteId)).toEqual({
        channel: "direct",
        platform: null,
        campaign: null,
      });
    }
  });

  it("a save with an invalid acquisition is refused", async () => {
    const user = await makeUser();
    const actor = (await resolveActor(getDb(), user.id))!;
    const result = await saveCarQuote(
      actor,
      {
        input: {
          journey: await golf(),
          acquisition: { channel: "organic", platform: "google", campaign: null },
        },
        idempotencyKey: randomUUID(),
      },
      ctx,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await getDb().select().from(quotes)).toEqual([]);
  });

  it("a gate reuse keeps the first quote's channel", async () => {
    const user = await makeUser();
    const journey = await golf();
    const first = await withTx(getDb(), (tx) =>
      saveCarQuoteFor(tx, user.id, { journey, now: NOW, acquisition: SEARCH }),
    );
    if (first.status !== "saved") throw new Error("not saved");
    const again = await withTx(getDb(), (tx) =>
      saveCarQuoteFor(tx, user.id, {
        journey,
        now: NOW,
        acquisition: EMAIL,
        reuseQuoteId: first.quoteId,
      }),
    );
    expect(again).toEqual(first);
    expect(await stored(first.quoteId)).toEqual(SEARCH);
  });
});
