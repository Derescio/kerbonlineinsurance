import { useState } from "react";

import { Card } from "#/components/display/Card";
import type { ClaimEventView, MessageView, SettlementView } from "#/server/data/claims";

import { activityLines, dateAtTime, longDate } from "./claim-page-model";

// "Activity" (6.6, decision 5; Figma 304:4987): everything the customer can see, newest first. The
// first five show; "Show all activity" opens the rest in place.

const FIRST = 5;

export function ClaimActivity(props: {
  events: ClaimEventView[];
  messages: MessageView[];
  settlement: SettlementView | null;
}) {
  const [all, setAll] = useState(false);
  const lines = activityLines(props);
  const shown = all ? lines : lines.slice(0, FIRST);
  return (
    <Card as="section" variant="outline" aria-labelledby="claim-activity" className="claim__card">
      <h2 id="claim-activity" className="claims__h3 claim__card-title">
        Activity
      </h2>
      <ul className="claim__activity">
        {shown.map((line) => (
          <li key={line.key}>
            <span className="claim__activity-text">{line.text}</span>
            <span className="claim__activity-when">
              {line.showTime ? dateAtTime(line.at) : longDate(line.at)}
            </span>
          </li>
        ))}
      </ul>
      {!all && lines.length > FIRST ? (
        <button type="button" className="claim__link-button" onClick={() => setAll(true)}>
          Show all activity
        </button>
      ) : null}
    </Card>
  );
}
