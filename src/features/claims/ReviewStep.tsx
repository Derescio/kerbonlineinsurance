import { useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Card } from "#/components/display/Card";
import { Checkbox } from "#/components/forms/Checkbox";
import { longDay } from "#/features/account/overview-model";
import { wholePounds } from "#/features/account/policy-labels";
import { track } from "#/lib/analytics";
import type { DraftView } from "#/server/data/claims";
import type { MyClaimFile } from "#/server/data/files";

import { ClaimStepper } from "./ClaimStepper";
import { ALL_CHIPS, chipLabel, incidentLabel } from "./incident";
import { goToSubmitted } from "./navigation";
import { listMyClaimFilesFn, openClaimFileFn, submitMyClaimFn } from "./server";
import { documentName } from "./use-claim-uploads";

// Step 4, "Review your claim" (6.5, decisions 6 and 7; Figma 293:13382, 293:14918, 293:15031):
// everything the customer is declaring, each with a way back to its step, then the declaration
// and Submit. One idempotency key per press of Submit.

const NO_DECLARATION = "Tick the declaration to submit your claim.";
const SOMETHING_WRONG = "Something went wrong. Please try again.";

const savedClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** A refusal that a step can fix gets a link there: missing details, or an unfinished upload */
const STEP_LINKS = {
  Incident: "incident",
  Details: "what-happened",
  Documents: "documents",
} as const;

function stepFor(error: string | null): keyof typeof STEP_LINKS | undefined {
  if (!error) return undefined;
  if (error.startsWith("Wait for your uploads")) return "Documents";
  return error.match(/Check (Incident|Details)\.$/)?.[1] as "Incident" | "Details" | undefined;
}

