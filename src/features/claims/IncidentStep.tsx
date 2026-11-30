import { useState } from "react";

import { Button } from "#/components/actions/Button";
import { Card } from "#/components/display/Card";
import { Radio } from "#/components/forms/Radio";
import { RadioGroup } from "#/components/forms/RadioGroup";
import type { ClaimPolicyOption, DraftView } from "#/server/data/claims";

import { ClaimStepper } from "./ClaimStepper";
import { incidentHint, incidentLabel, incidentTypesFor, type IncidentType } from "./incident";
import { saveMyClaimIncidentFn, startMyClaimFn } from "./server";

// Step 1, "What do you need to claim for?" (6.4, decision 6; Figma 157:13237). From the Claims tab
// with more than one policy, "Which policy?" comes first; from a policy page, with one policy, or
// on a draft, the policy is one line. Continue (or Save and exit) creates the draft, or saves a
// draft's new type. Where to go next is the route's: `onDone`.

export type StepNext = "details" | "exit";

const SOMETHING_WRONG = "Something went wrong. Please try again.";

export function policyLine(p: ClaimPolicyOption): string {
  return p.subtitle ? `${p.title} · ${p.subtitle}` : p.title;
}

export function IncidentStep({
  policies,
  preselected,
  draft,
  onDone,
}: {
  policies: ClaimPolicyOption[];
  preselected: string | null;
  draft: DraftView | null;
  onDone: (next: StepNext, reference: string) => void;
}) {
  const initial =
    draft?.policy.reference ??
    (policies.some((p) => p.reference === preselected) ? preselected : null) ??
    (policies.length === 1 ? policies[0]!.reference : null);
  const [policyRef, setPolicyRef] = useState<string | null>(initial);
  const [choosing, setChoosing] = useState(initial === null);
  const [type, setType] = useState<IncidentType | null>(draft?.incidentType ?? null);
  const [busy, setBusy] = useState<StepNext | null>(null);
  const [error, setError] = useState<string | null>(null);

  const policy = draft?.policy ?? policies.find((p) => p.reference === policyRef) ?? null;
  const types = policy ? incidentTypesFor(policy.product) : [];

  async function submit(next: StepNext) {
    if (!policy || !type) return;
    setBusy(next);
    setError(null);
    const idempotencyKey = crypto.randomUUID();
    const result = await (
      draft
        ? saveMyClaimIncidentFn({
            data: {
              input: { reference: draft.reference, version: draft.version, incidentType: type },
              idempotencyKey,
            },
          }).then((r) => (r.ok ? { ok: true as const, reference: draft.reference } : r))
        : startMyClaimFn({
            data: {
              input: { policyReference: policy.reference, incidentType: type },
              idempotencyKey,
            },
          }).then((r) => (r.ok ? { ok: true as const, reference: r.data.reference } : r))
    ).catch(() => null);
    setBusy(null);
    if (!result || !result.ok) {
      setError(result?.error.message ?? SOMETHING_WRONG);
      return;
    }
    onDone(next, result.reference);
  }

  return (
    <form
      className="claims claims__step"
      onSubmit={(e) => {
        e.preventDefault();
        void submit("details");
      }}
    >
      <ClaimStepper current={1} />
      <header className="claims__head">
        <h1 className="account__title">What do you need to claim for?</h1>
        <p className="claims__lede">
          Choose the option that best describes what happened. You can add more detail on the next
          screen.
        </p>
      </header>

      {choosing || !policy ? (
        <RadioGroup legend="Which policy?">
          {policies.map((p) => (
            <Radio
              key={p.reference}
              name="policy"
              value={p.reference}
              label={policyLine(p)}
              description={`Policy ${p.reference}`}
              checked={policyRef === p.reference}
              onChange={() => {
                setPolicyRef(p.reference);
                setType(null);
                setChoosing(false);
              }}
            />
          ))}
        </RadioGroup>
      ) : (
        <div className="claims__policy-line">
          <p>
            <span className="claims__muted">Claiming on </span>
            <strong>{policyLine(policy)}</strong>
          </p>
          {!draft && policies.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                // Cleared, so picking the same policy again is a change and brings the types back
                setPolicyRef(null);
                setType(null);
                setChoosing(true);
              }}
            >
              Change
            </Button>
          ) : null}
        </div>
      )}

      {policy && !choosing ? (
        <>
          <fieldset className="claims__pills">
            <legend className="kb-field__label">Which best describes the incident?</legend>
            <div className="claims__pill-row">
              {types.map((t) => (
                <label key={t} className="kb-tag claims__pill">
                  <input
                    type="radio"
                    name="incidentType"
                    value={t}
                    checked={type === t}
                    onChange={() => setType(t)}
                    className="claims__pill-input"
                  />
                  <span>{incidentLabel(policy.product, t)}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <Card
            as="section"
            variant="sunken"
            aria-labelledby="claims-your-policy"
            className="claims__note"
          >
            <h2 id="claims-your-policy" className="claims__h3">
              Your policy
            </h2>
            <p>
              {draft ? "Draft claim · " : ""}
              {policyLine(policy)} · Policy {policy.reference}
            </p>
            {types.map((t) => (
              <p key={t}>
                {incidentLabel(policy.product, t)} — {incidentHint(policy.product, t)}
              </p>
            ))}
            <p className="claims__urgent">
              Is anyone injured or in immediate danger? Call 999 first. Come back when it’s safe.
            </p>
          </Card>
        </>
      ) : null}

      {error ? (
        <p role="alert" className="claims__error">
          {error}
        </p>
      ) : null}

      <div className="claims__form-actions">
        <Button
          type="button"
          variant="ghost"
          disabled={!type || busy !== null}
          loading={busy === "exit"}
          onClick={() => void submit("exit")}
        >
          Save and exit
        </Button>
        <Button
          type="submit"
          variant="accent"
          size="lg"
          iconRight="arrow-right"
          disabled={!type || busy !== null}
          loading={busy === "details"}
        >
          Continue to incident details
        </Button>
      </div>
    </form>
  );
}
