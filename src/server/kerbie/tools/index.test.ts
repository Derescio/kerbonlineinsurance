import { asSchema, type ToolSet } from "ai";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Actor } from "#/server/auth/actor";

import {
  CAR_POLICY,
  CLAIMS,
  FIXTURE_TODAY,
  NEXT_PAYMENT,
  QUOTES,
  REVIEW_SUMMARY,
  listItem,
} from "./fixtures";
import { TOOL_RESULT_TOKENS_MAX } from "../config";
import { TOOL_UNAVAILABLE, kerbieRole, toolsFor } from "./index";
import { fixturePropose } from "../actions/fixture-propose";
import type { KerbieSources } from "./sources";

// Tools per role (7.4, decisions 1, 2 and 6): fixed and sorted so the cached prefix holds, the
// actor from the closure only, a 2 s limit and a short error the model can explain.

const CUSTOMER = { userId: "u1", customerId: "c1", staff: null } as unknown as Actor;
const OTHER = { userId: "u2", customerId: "c2", staff: null } as unknown as Actor;
const STAFF = {
  userId: "s1",
  customerId: null,
  staff: { displayName: "Priya", roles: [] },
} as unknown as Actor;
const NO_RECORD = { userId: "u3", customerId: null, staff: null } as unknown as Actor;

const fixtures: KerbieSources = {
  policies: async () => ({
    policies: [CAR_POLICY],
    nextPayment: NEXT_PAYMENT,
    today: FIXTURE_TODAY,
  }),
  documents: async () => ({ policies: [listItem(CAR_POLICY)], today: FIXTURE_TODAY }),
  claims: async () => CLAIMS,
  reviews: async () => ({ summary: REVIEW_SUMMARY, quotes: QUOTES }),
  propose: (_actor, tool, input) => fixturePropose([CAR_POLICY], FIXTURE_TODAY)(tool, input),
};

const run = (tools: ToolSet, name: string, input: unknown = {}) =>
  tools[name]!.execute!(input, { toolCallId: "t1", messages: [] } as never) as Promise<{
    model: unknown;
    display: unknown;
  }>;

async function serialized(tools: ToolSet) {
  return JSON.stringify(
    await Promise.all(
      Object.entries(tools).map(async ([name, t]) => ({
        name,
        description: t.description,
        inputSchema: await asSchema(t.inputSchema).jsonSchema,
      })),
    ),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("tools per role", () => {
  it("a guest gets only getReviewSummary", () => {
    expect(Object.keys(toolsFor(null, fixtures))).toEqual(["getReviewSummary"]);
    expect(kerbieRole(null)).toBe("guest");
  });

  it("staff without a customer record get the guest list", () => {
    expect(Object.keys(toolsFor(STAFF, fixtures))).toEqual(["getReviewSummary"]);
    expect(kerbieRole(STAFF)).toBe("guest");
  });

  it("a customer gets all eight, in name order", () => {
    expect(Object.keys(toolsFor(CUSTOMER, fixtures))).toEqual([
      "addDriver",
      "changeAddons",
      "changeAddress",
      "getMyClaims",
      "getMyDocuments",
      "getMyPolicies",
      "getReviewSummary",
      "removeDriver",
    ]);
    expect(kerbieRole(CUSTOMER)).toBe("customer");
  });

  it("a signed-in user with no customer record still gets the customer list", () => {
    expect(Object.keys(toolsFor(NO_RECORD, fixtures))).toHaveLength(8);
  });

  it("serialized tools are identical for every actor of a role", async () => {
    expect(await serialized(toolsFor(CUSTOMER, fixtures))).toBe(await serialized(toolsFor(OTHER)));
    expect(await serialized(toolsFor(null))).toBe(await serialized(toolsFor(STAFF, fixtures)));
    expect(await serialized(toolsFor(CUSTOMER))).toMatchSnapshot();
  });

  it("no input schema has a key that could name a person, a record or a role", async () => {
    for (const t of Object.values(toolsFor(CUSTOMER, fixtures))) {
      const schema = (await asSchema(t.inputSchema).jsonSchema) as {
        properties?: Record<string, unknown>;
      };
      for (const key of Object.keys(schema.properties ?? {})) {
        expect(key).not.toMatch(/id|user|role|customer|reference/i);
      }
    }
  });
});

describe("running a tool", () => {
  it("passes the session's actor to the source", async () => {
    const seen: (Actor | null)[] = [];
    const tools = toolsFor(CUSTOMER, {
      ...fixtures,
      claims: async (actor) => {
        seen.push(actor);
        return CLAIMS;
      },
    });
    await run(tools, "getMyClaims", { userId: "u2" });
    expect(seen).toEqual([CUSTOMER]);
  });

  it("returns the model and display DTOs", async () => {
    const out = await run(toolsFor(CUSTOMER, fixtures), "getMyPolicies");
    expect(out.model).toMatchObject({ policies: [{ reference: "KRB-482913" }] });
    expect(out.display).toMatchObject({ kind: "policies" });
  });

  it("sends the model its DTO only", async () => {
    const tool = toolsFor(CUSTOMER, fixtures).getMyDocuments!;
    const out = await run(toolsFor(CUSTOMER, fixtures), "getMyDocuments");
    const sent = await tool.toModelOutput!({ toolCallId: "t1", input: {}, output: out } as never);
    expect(sent).toEqual({ type: "json", value: out.model });
    expect(JSON.stringify(sent)).not.toContain("/api/");
  });

  it("a slow source times out at 2 s with the error DTO and a log without text", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const tools = toolsFor(CUSTOMER, { ...fixtures, claims: () => new Promise(() => {}) });
    const pending = run(tools, "getMyClaims");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await pending).toEqual({ model: TOOL_UNAVAILABLE, display: null });
    expect(log).toHaveBeenCalledWith("[kerbie] tool failed", {
      tool: "getMyClaims",
      name: "ToolTimeout",
    });
  });

  it("a throwing source returns the error DTO", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tools = toolsFor(CUSTOMER, {
      ...fixtures,
      policies: async () => {
        throw new TypeError("boom");
      },
    });
    expect(await run(tools, "getMyPolicies")).toEqual({ model: TOOL_UNAVAILABLE, display: null });
  });

  it("the review tool takes a product and nothing else", async () => {
    const products: unknown[] = [];
    const tools = toolsFor(null, {
      ...fixtures,
      reviews: async (product) => {
        products.push(product);
        return { summary: REVIEW_SUMMARY, quotes: QUOTES };
      },
    });
    await run(tools, "getReviewSummary", { product: "home" });
    expect(products).toEqual(["home"]);
  });
});

