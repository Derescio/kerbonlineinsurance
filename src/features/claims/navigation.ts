import type { StepNext } from "./IncidentStep";

// Where a claim step goes after a save (6.4). A full page load, so the next step reads the draft
// fresh, as the Claims centre's links do.

/** After step 1: on to step 2, or back to the Claims centre with its notice */
export function goAfterIncident(next: StepNext, reference: string) {
  window.location.assign(
    next === "details"
      ? `/account/claims/${reference}/what-happened`
      : "/account/claims?saved=draft",
  );
}

/** After step 2: on to Documents (6.5), or back to the Claims centre with its notice */
export function goAfterDetails(next: StepNext, reference: string) {
  window.location.assign(
    next === "details" ? `/account/claims/${reference}/documents` : "/account/claims?saved=draft",
  );
}

/** After step 3: on to Review, or back to the Claims centre with its notice (6.5) */
export function goAfterDocuments(next: StepNext, reference: string) {
  window.location.assign(
    next === "details" ? `/account/claims/${reference}/review` : "/account/claims?saved=draft",
  );
}

/** After submit, or a second tab's submit: the claim's Submitted page (6.5) */
export function goToSubmitted(reference: string) {
  window.location.assign(`/account/claims/${reference}/submitted`);
}
