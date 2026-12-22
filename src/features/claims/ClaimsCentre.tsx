import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { Dialog } from "#/components/feedback/Dialog";
import { useToast } from "#/components/feedback/Toaster";
import { longDay } from "#/features/account/overview-model";
import { todayIso } from "#/features/quote/schemas/dates";
import type { ClaimRow, ClaimsCentre as Centre, DraftCard } from "#/server/data/claims";

import { incidentLabel } from "./incident";
import { deleteMyClaimDraftFn } from "./server";
import { shortDate } from "./claim-page-model";
import { statusBadge } from "./status-labels";

// The Claims centre (6.4, decision 9; Figma Claims – Web step 1, 157:13103): the policies a claim
// can be started on, claims in progress (drafts first), Before you start and past claims. Submitted
// claims aren't links until 6.6 gives them a page.

export type SavedNotice = "draft" | "deleted";

const SAVED: Record<SavedNotice, string> = {
  draft: "Claim saved as a draft.",
  deleted: "Draft deleted.",
};

const dayOf = (at: Date) => longDay(todayIso(new Date(at)));

/** The first step still to finish: Documents once step 2 is complete (6.5), step 2 once it's been saved, else step 1 */
export const draftHref = (draft: Pick<DraftCard, "reference" | "hasDetails" | "detailsComplete">) =>
  `/account/claims/${draft.reference}/${
    draft.detailsComplete ? "documents" : draft.hasDetails ? "what-happened" : "incident"
  }`;

