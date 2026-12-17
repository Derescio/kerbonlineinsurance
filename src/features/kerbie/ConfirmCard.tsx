import { useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Alert } from "#/components/feedback/Alert";
import { formatPounds } from "#/features/rating/money";

import type { ActionCard, ActionDecided, ActionResult } from "./display";
import { safeHref } from "./reply-links";

// Kerbie's confirm card (7.5, decisions 9 to 12; Figma frames 21 to 26, 29 and 30). Every line is
// the server's, from the change it checked and priced. One idempotency key per card, and the
// buttons go the moment Confirm is tapped, so a card makes its change once. The server's
// kerbie_actions row decides, whatever this browser remembers.

export const CONTACT_US = "mailto:hello@kerb.opsedsolutions.com";

const LINKS: Record<ActionCard["tool"], string> = {
  addDriver: "See your drivers",
  changeAddons: "See your policy",
  changeAddress: "See your policy",
  removeDriver: "See your drivers",
};

export const CARD_COPY = {
  waitingNote: "Nothing's changed yet.",
  confirming: "Confirming…",
  alreadyDone: "This change has already been made.",
  awaitingPayment: "This change is waiting for payment on your policy page.",
  notMade: "This change wasn't made. Nothing was changed. Ask Kerbie again if you still want it.",
  cancelled: "Cancelled. Nothing was changed.",
  couldnt: "We couldn't make this change. Nothing was changed.",
  expired: "This change has expired. Nothing was changed. Ask Kerbie again if you still want it.",
  review:
    "This change needs our team to check it first. If you send it, we'll email you within 2 working days. Nothing has changed yet.",
  sent: "We've sent this change to our team to check. We'll email you within 2 working days. Nothing has changed yet.",
  failed: "We couldn't reach Kerb just now. Nothing was changed. Try again.",
} as const;

export interface ConfirmCardProps {
  card: ActionCard;
  decided?: ActionDecided;
  onDecided: (decided: ActionDecided) => void;
  /** The server call; tests pass their own */
  decide?: (
    decision: "confirm" | "cancel",
    idempotencyKey: string,
  ) => Promise<{ ok: true; data: ActionResult } | { ok: false; error: { message: string } }>;
}

async function serverDecide(actionId: string, decision: "confirm" | "cancel", key: string) {
  const { confirmKerbieActionFn } = await import("./server");
  return confirmKerbieActionFn({
    data: { input: { actionId, decision }, idempotencyKey: key },
  });
}

function PolicyLink({ card, label }: { card: ActionCard; label: string }) {
  const href = safeHref(`/account/policies/${card.reference}`);
  return href ? (
    <a className="kerbie-card__link" href={href}>
      {label}
      <span aria-hidden="true"> ↗</span>
    </a>
  ) : null;
}

function Outcome({ card, decided }: { card: ActionCard; decided: ActionDecided }) {
  switch (decided.result) {
    case "done":
      return (
        <Alert tone="success" title={decided.outcomeLine} announce>
          {decided.priceLine ? <p>{decided.priceLine}</p> : null}
          <PolicyLink card={card} label={LINKS[card.tool]} />
        </Alert>
      );
    case "already_done":
      return (
        <Alert tone="neutral" title={CARD_COPY.alreadyDone} announce>
          <PolicyLink card={card} label={LINKS[card.tool]} />
        </Alert>
      );
    case "awaiting_payment":
      return (
        <Alert tone="info" title={CARD_COPY.awaitingPayment} announce>
          <PolicyLink card={card} label="See your policy" />
        </Alert>
      );
    case "sent":
      return (
        <Alert tone="info" title={CARD_COPY.sent} announce>
          <PolicyLink card={card} label="See your policy" />
        </Alert>
      );
    case "cancelled":
      return <p className="kerbie-card__note">{CARD_COPY.cancelled}</p>;
    case "expired":
      return <p className="kerbie-card__note">{CARD_COPY.expired}</p>;
    case "not_made":
      return <p className="kerbie-card__note">{CARD_COPY.notMade}</p>;
    case "refused":
      return (
        <Alert tone="danger" title={CARD_COPY.couldnt} announce>
          {decided.message && decided.message !== CARD_COPY.couldnt ? (
            <p>{decided.message}</p>
          ) : null}
          {decided.priceLine ? <p>{decided.priceLine}.</p> : null}
          <a href={CONTACT_US}>Contact us</a>
        </Alert>
      );
  }
}

export function ConfirmCard({ card, decided, onDecided, decide }: ConfirmCardProps) {
  const key = useRef<string>(crypto.randomUUID());
  // Set before the call, so a second tap finds the buttons already gone
  const busy = useRef(false);
  const [pending, setPending] = useState<"confirm" | "cancel" | null>(null);
  const [failed, setFailed] = useState(false);

  async function tap(decision: "confirm" | "cancel") {
    if (busy.current) return;
    busy.current = true;
    setPending(decision);
    setFailed(false);
    try {
      const answer = await (decide ?? ((d, k) => serverDecide(card.actionId, d, k)))(
        decision,
        key.current,
      );
      if (!answer.ok) {
        // A tap that didn't land can be tried again with the same key (the server replays it)
        setFailed(true);
        busy.current = false;
      } else if (answer.data.result === "pay") {
        // Confirmed, and the price now needs a payment (it moved since the card): the policy
        // page's notice finishes or cancels it
        onDecided({ result: "awaiting_payment", at: Date.now() });
      } else {
        onDecided({ ...answer.data, at: Date.now() });
      }
    } catch {
      setFailed(true);
      busy.current = false;
    } finally {
      setPending(null);
    }
  }

  const done = decided !== undefined;
  return (
    <section
      className={`kerbie-card${decided?.result === "cancelled" || decided?.result === "expired" ? " kerbie-card--muted" : ""}`}
      aria-label={card.title}
    >
      <p className="kerbie-card__title">{card.title}</p>
      <p className="kerbie-card__policy">{card.policyLine}</p>
      <ul className="kerbie-card__lines">
        {card.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {!done && card.state === "waiting" && card.priceLine ? (
        <p className="kerbie-card__price">{card.priceLine}</p>
      ) : null}
      {!done && card.state === "needs_payment" && card.amountPence !== null ? (
        <Alert tone="info">
          This change costs <strong>{formatPounds(card.amountPence)}</strong> for the rest of your
          policy year.
        </Alert>
      ) : null}
      {!done && card.state === "review" ? <Alert tone="info">{CARD_COPY.review}</Alert> : null}
      {failed ? (
        <p className="kerbie-card__error" role="alert">
          {CARD_COPY.failed}
        </p>
      ) : null}

      {done ? (
        <Outcome card={card} decided={decided} />
      ) : (
        <div className="kerbie-card__actions">
          {card.state === "needs_payment" ? (
            <a
              className="kb-btn kb-btn--primary kb-btn--sm"
              href={`/account/policies/${card.reference}?kerbie=${card.actionId}`}
            >
              Continue to payment
            </a>
          ) : (
            <Button
              size="sm"
              loading={pending === "confirm"}
              loadingLabel={CARD_COPY.confirming}
              disabled={pending !== null}
              onClick={() => void tap("confirm")}
            >
              {card.state === "review" ? "Send for review" : "Confirm change"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={pending !== null}
            onClick={() => void tap("cancel")}
          >
            Cancel
          </Button>
        </div>
      )}
    </section>
  );
}
