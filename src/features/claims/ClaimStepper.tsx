import { Stepper } from "#/components/navigation/Stepper";

// The claim journey's four steps, as Figma draws them (Claims – Web 157:13258). 6.4 builds the
// first two; 6.5 adds Documents and Review.
export const CLAIM_STEPS = ["Incident", "Details", "Documents", "Review"];

export function ClaimStepper({ current }: { current: 1 | 2 | 3 | 4 }) {
  return (
    <div className="claims__steps">
      <Stepper steps={CLAIM_STEPS} current={current - 1} label="Claim progress" />
      <p className="claims__eyebrow">
        Step {current} of {CLAIM_STEPS.length}
      </p>
    </div>
  );
}