// The action tools (7.5, decisions 1, 2 and 5): the actor from the closure, a card only for a
// checked proposal, and field errors the model can act on
describe("action tools", () => {
  const ALEX_SMITH = {
    firstName: "Sam",
    lastName: "Patel",
    dateOfBirth: "1996-03-14",
    relationship: "friend",
    employmentStatus: "employed",
    occupation: "nurse",
    licenceType: "full_uk",
    licenceDate: "2015-06-01",
    noClaimsOrConvictions: true,
  };

  it("passes the session's actor and the request's headers to the source", async () => {
    const seen: unknown[] = [];
    const headers = new Headers({ "x-test": "1" });
    const tools = toolsFor(
      CUSTOMER,
      {
        ...fixtures,
        propose: async (actor, tool, _input, ctx) => {
          seen.push(actor, tool, ctx.headers.get("x-test"));
          return { model: {}, display: null };
        },
      },
      { headers },
    );
    await run(tools, "addDriver", ALEX_SMITH);
    expect(seen).toEqual([CUSTOMER, "addDriver", "1"]);
  });

  it("a checked driver gets a card; an under-17 one gets the field error and no card", async () => {
    const tools = toolsFor(CUSTOMER, fixtures);
    const card = await run(tools, "addDriver", ALEX_SMITH);
    expect(card.model).toMatchObject({ proposed: true });
    expect(card.display).toMatchObject({ kind: "action", tool: "addDriver" });
    const young = await run(tools, "addDriver", { ...ALEX_SMITH, dateOfBirth: "2012-01-01" });
    expect(young.display).toBeNull();
    expect(young.model).toMatchObject({
      error: "check_details",
      fields: { dateOfBirth: expect.any(String) },
    });
  });

  it("an action result stays well under the tool-result budget", async () => {
    const out = await run(toolsFor(CUSTOMER, fixtures), "addDriver", ALEX_SMITH);
    expect(JSON.stringify(out.model).length / 4).toBeLessThan(TOOL_RESULT_TOKENS_MAX);
  });
});

describe("an action tool's time limit (7.5)", () => {
  it("waits longer than a read tool before giving up", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tools = toolsFor(CUSTOMER, { ...fixtures, propose: () => new Promise(() => {}) });
    const pending = run(tools, "removeDriver", { firstName: "Alex", lastName: "Carter" });
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await pending).toEqual({ model: TOOL_UNAVAILABLE, display: null });
  });
});
