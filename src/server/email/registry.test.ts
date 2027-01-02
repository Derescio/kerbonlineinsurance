import { describe, expect, it } from "vite-plus/test";

import { EMAIL_TEMPLATES, renderEmail, type EmailTemplate } from "./registry";

// Email jobs carry a template name and its parameters; the message is built when it's sent (4.11).

const params = {
  name: "Maya Patel",
  jobs: "12",
  jobsAverage: "1.4",
  signIns: "3",
  signInsAverage: "2",
  url: "https://x/r",
  closesOn: "7 December 2026",
  claimReference: "KRB-C-90001",
  policyReference: "KRB-123456",
  car: "Volkswagen Golf 1.0 TSI Life 5dr · VW21 GQL",
  startsOn: "20 November 2026",
  endsOn: "19 November 2027",
  amount: "£458.40 paid annually",
  reason: "You’d already bought this quote.",
  summary: "Your cover is now Plus.",
  headline: "cover changed to Plus",
  priceLine: "Your price goes up by £4.60 a month",
  refundLine: "We’ll refund £212.40 to your card.",
  thing: "VW21 GQL",
  thisYear: "£38.20 a month",
  nextYear: "£39.10 a month",
  reasonLine: "Your price went up by 90p because repair costs have risen.",
  paymentLine: "We’ll take £39.10 on 17 November 2027.",
  reference: "KRB-C-04821",
  policyLine: "KR24 BXL · Volkswagen Golf",
  status: "approved",
  quoteReference: "KRB-Q-10412",
  items: "Car · Porsche 911 · KR23 PZX: approved",
  total: "£2,751.84",
  validUntil: "6 Jan 2027",
  change: "Replace car with Mercedes-AMG A 45 S",
  confirmBy: "7 Jan 2027",
};

