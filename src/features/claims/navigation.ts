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
