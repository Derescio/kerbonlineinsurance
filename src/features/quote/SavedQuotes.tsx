import { Link, useNavigate } from "@tanstack/react-router";

import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { formatPounds } from "#/features/rating/money";
import type { AccountCustomer } from "#/server/data/multi-policy";
import type { QuoteItemSummary, SavedQuoteCard, SavedQuoteState } from "#/server/data/quotes";

import { seedFromAccount, startFresh } from "./journey-store";

import { tierName } from "./labels";
import { StepHeading } from "./step-kit";

// Your saved quotes (5.6, decision 10; Figma 270:3759): the customer's own quotes, newest first. A
// ready quote goes on to Confirm and pay, a referred one waits for review, a bought one shows its
// policy and an expired one offers a new quote. One a handler declined stays, with the reason and
// its history (6.11, decision 14; Figma 370:28683). The prices are the saved rows'. One
// product leads with its kind and puts the price beside it; a bundle shows a panel per product
// and puts the price in its footer.

const BADGES: Record<
  SavedQuoteState,
  { tone: "success" | "warning" | "info" | "neutral" | "danger"; text: string }
> = {
  ready: { tone: "success", text: "Ready to buy" },
  review: { tone: "warning", text: "Under review" },
  bought: { tone: "info", text: "Bought" },
  covered: { tone: "neutral", text: "Already covered" },
  expired: { tone: "neutral", text: "Expired" },
  declined: { tone: "danger", text: "Declined" },
};

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayMonth = (iso: string) => DAY_MONTH.format(new Date(`${iso}T12:00:00Z`));

/** "Saved 7 Dec · valid until 6 Jan", or "Saved 7 Dec" once it can't be bought (6.1c, decision 7) */
function datesLine(card: SavedQuoteCard): string {
  const saved = `Saved ${dayMonth(card.savedOn)}`;
  return card.validUntilOn ? `${saved} · valid until ${dayMonth(card.validUntilOn)}` : saved;
}

