import { Icon } from "#/components/display/Icon";
import { StarsShown } from "#/features/reviews/StarsShown";

import { ConfirmCard } from "./ConfirmCard";
import type { ActionDecided, KerbieDataPart, SourceChip } from "./display";
import { chipsFor } from "./panel-model";
import { safeHref } from "./reply-links";

// What Kerbie's tools show under a reply (7.4, decision 13; Figma 399:26717, 399:26718, 399:26720).
// Built from the server's display DTOs, never from the model's text: the links are code's, and a
// review quote is the customer's words in plain text, styled so it can't be mistaken for Kerbie's.

const PRODUCT = { car: "Car insurance", home: "Home insurance" } as const;

function Chip({ chip }: { chip: SourceChip }) {
  const href = safeHref(chip.href);
  if (!href) return null;
  return (
    <a className="kerbie-source" href={href}>
      {chip.label}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

export function DisplayParts({
  parts,
  replyText,
  done,
  onDecided = () => {},
}: {
  parts: KerbieDataPart[];
  replyText: string;
  /** The reply has finished: chips wait for it, so none sits under a half-written answer */
  done: boolean;
  /** A confirm card was tapped (7.5): the panel keeps the result in the thread */
  onDecided?: (actionId: string, decided: ActionDecided) => void;
}) {
  const blocks = parts.flatMap(({ display, decided }, index) => {
    if (display?.kind === "action") {
      return [
        <ConfirmCard
          key={display.actionId}
          card={display}
          decided={decided}
          onDecided={(result) => onDecided(display.actionId, result)}
        />,
      ];
    }
    if (display?.kind === "documents") {
      return [
        <div key={`d${index}`} className="kerbie-docs">
          {display.groups.map((group) => (
            <div key={group.title} className="kerbie-docs__group">
              {display.groups.length > 1 ? (
                <p className="kerbie-docs__title">{group.title}</p>
              ) : null}
              <ul className="kerbie-docs__list">
                {group.rows.map((row) => {
                  const href = safeHref(row.href);
                  return href ? (
                    <li key={row.href}>
                      <a className="kerbie-docs__row" href={href} download={row.filename}>
                        <Icon name="file-text" size={20} className="kerbie-docs__icon" />
                        <span className="kerbie-docs__main">
                          <span className="kerbie-docs__name">{row.title}</span>
                          <span className="kerbie-docs__meta">{row.meta}</span>
                        </span>
                      </a>
                    </li>
                  ) : null;
                })}
              </ul>
            </div>
          ))}
        </div>,
      ];
    }
    if (display?.kind === "reviews") {
      const link = safeHref(display.link.href);
      return [
        <div key={`r${index}`} className="kerbie-quotes">
          {display.quotes.map((quote) => (
            <figure key={`${quote.shownAs}${quote.text}`} className="kerbie-quote">
              <StarsShown rating={quote.stars} size={14} />
              <blockquote className="kerbie-quote__text">{quote.text}</blockquote>
              <figcaption className="kerbie-quote__who">
                {quote.shownAs} · {PRODUCT[quote.product]}
              </figcaption>
            </figure>
          ))}
          {link ? <a href={link}>{display.link.label}</a> : null}
        </div>,
      ];
    }
    return [];
  });
  const chips = done ? chipsFor(parts, replyText) : [];
  if (blocks.length === 0 && chips.length === 0) return null;
  return (
    <>
      {blocks}
      {chips.length > 0 ? (
        <div className="kerbie-sources">
          {chips.map((chip) => (
            <Chip key={chip.href} chip={chip} />
          ))}
        </div>
      ) : null}
    </>
  );
}
