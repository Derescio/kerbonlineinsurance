import { describe, expect, it } from "vite-plus/test";

import { PREFIX_TOKENS_MAX, PRICES, chatSettingsFor, costUsd } from "./config";
import { toMicros, turnReserveMicros, worstCaseMicros } from "./cost";

// The spend cap's arithmetic (7.3, decisions 8 and 9): integer micro-dollars, rounded up, and a
// worst case no real turn can exceed.

const SONNET = chatSettingsFor("claude-sonnet-5-5");

describe("toMicros", () => {
  it("rounds up to a whole micro-dollar", () => {
    expect(toMicros(0.0000011)).toBe(2);
    expect(toMicros(0.000001)).toBe(1);
    expect(toMicros(0)).toBe(0);
  });
});

describe("worstCaseMicros", () => {
  it("prices the prefix as a cache write, the bytes as fresh input and the full output", () => {
    expect(worstCaseMicros(SONNET, 1, 2_000, PREFIX_TOKENS_MAX.guest)).toBe(
      toMicros((3_500 * 2.5 + 2_000 * 2 + 600 * 10) / 1_000_000),
    );
    expect(worstCaseMicros(SONNET, 1, 2_000, PREFIX_TOKENS_MAX.guest)).toBe(18_750);
  });

  it("is steps times one call", () => {
    expect(worstCaseMicros(SONNET, 3, 2_000, PREFIX_TOKENS_MAX.guest)).toBe(3 * 18_750);
  });

  it("adds every earlier step's tool results as fresh input (7.4, decision 7)", () => {
    // Step 2 rereads step 1's results; step 3 rereads both
    expect(worstCaseMicros(SONNET, 3, 2_000, 6_000, 2_000)).toBe(
      toMicros((6_000 * 2.5 + 2_000 * 2 + 600 * 10) / 1_000_000) +
        toMicros((6_000 * 2.5 + 4_000 * 2 + 600 * 10) / 1_000_000) +
        toMicros((6_000 * 2.5 + 6_000 * 2 + 600 * 10) / 1_000_000),
    );
  });

  it("with no tool tokens matches the 7.3 value", () => {
    expect(worstCaseMicros(SONNET, 1, 2_000, PREFIX_TOKENS_MAX.guest, 0)).toBe(18_750);
  });

  it("covers any usage inside its bounds on every priced chat model", () => {
    const models = Object.keys(PRICES).filter((m) => m !== "claude-opus-5-5");
    const bytes = 5_000;
    for (const model of models) {
      const settings = chatSettingsFor(model);
      const worst = worstCaseMicros(settings, 1, bytes, PREFIX_TOKENS_MAX.guest);
      for (const use of [
        { noCache: bytes, cacheRead: 0, cacheWrite: PREFIX_TOKENS_MAX.guest, output: 600 },
        { noCache: bytes, cacheRead: PREFIX_TOKENS_MAX.guest, cacheWrite: 0, output: 600 },
        { noCache: 0, cacheRead: 1_000, cacheWrite: 2_500, output: 300 },
        { noCache: 10, cacheRead: 0, cacheWrite: 0, output: 0 },
      ]) {
        expect(toMicros(costUsd(model, use))).toBeLessThanOrEqual(worst);
      }
    }
  });
});

// 7.6, decision 6: a turn that may fall back reserves the dearer model's worst case
describe("turnReserveMicros", () => {
  const HAIKU = chatSettingsFor("claude-haiku-5-5");

  it("is the larger of the two models' worst cases", () => {
    const sonnetWorst = worstCaseMicros(SONNET, 3, 2_000, PREFIX_TOKENS_MAX.guest, 2_000);
    expect(
      turnReserveMicros(
        { main: SONNET, fallback: HAIKU, firstChunkMs: null },
        3,
        2_000,
        PREFIX_TOKENS_MAX.guest,
        2_000,
      ),
    ).toBe(sonnetWorst);
    expect(
      turnReserveMicros(
        { main: HAIKU, fallback: SONNET, firstChunkMs: null },
        3,
        2_000,
        PREFIX_TOKENS_MAX.guest,
        2_000,
      ),
    ).toBe(sonnetWorst);
  });

  it("with no fallback is the main model's worst case", () => {
    expect(
      turnReserveMicros(
        { main: HAIKU, fallback: null, firstChunkMs: null },
        3,
        2_000,
        PREFIX_TOKENS_MAX.guest,
        2_000,
      ),
    ).toBe(worstCaseMicros(HAIKU, 3, 2_000, PREFIX_TOKENS_MAX.guest, 2_000));
  });
});