/** "Referred 3 Dec · Reviewed 5 Dec · Approved" (6.11, decision 14) */
function historyLine(history: NonNullable<SavedQuoteCard["history"]>): string {
  const outcome = history.outcome === "approved" ? "Approved" : "Declined";
  return `Referred ${dayMonth(history.referredOn)} · Reviewed ${dayMonth(history.reviewedOn)} · ${outcome}`;
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

const PRODUCT = {
  car: { icon: "car", kind: "Car insurance", short: "Car" },
  home: { icon: "house", kind: "Home insurance", short: "Home" },
} as const;

const LINK = "kb-btn kb-btn--primary kb-btn--lg";

export function SavedQuotes({
  owner,
  cards,
  customer = null,
}: {
  owner: { firstName: string; lastName: string };
  cards: SavedQuoteCard[];
  /** The account's record, which seeds a new quote (6.1c, decision 12) */
  customer?: AccountCustomer | null;
}) {
  const name = `${owner.firstName} ${owner.lastName}`.trim();
  const navigate = useNavigate();
  // A fresh start for both products, so no old quote's answers carry on (6.1c, decisions 10 and 12)
  const newQuote = () => {
    if (customer) startFresh(seedFromAccount(customer));
    void navigate({ to: "/quote", search: customer ? { postcode: customer.postcode } : {} });
  };
  return (
    <div className="quote-page quote-saved">
      <div className="quote-saved__top">
        <StepHeading
          overline={name ? `Saved quotes · ${name}` : "Saved quotes"}
          title="My quotes"
          intro="Pick up a quote or find your purchased cover."
        />
        <button type="button" className="kb-btn kb-btn--secondary kb-btn--md" onClick={newQuote}>
          Get a new quote
        </button>
      </div>
      {cards.length === 0 ? (
        <Card padding="lg" as="section" aria-label="No saved quotes" className="quote-saved__empty">
          <p className="quote-saved__subtitle">You don’t have any saved quotes yet.</p>
          <div>
            <Link to="/quote" className={LINK}>
              Get a quote
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <CardList cards={cards.filter((c) => c.state !== "bought")} />
          {/* Bought quotes under their own heading, below the rest (6.1c, decision 9) */}
          {cards.some((c) => c.state === "bought") ? (
            <section className="quote-saved__group" aria-labelledby="quote-saved-bought">
              <h2 id="quote-saved-bought" className="quote-saved__group-title">
                Bought
              </h2>
              <CardList cards={cards.filter((c) => c.state === "bought")} level={3} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Heading levels: a card's title, and a bundle's panels one below it */
type Level = 2 | 3;

function CardList({ cards, level = 2 }: { cards: SavedQuoteCard[]; level?: Level }) {
  if (cards.length === 0) return null;
  return (
    <ul className="quote-saved__list">
      {cards.map((card) => (
        <li key={card.quoteId}>
          <QuoteCard card={card} level={level} />
        </li>
      ))}
    </ul>
  );
}

function QuoteCard({ card, level }: { card: SavedQuoteCard; level: Level }) {
  // Under "Bought" a card sits a level below that heading (preview check)
  const Title = level === 2 ? "h2" : "h3";
  // A bundle shows a panel per product (5.7b, decision 8)
  const bundle = card.items.length > 1;
  const item = card.items[0]!;
  const badge = BADGES[card.state];
  const reference = (
    <>
      <p className="quote-saved__ref">Quote {card.reference}</p>
      <p className="quote-saved__dates">{datesLine(card)}</p>
    </>
  );
  return (
    <Card
      padding="lg"
      as="article"
      className="quote-saved__card"
      aria-label={`Quote ${card.reference}`}
    >
      <div className="quote-saved__head">
        {bundle ? (
          <div className="quote-saved__identity">
            <Title className="quote-saved__title">Car + home bundle</Title>
            {reference}
          </div>
        ) : (
          <div className="quote-saved__product">
            <span className="quote-saved__tile">
              <Icon name={PRODUCT[item.product].icon} size={24} />
            </span>
            <p className="quote-saved__overline">{PRODUCT[item.product].kind}</p>
          </div>
        )}
        <Badge tone={badge.tone} dot>
          {badge.text}
        </Badge>
      </div>
      {bundle ? (
        <>
          <ul className="quote-saved__panels">
            {card.items.map((i) => (
              <li key={i.product}>
                <ItemPanel item={i} level={level} />
              </li>
            ))}
          </ul>
          <hr className="quote-saved__divider" />
        </>
      ) : (
        <div className="quote-saved__main">
          <div className="quote-saved__identity">
            <Title className="quote-saved__title">{itemName(item)}</Title>
            {itemMeta(item) ? <p className="quote-saved__meta">{itemMeta(item)}</p> : null}
            {reference}
          </div>
          {card.state === "ready" ? <Price card={card} /> : null}
        </div>
      )}
      <Footer card={card} bundle={bundle} />
      {card.history ? <p className="quote-saved__history">{historyLine(card.history)}</p> : null}
    </Card>
  );
}

function itemName(item: QuoteItemSummary): string {
  if (item.car) return `${item.car.make} ${item.car.model} ${item.car.variant}`.trim();
  return item.home?.addressLine1 ?? "";
}

/** "VW21 GOL · Comprehensive", or the town for a home; parts that are missing are left out */
function itemMeta(item: QuoteItemSummary): string {
  const where = item.car ? item.car.registration : item.home?.town;
  return [where, item.coverLevel ? tierName(item.coverLevel) : null].filter(Boolean).join(" · ");
}

/** One product of a bundle: the car by make and model over its variant, the home by address */
function ItemPanel({ item, level }: { item: QuoteItemSummary; level: Level }) {
  const Sub = level === 2 ? "h3" : "h4";
  // The plate, when there is one, tells two identical cars apart (6.1c, decision 8)
  const [title, sub] = item.car
    ? [
        [`${item.car.make} ${item.car.model}`, item.car.registration].filter(Boolean).join(" · "),
        item.car.variant,
      ]
    : [item.home?.addressLine1 ?? "", item.home?.town ?? ""];
  return (
    <div className="quote-saved__panel">
      <div className="quote-saved__panel-label">
        <Icon name={PRODUCT[item.product].icon} size={24} />
        <p className="quote-saved__overline">{PRODUCT[item.product].short}</p>
      </div>
      <div className="quote-saved__panel-text">
        <Sub className="quote-saved__subtitle">{title}</Sub>
        {sub ? <p className="quote-saved__meta">{sub}</p> : null}
        {item.declinedReason ? (
          <p className="quote-saved__declined">
            {sentence(
              `Declined: ${item.declinedReason.charAt(0).toLowerCase()}${item.declinedReason.slice(1)}`,
            )}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Price({ card }: { card: SavedQuoteCard }) {
  if (card.annualTotalPence === null) return null;
  return (
    <div className="quote-saved__price">
      <p className="quote-saved__annual">
        <span className="quote-saved__amount">{formatPounds(card.annualTotalPence)}</span> a year
      </p>
      {card.monthlyPaymentPence !== null ? (
        <p className="quote-saved__small">
          Or 12 payments of {formatPounds(card.monthlyPaymentPence)}
        </p>
      ) : null}
      <p className="quote-saved__caption">Includes Insurance Premium Tax</p>
    </div>
  );
}

function Footer({ card, bundle }: { card: SavedQuoteCard; bundle: boolean }) {
  switch (card.state) {
    case "ready":
      return (
        <div className="quote-saved__foot">
          <div className="quote-saved__foot-text">
            {bundle ? <Price card={card} /> : null}
            <p className="quote-saved__note">
              Price saved for 30 days from issue, provided your details stay the same.
            </p>
          </div>
          <Link to="/quote/pay/$quoteId" params={{ quoteId: card.quoteId }} className={LINK}>
            <span>Continue quote</span>
            <Icon name="arrow-right" size={18} />
          </Link>
        </div>
      );
    case "review":
      return (
        <div className="quote-saved__foot">
          <p className="quote-saved__note">
            We need to check a couple of things before we can offer cover.
          </p>
        </div>
      );
    case "bought":
      return (
        <div className="quote-saved__foot">
          <div className="quote-saved__foot-text">
            <p className="quote-saved__small">
              {card.policyReferences.length > 1 ? "Your policies" : "Your policy"}
            </p>
            <p className="quote-saved__policies">{card.policyReferences.join(" and ")}</p>
          </div>
          <Link to="/account" className={LINK}>
            <span>Go to my account</span>
            <Icon name="arrow-right" size={18} />
          </Link>
        </div>
      );
    case "covered":
      return (
        <div className="quote-saved__foot">
          <p className="quote-saved__note">
            You already have cover for this ({card.covered?.policyReferences.join(" and ")}).
          </p>
          <Link to="/account" className={LINK}>
            <span>Go to my account</span>
            <Icon name="arrow-right" size={18} />
          </Link>
        </div>
      );
    case "declined":
      return (
        <div className="quote-saved__foot">
          <p className="quote-saved__note">
            {sentence(
              (!bundle && card.items[0]!.declinedReason) || "We can’t offer cover for this quote",
            )}
          </p>
        </div>
      );
    case "expired":
      return (
        <div className="quote-saved__foot">
          <p className="quote-saved__note">
            This quote’s saved-price period has ended. Get a new quote with your current details.
          </p>
          <Link
            to="/quote"
            search={{ type: card.items[0]!.product, postcode: card.postcode }}
            className={LINK}
          >
            <span>Start a new quote</span>
            <Icon name="arrow-right" size={18} />
          </Link>
        </div>
      );
    default: {
      const unhandled: never = card.state;
      return unhandled;
    }
  }
}
