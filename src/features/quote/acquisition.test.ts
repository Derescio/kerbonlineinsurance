import { describe, expect, it } from "vite-plus/test";

import {
  acquisitionInput,
  attributionParams,
  DIRECT,
  sortVisit,
  type Acquisition,
} from "./acquisition";

const OWN = "kerb.example";
const sort = (search: string, referrer = "") => sortVisit({ search, referrer, ownHost: OWN });
const a = (
  channel: Acquisition["channel"],
  platform: Acquisition["platform"] = null,
  campaign: Acquisition["campaign"] = null,
): Acquisition => ({ channel, platform, campaign });

describe("sortVisit", () => {
  it("a comparison site source wins whatever the medium", () => {
    expect(sort("?utm_source=ctm&utm_medium=cpc")).toEqual(
      a("comparison_site", null, "comparethemarket"),
    );
    expect(sort("?utm_source=gocompare")).toEqual(a("comparison_site", null, "gocompare"));
    expect(sort("?utm_source=msm&utm_medium=email")).toEqual(
      a("comparison_site", null, "moneysupermarket"),
    );
    expect(sort("?utm_source=money-supermarket")).toEqual(
      a("comparison_site", null, "moneysupermarket"),
    );
    expect(sort("?utm_source=compare-the-market")).toEqual(
      a("comparison_site", null, "comparethemarket"),
    );
    expect(sort("?utm_source=confused-com")).toEqual(a("comparison_site", null, "confused"));
  });

  it.each([
    ["cpc", "paid_search"],
    ["ppc", "paid_search"],
    ["paid_search", "paid_search"],
    ["paidsearch", "paid_search"],
    ["sem", "paid_search"],
    ["paid_social", "paid_social"],
    ["paidsocial", "paid_social"],
    ["social_paid", "paid_social"],
    ["social-paid", "paid_social"],
    ["affiliate", "affiliate"],
    ["affiliates", "affiliate"],
    ["partner", "affiliate"],
    ["email", "email"],
    ["e-mail", "email"],
    ["newsletter", "email"],
  ] as const)("medium %s maps to %s", (medium, channel) => {
    expect(sort(`?utm_medium=${medium}`).channel).toBe(channel);
  });

  it("a comparison medium takes the site from the referrer, then the source, else falls through", () => {
    expect(sort("?utm_medium=pcw", "https://www.gocompare.com/x")).toEqual(
      a("comparison_site", null, "gocompare"),
    );
    expect(sort("?utm_medium=aggregator&utm_source=confused")).toEqual(
      a("comparison_site", null, "confused"),
    );
    expect(sort("?utm_medium=comparison")).toEqual(DIRECT);
    expect(sort("?utm_medium=comparison", "https://www.bing.com/")).toEqual(a("organic"));
  });

  it("click ids mark paid traffic without UTMs", () => {
    expect(sort("?gclid=abc")).toEqual(a("paid_search", "google"));
    expect(sort("?gbraid=abc")).toEqual(a("paid_search", "google"));
    expect(sort("?wbraid=abc")).toEqual(a("paid_search", "google"));
    expect(sort("?msclkid=abc")).toEqual(a("paid_search", "bing"));
    expect(sort("?ttclid=abc")).toEqual(a("paid_social", "tiktok"));
    expect(sort("?fbclid=abc")).toEqual(DIRECT);
    expect(sort("?gclid=abc&utm_campaign=car-brand-search")).toEqual(
      a("paid_search", "google", "car-brand-search"),
    );
  });

  it("an unknown medium falls back to the referrer", () => {
    expect(sort("?utm_medium=banner", "https://www.google.co.uk/")).toEqual(a("organic"));
    expect(sort("?utm_medium=banner&utm_source=google")).toEqual(DIRECT);
  });

  it("sorts referrer hosts", () => {
    expect(sort("", "https://www.comparethemarket.com/car")).toEqual(
      a("comparison_site", null, "comparethemarket"),
    );
    expect(sort("", "https://quotes.moneysupermarket.com/")).toEqual(
      a("comparison_site", null, "moneysupermarket"),
    );
    expect(sort("", "https://www.confused.com/")).toEqual(a("comparison_site", null, "confused"));
    for (const ref of [
      "https://www.google.com/",
      "https://www.google.co.uk/",
      "https://www.bing.com/search",
      "https://duckduckgo.com/",
      "https://uk.search.yahoo.com/",
      "https://www.ecosia.org/",
      "https://t.co/xyz",
      "https://l.facebook.com/",
      "https://www.instagram.com/",
      "https://x.com/",
      "https://twitter.com/",
      "https://www.tiktok.com/",
      "https://www.linkedin.com/",
      "https://uk.pinterest.com/",
      "https://www.reddit.com/",
      "https://www.snapchat.com/",
      "https://blog.example.org/post",
    ]) {
      expect(sort("", ref), ref).toEqual(a("organic"));
    }
  });

  it("own host, no referrer or an unparsable referrer is direct", () => {
    expect(sort("")).toEqual(DIRECT);
    expect(sort("", `https://${OWN}/quote`)).toEqual(DIRECT);
    expect(sort("", "not a url")).toEqual(DIRECT);
  });

  it("platform aliases, and other for an unknown paid source", () => {
    expect(sort("?utm_source=fb&utm_medium=paid_social")).toEqual(a("paid_social", "meta"));
    expect(sort("?utm_source=instagram&utm_medium=paid_social")).toEqual(a("paid_social", "meta"));
    expect(sort("?utm_source=twitter&utm_medium=paid_social")).toEqual(a("paid_social", "x"));
    expect(sort("?utm_source=adwords&utm_medium=cpc")).toEqual(a("paid_search", "google"));
    expect(sort("?utm_source=microsoft&utm_medium=cpc")).toEqual(a("paid_search", "bing"));
    expect(sort("?utm_source=commission_junction&utm_medium=affiliate")).toEqual(
      a("affiliate", "cj"),
    );
    expect(sort("?utm_source=reddit&utm_medium=paid_social")).toEqual(a("paid_social", "other"));
    // A platform from another paid channel isn't this channel's
    expect(sort("?utm_source=google&utm_medium=paid_social")).toEqual(a("paid_social", "other"));
    expect(sort("?utm_source=mailchimp&utm_medium=email&utm_campaign=cross-sell-home")).toEqual(
      a("email", null, "cross-sell-home"),
    );
  });

  it("trims and lowercases, and drops a campaign with a space", () => {
    expect(sort("?utm_source=Google%20&utm_medium=CPC&utm_campaign=Summer%20Sale")).toEqual(
      a("paid_search", "google"),
    );
    expect(sort("?utm_source=GOOGLE&utm_medium=cpc&utm_campaign=Car-Brand-Search")).toEqual(
      a("paid_search", "google", "car-brand-search"),
    );
  });

  it("a comparison site's campaign is always its key", () => {
    expect(sort("?utm_source=gocompare&utm_campaign=spring")).toEqual(
      a("comparison_site", null, "gocompare"),
    );
  });

  it("a key an object inherits is no alias, medium or platform (checkpoint review)", () => {
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      for (const result of [
        sort(`?utm_source=${key}`),
        sort(`?utm_medium=${key}`),
        sort(`?utm_source=${key}&utm_medium=cpc`),
      ]) {
        expect(acquisitionInput.safeParse(result).success, `${key} ${JSON.stringify(result)}`).toBe(
          true,
        );
      }
      expect(sort(`?utm_source=${key}`)).toEqual(DIRECT);
      expect(sort(`?utm_source=${key}&utm_medium=cpc`)).toEqual(a("paid_search", "other"));
    }
  });

  it("organic and direct never keep a campaign", () => {
    expect(sort("?utm_campaign=spring", "https://www.google.com/")).toEqual(a("organic"));
    expect(sort("?utm_campaign=spring")).toEqual(DIRECT);
  });
});

