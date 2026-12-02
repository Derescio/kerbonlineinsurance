import { useId, useState } from "react";

import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { wholePounds } from "#/features/account/policy-labels";
import type { ClaimDetailsView } from "#/server/data/claims";

import { dateAtTime } from "./claim-page-model";
import { chipLabel, chipsFor, incidentLabel, type ClaimProduct } from "./incident";

// "Your claim details" (6.6, decision 12; Figma 306:6586): what the customer declared, read-only and
// collapsed until asked for.

export function ClaimDetailsCard({
  product,
  details,
  excessPence,
}: {
  product: ClaimProduct;
  details: ClaimDetailsView;
  excessPence: number;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const chips = chipsFor(product).filter((chip) => details.chips[chip]);
  return (
    <Card as="section" variant="outline" aria-labelledby="claim-details" className="claim__card">
      <h2 id="claim-details" className="claims__h3 claim__card-title">
        Your claim details
      </h2>
      <button
        type="button"
        className="claim__link-button claim__toggle"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Hide details" : "Show details"}
        <Icon name="chevron-down" size={16} />
      </button>
      <p className="claim__small">To change these, send a message to your handler.</p>
      {open ? (
        <div id={panel} className="claim__details">
          <p className="claim__details-type">{incidentLabel(product, details.incidentType)}</p>
          <p className="claim__details-where">
            {details.incidentAt ? <span>{dateAtTime(details.incidentAt)}</span> : null}
            {details.location ? <span>{details.location}</span> : null}
          </p>
          {details.description ? <p className="claims__statement">{details.description}</p> : null}
          {chips.length > 0 ? (
            <ul className="claim__chips">
              {chips.map((chip) => (
                <li key={chip}>{chipLabel(product, chip)}</li>
              ))}
            </ul>
          ) : null}
          <ul className="claims__plain-list">
            <li>
              {details.policeAttended
                ? `Police reference: ${details.policeReference ?? "Reported, no reference"}`
                : "Police notified: No"}
            </li>
            {details.thirdParties.map((p, i) => (
              <li key={i}>
                {[p.name ?? "Another person", product === "car" ? p.registration : null]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
            <li>Your excess: {wholePounds(excessPence)}</li>
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