export function ReviewStep({ draft, files: loaded }: { draft: DraftView; files: MyClaimFile[] }) {
  const [files, setFiles] = useState(loaded);
  const refetching = useRef(false);
  const [declared, setDeclared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pressing = useRef(false);
  const base = `/account/claims/${draft.reference}`;
  const product = draft.policy.product;
  const photos = files.filter((f) => f.kind === "claim_photo" && f.status === "ready");
  // Numbered by place among all the claim's documents, as step 3 numbers them
  const documents = files
    .filter((f) => f.kind === "claim_document")
    .map((f, i) => ({ ...f, name: documentName(draft.reference, i + 1) }))
    .filter((f) => f.status === "ready");
  const chips = ALL_CHIPS.filter((chip) => draft.chips[chip]);
  const missingStep = stepFor(error);

  /** Signed thumbnail links last 5 minutes: a broken one asks for fresh links, once at a time */
  async function refetch() {
    if (refetching.current) return;
    refetching.current = true;
    const fresh = await listMyClaimFilesFn({ data: { claimId: draft.id } }).catch(() => null);
    if (fresh) setFiles(fresh);
    refetching.current = false;
  }

  async function submit() {
    if (pressing.current) return;
    if (!declared) {
      setError(NO_DECLARATION);
      return;
    }
    pressing.current = true;
    setBusy(true);
    setError(null);
    const result = await submitMyClaimFn({
      data: {
        input: { reference: draft.reference, version: draft.version, declarationAccepted: true },
        idempotencyKey: crypto.randomUUID(),
      },
    }).catch(() => null);
    if (result?.ok) {
      if (!result.data.alreadySubmitted) {
        track("claim_submitted", { product, incident_type: draft.incidentType });
      }
      goToSubmitted(result.data.reference);
      return;
    }
    pressing.current = false;
    setBusy(false);
    setError(result?.error.message ?? SOMETHING_WRONG);
  }

  async function open(fileId: string) {
    const link = await openClaimFileFn({ data: { fileId } }).catch(() => null);
    if (link) window.open(link.url, "_blank", "noopener");
  }

  return (
    <form
      className="claims claims__step"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <ClaimStepper current={4} />
      <header className="claims__head">
        <h1 className="account__title">Review your claim</h1>
        <p className="claims__lede">
          Check everything is correct before you submit. You can edit any section before continuing.
        </p>
      </header>

      <div className="claims__review">
        <ReviewCard id="review-incident" title="Incident">
          <dl className="claims__rows">
            <Row label="What happened" value={incidentLabel(product, draft.incidentType)} />
            <Row
              label="When"
              value={
                draft.day ? `${longDay(draft.day)}${draft.time ? ` · ${draft.time}` : ""}` : "—"
              }
            />
            <Row label="Where" value={draft.location ?? "—"} />
            {chips.length > 0 ? (
              <Row label="Also" value={chips.map((c) => chipLabel(product, c)).join(", ")} />
            ) : null}
            <Row
              label="Police reference"
              value={
                draft.policeAttended ? (draft.policeReference ?? "Reported, no reference") : "No"
              }
            />
          </dl>
        </ReviewCard>

        <ReviewCard id="review-statement" title="Your statement">
          <p className="claims__statement">{draft.description}</p>
          <a href={`${base}/what-happened`} className="claims__card-link">
            Edit statement
          </a>
        </ReviewCard>
      </div>

      {draft.thirdParties.length > 0 ? (
        <ReviewCard id="review-people" title="Other people involved">
          <ul className="claims__plain-list">
            {draft.thirdParties.map((p, i) => (
              <li key={i}>
                {[p.name ?? p.insurerName ?? "Someone", product === "car" ? p.registration : null]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
          <a
            href={`${base}/what-happened`}
            className="claims__card-link"
            aria-label="Edit other people involved"
          >
            Edit
          </a>
        </ReviewCard>
      ) : null}

      <ReviewCard id="review-documents" title="Documents">
        {photos.length > 0 ? (
          <ul className="claims__thumbs">
            {photos.map((photo, i) => (
              <li key={photo.id}>
                {photo.thumbUrl ? (
                  <img
                    src={photo.thumbUrl}
                    alt={`Photo ${i + 1}`}
                    className="claims__thumb"
                    onError={() => void refetch()}
                  />
                ) : (
                  <span role="img" aria-label={`Photo ${i + 1}`} className="claims__thumb" />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="claims__muted">No photos added</p>
        )}
        {documents.length > 0 ? (
          <ul className="claims__plain-list">
            {documents.map((doc) => (
              <li key={doc.id}>
                <button
                  type="button"
                  className="claims__file-link"
                  onClick={() => void open(doc.id)}
                >
                  {doc.name}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="claims__muted">No documents added</p>
        )}
        <a href={`${base}/documents`} className="claims__card-link">
          Manage documents
        </a>
      </ReviewCard>

      <ReviewCard id="review-summary" title="Claim summary">
        <dl className="claims__rows">
          <Row label="Expected review" value="1–2 working days" />
          <Row label="Your excess" value={wholePounds(draft.excessPence)} />
        </dl>
      </ReviewCard>

      <Checkbox
        label="Accuracy declaration"
        description="I confirm these details are complete and accurate to the best of my knowledge."
        checked={declared}
        onChange={(e) => {
          setDeclared(e.target.checked);
          if (e.target.checked && error === NO_DECLARATION) setError(null);
        }}
      />
      <p className="claims__small">Giving false information may affect your claim or policy.</p>

      <Card as="section" variant="sunken" aria-labelledby="review-ready" className="claims__note">
        <h2 id="review-ready" className="claims__h3">
          Ready to submit
        </h2>
        <p>Your draft was saved at {savedClock.format(new Date(draft.savedAt))}.</p>
        <p>
          We will confirm your claim reference immediately. An assessor normally reviews{" "}
          {product === "car" ? "vehicle damage" : "damage to your home"} within 1–2 working days.
        </p>
        <a href={`${base}/incident`} className="claims__card-link">
          Edit incident details
        </a>
      </Card>

      {error ? (
        <p role="alert" className="claims__error">
          <span>{error}</span>
          {missingStep ? (
            <>
              {" "}
              <a href={`${base}/${STEP_LINKS[missingStep]}`}>Go to {missingStep}</a>
            </>
          ) : null}
        </p>
      ) : null}

      <div className="claims__form-actions">
        <a href={`${base}/documents`} className="kb-btn kb-btn--ghost kb-btn--md">
          <span>Back</span>
        </a>
        <Button type="submit" variant="accent" size="lg" iconRight="arrow-right" disabled={busy}>
          {busy ? "Submitting…" : "Submit claim"}
        </Button>
      </div>
    </form>
  );
}

function ReviewCard({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card as="section" variant="outline" aria-labelledby={id} className="claims__review-card">
      <h2 id={id} className="claims__h3">
        {title}
      </h2>
      {children}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="claims__row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