describe("acquisitionInput", () => {
  const ok = (v: unknown) => acquisitionInput.safeParse(v).success;

  it("accepts what sortVisit makes", () => {
    expect(ok(DIRECT)).toBe(true);
    expect(ok(a("paid_social", "meta", "car-young-drivers"))).toBe(true);
    expect(ok(a("affiliate", "other"))).toBe(true);
    expect(ok(a("comparison_site", null, "confused"))).toBe(true);
    expect(ok(a("email", null, "monthly-newsletter"))).toBe(true);
  });

  it("refuses what the database would", () => {
    expect(ok({ channel: "tv", platform: null, campaign: null })).toBe(false);
    expect(ok(a("organic", "google"))).toBe(false);
    expect(ok(a("paid_search", "meta"))).toBe(false);
    expect(ok(a("paid_search", null))).toBe(false);
    expect(ok(a("paid_search", "google", "Summer Sale"))).toBe(false);
    expect(ok(a("direct", null, "spring"))).toBe(false);
    expect(ok(a("comparison_site", null, "acme"))).toBe(false);
    expect(ok(a("comparison_site", null, null))).toBe(false);
    expect(ok({ ...DIRECT, url: "https://x" })).toBe(false);
  });
});

describe("attributionParams", () => {
  it("keeps only the UTM tags and click ids a redirect must carry (final review)", () => {
    expect(
      attributionParams(
        "?postcode=E8&utm_source=google&utm_medium=cpc&utm_campaign=x&gclid=1&foo=2",
      ),
    ).toEqual({ utm_source: "google", utm_medium: "cpc", utm_campaign: "x", gclid: "1" });
    expect(attributionParams("")).toEqual({});
    expect(
      attributionParams("?utm_content=a&utm_term=b&msclkid=c&ttclid=d&gbraid=e&wbraid=f"),
    ).toEqual({
      utm_content: "a",
      utm_term: "b",
      msclkid: "c",
      ttclid: "d",
      gbraid: "e",
      wbraid: "f",
    });
  });

  it("sorts the same after the redirect as before", () => {
    const before = "?utm_source=google&utm_medium=cpc&utm_campaign=car-generic-search";
    const after = `?type=car&${new URLSearchParams(attributionParams(before)).toString()}`;
    expect(sortVisit({ search: after, referrer: "", ownHost: "k" })).toEqual(
      sortVisit({ search: before, referrer: "", ownHost: "k" }),
    );
  });
});
