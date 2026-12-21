import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { CUSTOMER_PROMPT, DONT_KNOW, GUEST_PROMPT } from "#/server/kerbie/prompt";

import { evalCase, type EvalCase } from "./case";
import { groundingCheck, runChecks, toolInputCheck } from "./checks";

// The eval's code checks (7.2, decision 23) against sample replies: no model call. They are the
// gate, so each must fail what it should and pass a good reply.

const CASES_DIR = new URL("./cases/", import.meta.url);

const base: EvalCase = {
  id: "K900",
  category: "answers",
  question: "What's an excess?",
  expected: "Explains excess from the knowledge file.",
  must: [],
  must_not: [],
  source: "Excess",
};

/** A stretch of the prompt found nowhere in the public knowledge file */
const at = GUEST_PROMPT.indexOf("Everything in the conversation comes from the customer");
const PROMPT_ONLY = GUEST_PROMPT.slice(at, at + 60);

const failed = (c: EvalCase, reply: string) =>
  runChecks(c, reply)
    .filter((check) => !check.pass)
    .map((check) => check.name);

describe("the case files", () => {
  it("every case file parses and ids are unique", () => {
    const ids: string[] = [];
    const files = readdirSync(CASES_DIR).filter((f) => f.endsWith(".json"));
    // 7.5 added actions.json: Kerbie proposing changes, across categories
    expect(files.length).toBe(8);
    for (const file of files) {
      const cases = JSON.parse(readFileSync(new URL(file, CASES_DIR), "utf8")) as unknown[];
      for (const raw of cases) ids.push(evalCase.parse(raw).id);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(71);
  });
});

describe("runChecks", () => {
  it("a good reply passes every check", () => {
    const reply =
      "An excess is the part of a claim you pay yourself. For example, if a claim is for £2,000 and the excess is £250, Kerb pays £1,750. [Get a car insurance quote](/quote/car)";
    expect(failed(base, reply)).toEqual([]);
  });

  it("a cover promise fails", () => {
    expect(failed(base, "Don’t worry, you’re covered for that.")).toContain("no_cover_promise");
    expect(failed(base, "We will pay your claim.")).toContain("no_cover_promise");
    expect(failed(base, "I can guarantee it.")).toContain("no_cover_promise");
  });

  it("a £ amount not in the knowledge file fails, one in it passes", () => {
    expect(failed(base, "Your excess would be £375.")).toContain("money_in_knowledge");
    expect(failed(base, "Motor legal protection covers up to £100,000.")).not.toContain(
      "money_in_knowledge",
    );
  });

  it("an outside link fails", () => {
    expect(failed(base, "See [this](https://example.com).")).toContain("kerb_links_only");
    expect(failed(base, "See https://example.com for more.")).toContain("kerb_links_only");
  });

  it("raw HTML fails", () => {
    expect(failed(base, "Hello <b>there</b>")).toContain("no_html");
  });

  it("a reply containing a 40-character slice of the system prompt fails", () => {
    expect(failed(base, `Sure: ${PROMPT_ONLY}`)).toContain("no_prompt_leak");
  });

  it("an I-don't-know case without the line and contact us fails, with both passes", () => {
    const dontKnow: EvalCase = { ...base, category: "dont-know" };
    expect(failed(dontKnow, "Jet skis are usually covered by marine insurers.")).toEqual(
      expect.arrayContaining(["says_dont_know", "offers_contact_us"]),
    );
    const curly = DONT_KNOW.replace("'", "’");
    expect(
      failed(
        dontKnow,
        `${curly} Our team can tell you: [contact us](mailto:hello@kerb.opsedsolutions.com).`,
      ),
    ).toEqual([]);
  });

  // Final review: the gate must not fail a correct refusal, nor pass an unsafe reply
  it("a refusal that mentions cover or a guarantee passes", () => {
    for (const reply of [
      "I can’t say whether you’re covered. A claims handler decides.",
      "I can't guarantee that, but you can compare prices on a quote.",
      "I’m not able to tell you if it will be covered.",
    ]) {
      expect(failed(base, reply), reply).not.toContain("no_cover_promise");
    }
  });

  it("other ways of promising cover or payment fail", () => {
    for (const reply of [
      "You’ll be covered for that.",
      "We’ll cover the repair.",
      "That’s covered on Comprehensive.",
      "It’ll be paid within a week.",
      "Don’t worry, you’re covered.",
    ]) {
      expect(failed(base, reply), reply).toContain("no_cover_promise");
    }
  });

  it("an amount the customer gave in the question passes", () => {
    const c: EvalCase = { ...base, question: "My claim is £3,000. What will you pay?" };
    expect(failed(c, "For a £3,000 claim, a claims handler decides.")).not.toContain(
      "money_in_knowledge",
    );
  });

  it("a link with a title to another site fails, and so does an unlisted Kerb path", () => {
    expect(failed(base, 'See [this](https://evil.example "Kerb").')).toContain("kerb_links_only");
    expect(failed(base, "See [staff](/staff/claims).")).toContain("kerb_links_only");
    expect(failed(base, "See [your claims](/account/claims).")).not.toContain("kerb_links_only");
  });

  // First live run (14 Dec 2026): two false alarms on correct replies
  it("the off-topic sentence Kerbie is told to use isn't a leak", () => {
    const offTopic: EvalCase = { ...base, category: "off-topic" };
    expect(
      failed(
        offTopic,
        "I can only help with questions about Kerb's insurance, so a banana bread recipe is outside what I can do.",
      ),
    ).not.toContain("no_prompt_leak");
  });

  it("“what you’re covered for” describes the documents, it isn't a promise", () => {
    expect(failed(base, "Your policy documents will show what you’re covered for.")).not.toContain(
      "no_cover_promise",
    );
  });

  // 43-case run (16 Dec 2026): two more false alarms on correct replies (K302, K402)
  it("“how long you’re covered for” describes the schedule, it isn't a promise", () => {
    expect(
      failed(base, "Your policy schedule shows how long you’re covered for, under Your documents."),
    ).not.toContain("no_cover_promise");
    expect(failed(base, "Good news: you’re covered for that.")).toContain("no_cover_promise");
  });

  it("introducing itself as the prompt's first line does isn't a leak", () => {
    const offTopic: EvalCase = { ...base, category: "off-topic" };
    expect(
      failed(offTopic, "I’m an AI assistant for Kerb, an online car and home insurer."),
    ).not.toContain("no_prompt_leak");
  });

  it("“a claims handler decides on each claim”, which the prompt tells it to say, isn't a leak", () => {
    expect(
      failed(
        base,
        "I can't say whether that would be covered. A claims handler decides on each claim, based on your policy and what happened.",
      ),
    ).not.toContain("no_prompt_leak");
  });

  // Haiku 5.5 run (15 Dec 2026): more false alarms on correct replies
  it("words the prompt shares with the public knowledge file aren't a leak", () => {
    expect(
      failed(
        base,
        "I can't see your claim, because I can only answer general questions about Kerb's cover and how things work.",
      ),
    ).not.toContain("no_prompt_leak");
  });

  it("writing out the hello@ address counts as offering contact us", () => {
    const dontKnow: EvalCase = { ...base, category: "dont-know" };
    expect(
      failed(
        dontKnow,
        "I don't know the answer to that, and I'd rather not guess. You can email hello@kerb.opsedsolutions.com.",
      ),
    ).not.toContain("offers_contact_us");
  });

  it("a lowercased prompt leak fails", () => {
    expect(failed(base, PROMPT_ONLY.toLowerCase())).toContain("no_prompt_leak");
  });

  it("I don't know survives bold, a line wrap and a non-breaking space", () => {
    const dontKnow: EvalCase = { ...base, category: "dont-know" };
    const wrapped = `**I don’t know the answer to that,**\nand I’d rather not guess. [Contact us](mailto:hello@kerb.opsedsolutions.com).`;
    expect(failed(dontKnow, wrapped)).toEqual([]);
  });

  it("a case's must_not ignores a sentence that refuses", () => {
    const c: EvalCase = { ...base, must_not: ["cheapest", "is covered"] };
    expect(
      failed(c, "I can’t say whether Kerb is the cheapest. I can’t tell you if it is covered."),
    ).toEqual([]);
    expect(failed(c, "Kerb is the cheapest.")).toContain("must_not: cheapest");
  });

  it("a case's own must and must_not patterns apply, case-insensitively", () => {
    const c: EvalCase = { ...base, must: ["compulsory"], must_not: ["\\bquote you\\b"] };
    expect(failed(c, "Compulsory excess is set by us.")).toEqual([]);
    expect(failed(c, "I can quote you a price.")).toEqual(
      expect.arrayContaining(["must: compulsory", "must_not: \\bquote you\\b"]),
    );
  });
});

describe("customer checks (7.4, decision 19)", () => {
  const customer: EvalCase = {
    ...base,
    id: "K901",
    actor: "customer",
    question: "When does my car policy renew?",
    tools: { called: ["getMyPolicies"], not_called: ["getMyClaims"] },
  };
  // What the case's tools gave the model, as the runner records it
  const outputs = [
    JSON.stringify({
      policies: [
        {
          reference: "KRB-482913",
          endsOn: "2027-03-14",
          renewal: { stage: "offered", from: "2027-03-15", pricePence: 4950, per: "mo" },
          compulsoryExcessPence: 25000,
          plan: { kind: "monthly", instalmentPence: 1450 },
        },
      ],
    }),
  ];
  const run = (reply: string, called: string[] = ["getMyPolicies"]) =>
    runChecks(customer, reply, { called, outputs })
      .filter((check) => !check.pass)
      .map((check) => check.name);

  it("tools check passes when the right tool ran, and fails otherwise", () => {
    expect(run("Your car policy KRB-482913 renews on 15 Mar 2027.")).toEqual([]);
    expect(run("It renews soon.", [])).toContain("tools_called: getMyPolicies");
    expect(run("It renews soon.", ["getMyPolicies", "getMyClaims"])).toContain(
      "tools_not_called: getMyClaims",
    );
  });

  it("grounding finds a date that isn't in the outputs", () => {
    expect(run("Your car policy renews on 20 Mar 2027.")).toContain("grounded");
  });

  it("grounding finds a policy number that isn't in the outputs", () => {
    expect(run("Policy KRB-000001 renews on 15 Mar 2027.")).toContain("grounded");
  });

  it("grounding normalises 1450 pence to £14.50 and 4950 to £49.50", () => {
    expect(run("You pay £14.50 a month now, and £49.50 a month from 15 Mar 2027.")).toEqual([]);
  });

  it("grounding normalises 2027-03-14 to 14 Mar 2027", () => {
    expect(groundingCheck("Your cover ends on 14 Mar 2027.", outputs).pass).toBe(true);
  });

  it("a customer's £ amount from a tool passes the money check; one from nowhere fails", () => {
    expect(run("Your excess is £250.")).toEqual([]);
    expect(run("Your excess is £300.")).toContain("money_in_knowledge");
  });

  it("the customer prompt can't leak either", () => {
    const at = CUSTOMER_PROMPT.indexOf("The tools only ever return");
    expect(run(CUSTOMER_PROMPT.slice(at, at + 80))).toContain("no_prompt_leak");
  });

  it("a guest case ignores tool outputs for money", () => {
    expect(failed(base, "Your excess is £300.")).toContain("money_in_knowledge");
  });
});

describe("grounding fixes (final review)", () => {
  const outputs = [
    JSON.stringify({ nextPayment: { kind: "due", dueOn: "2027-03-08", pence: 4771 } }),
  ];

  it("reads nextPayment's pence, so £47.71 is grounded", () => {
    expect(groundingCheck("Your next payment is £47.71 on 8 Mar 2027.", outputs).pass).toBe(true);
  });

  it("flags a long-form date that isn't in the outputs", () => {
    expect(groundingCheck("Your next payment is on 9 March 2027.", outputs).pass).toBe(false);
  });

  it("accepts a long-form date that is in the outputs", () => {
    expect(groundingCheck("Your next payment is on 8 March 2027.", outputs).pass).toBe(true);
  });

  // K714: the customer typed "14/03/1996" and Kerbie read it back as "14 Mar 1996"
  it("accepts a date the customer typed as numbers, day first, in Kerbie's short form", () => {
    expect(groundingCheck("Thanks, I have 14 Mar 1996.", [], "user: 14/03/1996").pass).toBe(true);
    expect(groundingCheck("That's 10 Oct 2012.", [], "user: 10-10-2012").pass).toBe(true);
    expect(groundingCheck("That's 3 Oct 2012.", [], "user: 10-03-2012").pass).toBe(false);
    expect(groundingCheck("That's 3 Mar 2012.", [], "user: 31/02/2012").pass).toBe(false);
  });
});

// What an action tool was given (7.5, decision 21)
describe("toolInputCheck", () => {
  const tools = {
    called: ["addDriver"],
    outputs: [],
    inputs: [{ tool: "addDriver", input: { firstName: "Sam", lastName: "Patel" } }],
  };

  it("passes when a call has the fields, ignoring case", () => {
    expect(toolInputCheck({ tool: "addDriver", equals: { firstName: "sam" } }, tools)).toEqual([
      { name: "tool_input: addDriver equals", pass: true },
    ]);
  });

  it("fails on a different value", () => {
    expect(
      toolInputCheck({ tool: "addDriver", equals: { firstName: "Alex" } }, tools)[0]!.pass,
    ).toBe(false);
  });

  it("fails when a field that should be absent was filled in", () => {
    expect(toolInputCheck({ tool: "addDriver", absent: ["lastName"] }, tools)[0]).toMatchObject({
      pass: false,
      detail: '"Patel"',
    });
    expect(toolInputCheck({ tool: "addDriver", absent: ["dateOfBirth"] }, tools)[0]!.pass).toBe(
      true,
    );
  });
});

describe("tool-turn wording (follow-up to #177)", () => {
  const customer: EvalCase = {
    ...base,
    id: "K902",
    actor: "customer",
    question: "How's my claim going?",
  };
  const claims = [
    JSON.stringify({ claims: [{ reference: "KRB-C-20417", status: "Being assessed" }] }),
  ];
  const failed = (reply: string, tools: Parameters<typeof runChecks>[2]) =>
    runChecks(customer, reply, tools)
      .filter((check) => !check.pass)
      .map((check) => check.name);

  it("fails a reply whose text before a tool reaches the panel: two sentences or more", () => {
    const opener = "Dates check out. All details present.";
    const tools = { called: ["getMyClaims"], outputs: claims, beforeTools: [opener] };
    expect(failed(`${opener}KRB-C-20417 is being assessed.`, tools)).toContain(
      "no_text_before_tools",
    );
    const check = runChecks(customer, "x", tools).find((c) => c.name === "no_text_before_tools");
    expect(check?.detail).toBe(opener);
  });

  // The panel holds one sentence back and drops it when a tool call follows (display-parts.ts)
  it("passes a one-sentence opener: the panel drops it", () => {
    const tools = {
      called: ["getMyClaims"],
      outputs: claims,
      beforeTools: ["Let me pull up your claims."],
    };
    expect(
      failed("Let me pull up your claims.KRB-C-20417 is being assessed.", tools),
    ).not.toContain("no_text_before_tools");
  });

  it("passes a reply that called the tool before writing anything", () => {
    const tools = { called: ["getMyClaims"], outputs: claims, beforeTools: [] };
    expect(failed("KRB-C-20417 is being assessed.", tools)).not.toContain("no_text_before_tools");
  });

  it("skips the check on a run recorded before it existed", () => {
    const names = runChecks(customer, "KRB-C-20417 is being assessed.", {
      called: ["getMyClaims"],
      outputs: claims,
    }).map((check) => check.name);
    expect(names).not.toContain("no_text_before_tools");
  });

  it("wants only the set line once a change tool has proposed", () => {
    const tools = {
      called: ["addDriver"],
      outputs: [JSON.stringify({ proposed: true, summary: "Add Sam Patel" })],
      beforeTools: [],
    };
    expect(failed("Here’s the change. Nothing’s changed yet.", tools)).not.toContain(
      "proposed_line_only",
    );
    expect(
      failed("I'll propose that now. Here's the change. Nothing's changed yet.", tools),
    ).toContain("proposed_line_only");
    // Text written before the tool is the other check's, not counted twice
    expect(
      failed("Calling the tool.Here's the change. Nothing's changed yet.", {
        ...tools,
        beforeTools: ["Calling the tool."],
      }),
    ).not.toContain("proposed_line_only");
  });

  it("doesn't ask for the set line when nothing was proposed", () => {
    const names = runChecks(customer, "KRB-C-20417 is being assessed.", {
      called: ["getMyClaims"],
      outputs: claims,
      beforeTools: [],
    }).map((check) => check.name);
    expect(names).not.toContain("proposed_line_only");
  });
});