describe("renderEmail", () => {
  it("renders every template", () => {
    expect(Object.keys(EMAIL_TEMPLATES).sort()).toEqual([
      "account_closed",
      "account_deleted",
      "cancellation_scheduled",
      "cancellation_withdrawn",
      "claim_received",
      "claim_updated",
      "closure_cancelled",
      "closure_held",
      "closure_requested",
      "cover_lapsed",
      "cover_resumed",
      "existing_account",
      "ops_error_digest",
      "payment_failed",
      "payment_refunded",
      "policy_cancelled",
      "policy_cancelled_unpaid",
      "policy_change_approved",
      "policy_change_declined",
      "policy_changed",
      "policy_confirmed",
      "referral_approved",
      "referral_declined",
      "renewal_confirmed",
      "renewal_offered",
      "renewal_payment_needed",
      "reset_password",
      "verify_email",
    ]);
    for (const template of Object.keys(EMAIL_TEMPLATES) as EmailTemplate[]) {
      const email = renderEmail(template, params);
      expect(email.subject).not.toBe("");
      expect(email.html).not.toBe("");
      expect(email.text).not.toBe("");
    }
  });

  it("confirms a submitted claim with its reference, policy line and claims link (6.5)", () => {
    const email = renderEmail("claim_received", {
      name: "Maya Patel",
      reference: "KRB-C-04821",
      policyLine: "KR24 BXL · Volkswagen Golf",
      url: "https://x/account/claims",
    });
    expect(email.subject).toBe("We’ve received your claim KRB-C-04821");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("KR24 BXL · Volkswagen Golf");
      expect(part).toContain(
        "An assessor normally reviews it within 1–2 working days. We’ll email you at each step.",
      );
      expect(part).toContain("https://x/account/claims");
    }
    expect(email.html).toContain("View your claims");
    expect(email.html).not.toContain("Patel");
  });

  it("claim_updated renders each status without amounts (6.10, decision 25)", () => {
    for (const status of ["being assessed", "approved", "declined", "reopened", "paid"]) {
      const email = renderEmail("claim_updated", {
        name: "Maya Patel",
        reference: "KRB-C-04821",
        status,
        url: "https://x/account/claims/KRB-C-04821",
      });
      expect(email.subject).toBe("Your claim KRB-C-04821 has an update");
      for (const part of [email.html, email.text]) {
        expect(part).toContain("Maya");
        expect(part).toContain(status);
        expect(part).toContain("https://x/account/claims/KRB-C-04821");
        expect(part).not.toMatch(/£/);
      }
    }
  });

  it("puts the link in the email", () => {
    expect(renderEmail("reset_password", { name: "Maya", url: "https://x/r" }).html).toContain(
      "https://x/r",
    );
  });

  it("confirms a policy with its reference, car, dates, amount and account link (5.6)", () => {
    const email = renderEmail("policy_confirmed", {
      ...params,
      name: "Maya",
      url: "https://x/account",
    });
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("KRB-123456");
      expect(part).toContain("Volkswagen Golf 1.0 TSI Life 5dr");
      expect(part).toContain("20 November 2026");
      expect(part).toContain("19 November 2027");
      expect(part).toContain("£458.40 paid annually");
      expect(part).toContain("https://x/account");
    }
  });

  it("names the home on a home or bundle confirmation, and leaves it out otherwise (5.7b)", () => {
    const bundle = renderEmail("policy_confirmed", { ...params, home: "18 Albion Road, LS6 2AB" });
    for (const part of [bundle.html, bundle.text]) {
      expect(part).toContain("Car: Volkswagen Golf");
      expect(part).toContain("Home: 18 Albion Road, LS6 2AB");
    }
    const car = renderEmail("policy_confirmed", { ...params, home: "" });
    expect(car.text).not.toContain("Home:");
    // A job queued before 5.7b has no home at all
    expect(renderEmail("policy_confirmed", params).text).not.toContain("Home:");
  });

  it("tells the customer their policy changed: what, the new price and the policy link (6.3b)", () => {
    const email = renderEmail("policy_changed", {
      name: "Maya",
      policyReference: "KRB-123456",
      summary: "Arjun Patel is now a named driver.",
      headline: "driver added",
      priceLine: "Your price goes up by £4.60 a month",
      url: "https://x/account/policies/KRB-123456",
    });
    // What changed is in the subject, so Gmail doesn't stack every change in one thread
    expect(email.subject).toBe("Your Kerb policy KRB-123456: driver added");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("Arjun Patel is now a named driver.");
      expect(part).toContain("Your price goes up by £4.60 a month");
      expect(part).toContain("https://x/account/policies/KRB-123456");
    }
  });

  it("tells the customer a payment was refunded, why, with the account link (5.6b)", () => {
    const email = renderEmail("payment_refunded", {
      name: "Maya Patel",
      reason: "The amount taken didn’t match your quote.",
      url: "https://x/account",
    });
    expect(email.subject).toBe("We’ve refunded your payment");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("refunded your payment in full");
      expect(part).toContain("The amount taken didn’t match your quote.");
      expect(part).toContain("https://x/account");
    }
    expect(email.html).not.toContain("Patel");
  });

  it("asks for a new card when a monthly payment fails, linking to billing (5.6b)", () => {
    const email = renderEmail("payment_failed", {
      name: "Maya Patel",
      url: "https://x/account/billing",
    });
    expect(email.subject).toBe("We couldn’t take this month’s payment");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("We couldn’t take this month’s payment");
      expect(part).toContain("Update your card so your cover continues.");
      expect(part).toContain("https://x/account/billing");
    }
    expect(email.html).not.toContain("Patel");
  });

  it.each([
    ["cover_lapsed", "You’re no longer covered", "Update your card to resume your cover."],
    ["cover_resumed", "Your cover has resumed", "Your cover has resumed"],
    [
      "policy_cancelled_unpaid",
      "Your policy has been cancelled",
      "because we couldn’t take your payments.",
    ],
  ] as const)("%s: says so, with the billing link (5.6b)", (template, subject, line) => {
    const email = renderEmail(template, { name: "Maya Patel", url: "https://x/account/billing" });
    expect(email.subject).toBe(subject);
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain(subject);
      expect(part).toContain(line);
      expect(part).toContain("https://x/account/billing");
    }
    expect(email.html).not.toContain("Patel");
  });

  it("sends next year's price with the reason and the payment line (6.3e)", () => {
    const email = renderEmail("renewal_offered", {
      name: "Maya Patel",
      thing: "VW21 GQL",
      policyReference: "KRB-123456",
      thisYear: "£38.20 a month",
      nextYear: "£39.10 a month",
      reasonLine: "Your price went up by 90p because repair costs have risen.",
      paymentLine:
        "We’ll take £39.10 on 17 November 2027. Check your details are still right, and change anything in your account before then.",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(email.subject).toBe("Your renewal price for VW21 GQL");
    for (const part of [email.html, email.text]) {
      for (const text of [
        "KRB-123456",
        "£38.20 a month",
        "£39.10 a month",
        "because repair costs have risen",
        "We’ll take £39.10 on 17 November 2027.",
        "https://x/account/policies/KRB-123456",
      ]) {
        expect(part).toContain(text);
      }
    }
  });

  it("confirms the cover continues, with what was taken (6.3e)", () => {
    const email = renderEmail("renewal_confirmed", {
      name: "Maya Patel",
      thing: "VW21 GQL",
      policyReference: "KRB-654321",
      startsOn: "20 November 2027",
      amount: "£469.20 paid annually",
      url: "https://x/account/policies/KRB-654321",
    });
    expect(email.subject).toBe("Your cover continues from 20 November 2027");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("KRB-654321");
      expect(part).toContain("£469.20 paid annually");
    }
  });

  it("names only the schedule for a home, which has no certificate (6.3e, Damion's manual check)", () => {
    const base = {
      name: "John Smith",
      thing: "12 main street",
      policyReference: "KRB-677220",
      startsOn: "1 Dec 2027",
      amount: "£561.75 paid annually",
      url: "https://x/account/policies/KRB-677220",
    };
    const home = renderEmail("renewal_confirmed", { ...base, hasCertificate: "no" });
    expect(home.text).toContain("Your new schedule is on your policy page.");
    expect(home.text).not.toContain("certificate");
    const car = renderEmail("renewal_confirmed", { ...base, hasCertificate: "yes" });
    expect(car.text).toContain("Your new certificate and schedule are on your policy page.");
  });

  it("gives the operator the failure counts and nothing about anyone (8.1b, F-033)", () => {
    const email = renderEmail("ops_error_digest", {
      jobs: "12",
      jobsAverage: "1.4",
      signIns: "3",
      signInsAverage: "2",
    });
    expect(email.subject).toBe("Kerb: failures up today");
    for (const part of [email.html, email.text]) {
      expect(part).toContain(
        "Failed or dead jobs in the last 24 hours: 12 (7-day daily average 1.4)",
      );
      expect(part).toContain("Failed sign-ins and 2FA attempts: 3 (7-day daily average 2)");
    }
  });

  it("asks for the renewal payment, with the day cover ends (6.3e)", () => {
    const email = renderEmail("renewal_payment_needed", {
      name: "Maya Patel",
      thing: "VW21 GQL",
      endsOn: "19 November 2027",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(email.subject).toBe("We couldn’t take your renewal payment");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("19 November 2027");
      expect(part).toContain("Pay to renew");
    }
  });

  it("tells the customer when their policy will end, and the refund due then (6.3d)", () => {
    const email = renderEmail("cancellation_scheduled", {
      name: "Maya Patel",
      policyReference: "KRB-123456",
      endsOn: "19 May 2027",
      refundLine: "We’ll refund £212.40 to your card then.",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(email.subject).toBe("Your policy will end on 19 May 2027");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Maya");
      expect(part).toContain("KRB-123456");
      expect(part).toContain("19 May 2027");
      expect(part).toContain("We’ll refund £212.40 to your card then.");
      expect(part).toContain("https://x/account/policies/KRB-123456");
    }
  });

  it("tells the customer their policy will carry on (6.3d)", () => {
    const email = renderEmail("cancellation_withdrawn", {
      name: "Maya Patel",
      policyReference: "KRB-123456",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(email.subject).toBe("Your policy will carry on");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("KRB-123456");
      expect(part).toContain("https://x/account/policies/KRB-123456");
    }
  });

  it("tells the customer their policy has ended, with the refund and when it reaches the card (6.3d)", () => {
    const email = renderEmail("policy_cancelled", {
      name: "Maya Patel",
      policyReference: "KRB-123456",
      endsOn: "19 May 2027",
      refundLine: "We’ve refunded £212.40 to your card.",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(email.subject).toBe("Your policy has ended");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("KRB-123456");
      expect(part).toContain("19 May 2027");
      expect(part).toContain("We’ve refunded £212.40 to your card.");
      expect(part).toContain("It can take 5–10 working days to reach your card.");
    }
    // No refund: nothing about a card
    const none = renderEmail("policy_cancelled", {
      name: "Maya Patel",
      policyReference: "KRB-123456",
      endsOn: "19 May 2027",
      refundLine: "",
      url: "https://x/account/policies/KRB-123456",
    });
    expect(none.text).not.toContain("working days");
  });

  it("tells the customer a reviewed quote is ready, with the total and when it's valid until (6.11)", () => {
    const email = renderEmail("referral_approved", {
      name: "Marcus Hale",
      quoteReference: "KRB-Q-10412",
      items: "Car · Porsche 911 · KR23 PZX: approved",
      total: "£2,751.84",
      validUntil: "6 Jan 2027",
      url: "https://x/quote/retrieve",
    });
    expect(email.subject).toBe("Your quote KRB-Q-10412 is ready");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("£2,751.84");
      expect(part).toContain("6 Jan 2027");
      expect(part).toContain("https://x/quote/retrieve");
    }
  });

  it("tells the customer a reviewed quote was declined, with each item's reason and no figure (6.11)", () => {
    const email = renderEmail("referral_declined", {
      name: "Helen Ashworth",
      quoteReference: "KRB-Q-10433",
      items:
        "Home · 5-bed detached · GU4: we can’t offer cover. The rebuild cost is above what we can cover online",
      url: "https://x/quote/retrieve",
    });
    expect(email.subject).toBe("An update on your quote KRB-Q-10433");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("The rebuild cost is above what we can cover online");
      expect(part).not.toContain("£");
    }
  });

  it("tells the customer a referred change is approved, with the day to confirm by (6.11b)", () => {
    const email = renderEmail("policy_change_approved", {
      name: "Daniel Okafor",
      policyReference: "KRB-204518",
      change: "Replace car with Mercedes-AMG A 45 S",
      confirmBy: "7 Jan 2027",
      url: "https://x/account/policies/KRB-204518",
    });
    expect(email.subject).toBe("Your change to KRB-204518 is approved");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("7 Jan 2027");
      expect(part).toContain("Mercedes-AMG A 45 S");
      expect(part).not.toMatch(/\+\d+%/);
    }
  });

  it("tells the customer a referred change was declined, with the reason and no figure (6.11b)", () => {
    const email = renderEmail("policy_change_declined", {
      name: "Daniel Okafor",
      policyReference: "KRB-204518",
      change: "Replace car with Mercedes-AMG A 45 S",
      reason: "The car’s insurance group is above what we can cover online",
      url: "https://x/account/policies/KRB-204518",
    });
    expect(email.subject).toBe("An update on your change to KRB-204518");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("insurance group is above what we can cover online");
      expect(part).not.toContain("£");
    }
  });

  it("refuses missing parameters", () => {
    expect(() => renderEmail("reset_password", { name: "Maya" })).toThrow();
  });
});
