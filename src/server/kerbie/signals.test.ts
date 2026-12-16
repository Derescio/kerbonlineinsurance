import { describe, expect, it } from "vite-plus/test";

import { DONT_KNOW } from "./prompt";
import { replySignals } from "./signals";

// What a reply says about the turn, worked out in code with no model (7.3, decision 4)

describe("replySignals", () => {
  it("spots the exact don't-know sentence", () => {
    expect(replySignals(DONT_KNOW)).toEqual({ dontKnow: true, handoff: false });
  });

  it("spots the sentence inside a longer reply", () => {
    expect(replySignals(`${DONT_KNOW} You can ask us directly.`).dontKnow).toBe(true);
  });

  it("counts a contact link as a handoff", () => {
    const reply = "Please [Contact us](mailto:hello@kerb.opsedsolutions.com) about that.";
    expect(replySignals(reply)).toEqual({ dontKnow: false, handoff: true });
  });

  it("a Kerb page link is neither", () => {
    expect(replySignals("See [What customers say](/reviews).")).toEqual({
      dontKnow: false,
      handoff: false,
    });
  });
});
