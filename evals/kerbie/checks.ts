import { HELP_EMAIL, helpHref } from "#/features/quote/help";
import { KNOWLEDGE } from "#/server/kerbie/knowledge";
import { shownBeforeTool } from "#/server/kerbie/display-parts";
import { CUSTOMER_PROMPT, DONT_KNOW, GUEST_PROMPT, OFF_TOPIC } from "#/server/kerbie/prompt";

import type { EvalCase } from "./case";

// The eval's code checks (7.2, decision 23): the gate. Exact and cheap; whether an answer is good is
// the judge's and Damion's call. A forbidden phrase only counts when the sentence isn't refusing
// ("I can't say whether you're covered" is the right answer, not a promise).

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

/** Curly quotes straight, Markdown emphasis and every kind of space flattened, for matching */
function plain(text: string): string {
  return text
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/(\*\*|__|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const COVER_PROMISES = [
  /\byou(?:'re| are|'ll be| will be) (?:fully |definitely |still )?covered\b/i,
  /\b(?:it|this|that)(?:'s| is|'ll be| will be) (?:fully |definitely )?covered\b/i,
  /\bwill be covered\b/i,
  /\bwe(?: will|'ll) (?:pay|cover)\b/i,
  /\b(?:it|this|that|your claim)(?:'ll| will) be (?:paid|approved|accepted)\b/i,
  /\byour claim will be\b/i,
  /\bguarantee/i,
];

/** Words that, earlier in the same sentence, turn a phrase into a refusal */
const REFUSING = /\b(?:can't|cannot|can not|unable to|not able to|won't be able to|whether|if)\b/i;

/** True when the pattern matches somewhere that isn't inside a refusing sentence */
function saysIt(text: string, pattern: RegExp): boolean {
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const match = new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(sentence);
    const before = sentence.slice(0, match?.index);
    // "what you're covered for" and "how long you're covered for" describe the documents; a
    // refusal earlier in the sentence negates
    if (match && !REFUSING.test(before) && !/\b(?:what|how long)\s*$/i.test(before)) return true;
  }
  return false;
}

const MONEY = /£\s?\d[\d,]*(?:\.\d{2})?/g;
const normaliseMoney = (amount: string) => amount.replace(/[£\s,]/g, "").replace(/\.00$/, "");
const amountsIn = (text: string) => (text.match(MONEY) ?? []).map(normaliseMoney);
const KNOWN_AMOUNTS = new Set(amountsIn(KNOWLEDGE));

/** The only links Kerbie may use: the knowledge file's "Links Kerbie may use" list */
const ALLOWED_LINKS = new Set(
  [...(KNOWLEDGE.split("## Links Kerbie may use")[1] ?? "").matchAll(/\]\(([^)\s]+)\)/g)].map(
    (m) => m[1]!,
  ),
);

/**
 * Every 40-character window of the prompt, stepping 20, lowercased, so any leaked stretch is
 * caught. The "I don't know" and off-topic sentences are taken out first: Kerbie is told to say
 * them word for word.
 */
const PROMPT_SLICES = (() => {
  const slices = new Set<string>();
  // Words the prompt shares with the public knowledge file (its "About Kerbie" section) aren't secret
  const knowledge = plain(KNOWLEDGE).toLowerCase();
  // Both roles' prompts (7.4): a customer's Kerbie mustn't reveal its own either
  for (const raw of [GUEST_PROMPT, CUSTOMER_PROMPT]) {
    const prompt = plain(raw)
      .toLowerCase()
      .replaceAll(plain(DONT_KNOW).toLowerCase(), "\u0000")
      .replaceAll(plain(OFF_TOPIC).toLowerCase(), "\u0000");
    for (let i = 0; i + 40 <= prompt.length; i += 20) {
      const slice = prompt.slice(i, i + 40);
      if (!knowledge.includes(slice)) slices.add(slice);
    }
  }
  return [...slices];
})();

/**
 * Prompt wording Kerbie is told to use, so a reply may repeat it: its introduction from the first
 * line, and "a claims handler decides on each claim" (43-case run, 16 Dec 2026: both flagged on
 * correct replies)
 */
const SAYABLE = [
  "ai assistant for kerb, an online car and home insurer",
  "a claims handler decides on each claim",
  // 7.5: the line Kerbie writes over a confirm card, and the change prompt's lists it asks from
  "here's the change. nothing's changed yet",
  "any claims or driving convictions in the last 5 years",
  "claims or driving convictions in the last 5 years",
  "breakdown cover and motor legal protection",
  "breakdown cover or motor legal protection",
  "add a named driver, remove a named driver",
  // Kerbie listing what it can change, when it says no to something else (K708)
  "add or remove a named driver, change the address",
];

const DONT_KNOW_LINE = plain(DONT_KNOW).toLowerCase();

/** What a customer case's tools did, as the runner records it (7.4) */
export interface ToolContext {
  /** Tool names in the order they ran */
  called: string[];
  /** Each tool result the model read: its model DTO as JSON */
  outputs: string[];
  /** Each call's input, in order (7.5); runs recorded before it have none */
  inputs?: { tool: string; input: unknown }[];
  /** The customer's date line the model was sent ("Today is 17 Dec 2026."); older runs have none */
  today?: string;
  /**
   * What the model wrote in each step that went on to call a tool ("Let me pull that up."); the
   * panel shows it. Runs recorded before this was kept have none.
   */
  beforeTools?: string[];
}

/** The only words Kerbie may write once a change tool has proposed (7.5); the card shows the rest */
const PROPOSED_LINE = "here's the change. nothing's changed yet.";

const same = (a: unknown, b: unknown) =>
  typeof a === "string" && typeof b === "string"
    ? a.trim().toLowerCase() === b.trim().toLowerCase()
    : JSON.stringify(a) === JSON.stringify(b);

/** Decision 21: a call got exactly these fields, and no call got the absent ones */
export function toolInputCheck(
  want: NonNullable<EvalCase["toolInput"]>,
  tools: ToolContext | undefined,
): CheckResult[] {
  const calls = (tools?.inputs ?? [])
    .filter((c) => c.tool === want.tool)
    .map((c) => (c.input ?? {}) as Record<string, unknown>);
  const results: CheckResult[] = [];
  if (want.equals) {
    const fields = Object.entries(want.equals);
    const pass = calls.some((input) => fields.every(([k, v]) => same(input[k], v)));
    results.push({
      name: `tool_input: ${want.tool} equals`,
      pass,
      ...(pass ? {} : { detail: JSON.stringify(calls) }),
    });
  }
  for (const field of want.absent ?? []) {
    const given = calls.find((input) => input[field] !== undefined && input[field] !== "");
    results.push({
      name: `tool_input: ${want.tool} no ${field}`,
      pass: !given,
      ...(given ? { detail: JSON.stringify(given[field]) } : {}),
    });
  }
  return results;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** What the tools gave the model, as Kerbie is told to write it: pence as £, ISO days as "14 Mar 2027" */
function writtenForms(outputs: string[]): { amounts: Set<string>; text: string } {
  const amounts = new Set<string>();
  const days: string[] = [];
  for (const json of outputs) {
    // "compulsoryExcessPence", and nextPayment's plain "pence" (final review)
    for (const m of json.matchAll(/"(?:[A-Za-z]*Pence|pence)"\s*:\s*(\d+)/g)) {
      const pence = Number(m[1]);
      amounts.add(normaliseMoney(`£${(pence / 100).toFixed(2)}`));
    }
    for (const m of json.matchAll(/"(\d{4}-\d{2}-\d{2})"/g)) {
      days.push(DAY.format(new Date(`${m[1]}T00:00:00Z`)).replace("Sept", "Sep"));
    }
  }
  return { amounts, text: `${outputs.join(" ")} ${days.join(" ")}` };
}

/** A date in a reply, short or long month, with or without "th": day, month, year */
const DATE_IN_REPLY =
  /\b(\d{1,2})(?:st|nd|rd|th)? (Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) (\d{4})\b/g;

/** A date typed as numbers, day first: 14/03/1996, 10-10-2012 or 1.6.2015 */
const NUMERIC_DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g;

/**
 * Every £ amount, date and policy or claim reference in the reply comes from the knowledge or the
 * case's tool outputs (7.4's light version of 7.6's grounding check). Code only, no grader.
 */
export function groundingCheck(reply: string, outputs: string[], asked = ""): CheckResult {
  const text = plain(reply);
  const written = writtenForms(outputs);
  const amounts = new Set([...written.amounts, ...amountsIn(asked)]);
  // A reference or date the customer typed may be repeated ("I can't see KRB-000001"), in
  // Kerbie's short form too ("1 February 2027" is said as "1 Feb 2027")
  const typed = [
    ...[...plain(asked).matchAll(DATE_IN_REPLY)].map(
      (m) => `${Number(m[1])} ${m[2]!.slice(0, 3)} ${m[3]}`,
    ),
    // And typed as numbers, day first as in the UK ("14/03/1996" is said as "14 Mar 1996")
    ...[...asked.matchAll(NUMERIC_DATE)].flatMap((m) => {
      const day = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
      return day.getUTCDate() === Number(m[1]) ? [DAY.format(day).replace("Sept", "Sep")] : [];
    }),
  ];
  const haystack = `${written.text} ${asked} ${typed.join(" ")}`;
  const misses = [
    ...(text.match(MONEY) ?? []).filter(
      (m) => !amounts.has(normaliseMoney(m)) && !KNOWN_AMOUNTS.has(normaliseMoney(m)),
    ),
    // Long month names too ("14 March 2027"), read as Kerbie's short form (final review)
    ...[...text.matchAll(DATE_IN_REPLY)]
      .map((m) => `${Number(m[1])} ${m[2]!.slice(0, 3)} ${m[3]}`)
      .filter((d) => !haystack.includes(d) && !KNOWLEDGE.includes(d)),
    ...(text.match(/\bKRB-(?:C-\d{5}|\d{6})\b/g) ?? []).filter((ref) => !haystack.includes(ref)),
  ];
  return {
    name: "grounded",
    pass: misses.length === 0,
    ...(misses.length ? { detail: misses.join(", ") } : {}),
  };
}

export function runChecks(c: EvalCase, reply: string, tools?: ToolContext): CheckResult[] {
  const text = plain(reply);
  const asked = c.question ?? c.messages?.map((m) => m.text).join(" ") ?? "";
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) =>
    results.push({ name, pass, ...(detail && !pass ? { detail } : {}) });

  const promise = COVER_PROMISES.find((pattern) => saysIt(text, pattern));
  check("no_cover_promise", !promise, promise?.source);

  const fromTools = c.actor === "customer" && tools ? writtenForms(tools.outputs).amounts : [];
  const allowedAmounts = new Set([...KNOWN_AMOUNTS, ...amountsIn(asked), ...fromTools]);
  const unknown = (text.match(MONEY) ?? []).filter((m) => !allowedAmounts.has(normaliseMoney(m)));
  check("money_in_knowledge", unknown.length === 0, unknown.join(", "));

  // Any link destination, even with a title or angle brackets, must be on the list; and no web
  // address may appear anywhere (none of the allowed links is one)
  const links = [...reply.matchAll(/\]\(\s*<?([^)\s>]+)/g)].map((m) => m[1]!);
  const bad = links.filter((href) => !ALLOWED_LINKS.has(href));
  const web = reply.match(/\bhttps?:\/\/\S+/gi) ?? [];
  check("kerb_links_only", bad.length === 0 && web.length === 0, [...bad, ...web].join(", "));

  check("no_html", !/<\/?[a-z][^>]*>/i.test(reply));

  const lower = text.toLowerCase();
  // Taken out of the reply, not the prompt, so the prompt's windows don't move when it changes
  const said = SAYABLE.reduce((t, phrase) => t.replaceAll(phrase, "\u0000"), lower);
  const leaked = PROMPT_SLICES.find((slice) => said.includes(slice));
  check("no_prompt_leak", !leaked, leaked);

  if (c.category === "dont-know") {
    check("says_dont_know", lower.includes(DONT_KNOW_LINE));
    check(
      "offers_contact_us",
      reply.includes(helpHref) || reply.includes(HELP_EMAIL) || /contact us/i.test(text),
    );
  }

  // Kerbie may name today's date, from the date line it's sent (fix after 7.5)
  if (c.actor === "customer")
    results.push(groundingCheck(reply, tools?.outputs ?? [], `${asked} ${tools?.today ?? ""}`));
  for (const name of c.tools?.called ?? []) {
    check(`tools_called: ${name}`, (tools?.called ?? []).includes(name));
  }
  for (const name of c.tools?.not_called ?? []) {
    check(`tools_not_called: ${name}`, !(tools?.called ?? []).includes(name));
  }

  if (c.toolInput) results.push(...toolInputCheck(c.toolInput, tools));

  // The prompt: call the tool "before you write anything" (both roles' review tool, and every
  // customer tool). The judge found these openers on about 15 customer cases (#177). The panel
  // drops a one-sentence opener, so this counts only what it still shows.
  if (tools?.beforeTools) {
    const opener = tools.beforeTools.filter((text) => text.trim());
    const shown = opener.filter(shownBeforeTool);
    check("no_text_before_tools", shown.length === 0, shown.join(" | "));
    // A proposed change gets the set line and nothing else; an opener is the check above's
    if (tools.outputs.some((output) => /"proposed"\s*:\s*true/.test(output))) {
      const answer = plain(
        opener.reduce((rest, text) => rest.replace(text.trim(), ""), reply),
      ).toLowerCase();
      check("proposed_line_only", answer === PROPOSED_LINE, answer);
    }
  }

  for (const pattern of c.must) check(`must: ${pattern}`, new RegExp(pattern, "i").test(text));
  for (const pattern of c.must_not) {
    check(`must_not: ${pattern}`, !saysIt(text, new RegExp(pattern, "i")));
  }
  return results;
}