export function ClaimsCentre({ centre, saved }: { centre: Centre; saved: SavedNotice | null }) {
  const toast = useToast();
  const router = useRouter();
  const [drafts, setDrafts] = useState(centre.drafts);
  const [deleting, setDeleting] = useState<DraftCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);

  useEffect(() => setDrafts(centre.drafts), [centre.drafts]);
  useEffect(() => {
    if (!saved || shown.current) return;
    shown.current = true;
    toast({ tone: "success", title: SAVED[saved] });
  }, [saved, toast]);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    const result = await deleteMyClaimDraftFn({
      data: { input: { reference: deleting.reference }, idempotencyKey: crypto.randomUUID() },
    }).catch(() => null);
    setBusy(false);
    if (!result?.ok) {
      setError(result?.error.message ?? "Something went wrong. Please try again.");
      return;
    }
    setDrafts((all) => all.filter((d) => d.reference !== deleting.reference));
    setDeleting(null);
    toast({ tone: "success", title: SAVED.deleted });
    void router.invalidate();
  }

  const policyOf = new Map(centre.eligiblePolicies.map((p) => [p.reference, p]));
  const inProgress = drafts.length + centre.open.length > 0;

  return (
    <div className="claims">
      <header className="claims__head">
        <p className="claims__eyebrow">Claims centre</p>
        <h1 className="account__title">We’ll help you get back on track.</h1>
        <p className="claims__lede">
          Start a new claim, find an existing one or check progress on a claim already in progress.
        </p>
      </header>

      <div className="claims__overview">
        <div className="claims__policies">
          {centre.eligiblePolicies.map((p) => (
            <Card key={p.reference} variant="inverse" padding="lg" className="claims__policy">
              <p className="claims__policy-label">
                {p.subtitle ? `${p.title} · ${p.subtitle}` : p.title}
              </p>
              <p className="claims__policy-cover">Covered until {longDay(p.endsOn)}</p>
              <p className="claims__policy-ref">Policy {p.reference}</p>
            </Card>
          ))}
          {centre.eligiblePolicies.length > 0 ? (
            <a
              href="/account/claims/new"
              className="kb-btn kb-btn--accent kb-btn--lg claims__start"
            >
              <span>Start a new claim</span>
              <Icon name="arrow-right" size={18} />
            </a>
          ) : centre.nextStartsOn ? (
            <p className="claims__ended">
              Your policy starts on {longDay(centre.nextStartsOn)}. You can make a claim from then.
            </p>
          ) : centre.hasPolicies ? (
            <p className="claims__ended">To claim on a policy that has ended, call us.</p>
          ) : (
            <p className="claims__ended">
              You need a Kerb policy to make a claim. <a href="/quote">Get a quote</a>
            </p>
          )}
        </div>

        <Card
          as="section"
          padding="lg"
          aria-labelledby="claims-progress"
          className="claims__progress"
        >
          <h2 id="claims-progress" className="claims__h2">
            Your claims in progress
          </h2>
          {inProgress ? null : <p className="claims__muted">You have no claims in progress.</p>}
          <ul className="claims__list">
            {drafts.map((d) => {
              const policy = policyOf.get(d.policyReference);
              return (
                <li key={d.reference} className="claims__draft">
                  <div className="claims__row-head">
                    <p className="claims__row-title">{incidentLabel(d.product, d.incidentType)}</p>
                    <Badge>Draft</Badge>
                  </div>
                  <p className="claims__muted">
                    {policy ? `${policy.title} · ` : ""}Started {dayOf(d.createdAt)}
                  </p>
                  <div className="claims__actions">
                    <a href={draftHref(d)} className="kb-btn kb-btn--secondary kb-btn--sm">
                      <span>Continue your claim</span>
                    </a>
                    <Button variant="ghost" size="sm" onClick={() => setDeleting(d)}>
                      Delete draft
                    </Button>
                  </div>
                </li>
              );
            })}
            {centre.open.map((c) => (
              <ClaimLinkRow key={c.reference} claim={c} />
            ))}
          </ul>
        </Card>
      </div>

      <Card as="section" variant="sunken" aria-labelledby="claims-before" className="claims__note">
        <h2 id="claims-before" className="claims__h3">
          Before you start
        </h2>
        <p className="claims__urgent">If anyone is hurt or in danger, call 999 first.</p>
        <p>
          Have the date, time and place ready, with photos of the damage and the details of anyone
          else involved: their name, insurer and, for a car, their registration.
        </p>
      </Card>

      {centre.past.length > 0 ? (
        <section aria-labelledby="claims-past" className="claims__past">
          <h2 id="claims-past" className="claims__h2">
            Past claims
          </h2>
          <ul className="claims__list">
            {centre.past.map((c) => (
              <ClaimLinkRow key={c.reference} claim={c} />
            ))}
          </ul>
        </section>
      ) : null}

      <Dialog
        open={deleting !== null}
        onClose={() => (busy ? undefined : setDeleting(null))}
        title="Delete draft"
        size="sm"
        actions={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)} disabled={busy}>
              Keep it
            </Button>
            <Button variant="danger" onClick={confirmDelete} loading={busy}>
              Delete draft
            </Button>
          </>
        }
      >
        <p>Delete this draft claim? You can’t undo this.</p>
        {error ? (
          <p role="alert" className="claims__error">
            {error}
          </p>
        ) : null}
      </Dialog>
    </div>
  );
}

/** A sent claim, in progress or past, as a link to its page (6.6, decision 18; Figma 304:9402) */
function ClaimLinkRow({ claim }: { claim: ClaimRow }) {
  const status = statusBadge(claim.status);
  return (
    <li>
      <a href={`/account/claims/${claim.reference}`} className="claims__link-row">
        <span className="claims__link-main">
          <span className="claims__link-ref">{claim.reference}</span>
          <span className="claims__link-policy">{claim.policyLine}</span>
          <span className="claims__muted">Updated {shortDate(claim.updatedAt)}</span>
        </span>
        <span className="claims__link-side">
          <Badge tone={status.tone}>{status.label}</Badge>
          {claim.hasNewMessage ? <Badge tone="info">New message</Badge> : null}
        </span>
        <Icon name="chevron-right" size={20} />
      </a>
    </li>
  );
}
