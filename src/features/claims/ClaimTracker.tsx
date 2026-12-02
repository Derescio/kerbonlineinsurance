import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import type { ClaimEventView, SettlementView } from "#/server/data/claims";

import {
  dateAtTime,
  declineNoteOf,
  trackerLine,
  trackerStages,
  type TrackerStage,
} from "./claim-page-model";
import type { SubmittedStatus } from "./status-labels";

// "Claim progress" (6.6, decision 4; Figma 304:4987): four stages, ticked with when they happened,
// then the line that says what's happening now. A declined claim stops at Decision.

export function ClaimTracker({
  status,
  events,
  handlerName,
  settlement,
}: {
  status: SubmittedStatus;
  events: ClaimEventView[];
  handlerName: string | null;
  settlement: SettlementView | null;
}) {
  const stages = trackerStages({ status, events });
  const line = trackerLine({ status, handlerName, settlement, declineNote: declineNoteOf(events) });
  return (
    <Card as="section" variant="outline" aria-labelledby="claim-progress" className="claim__card">
      <h2 id="claim-progress" className="claims__h3 claim__card-title">
        Claim progress
      </h2>
      <ol className="claim__stages">
        {stages.map((stage) => (
          <Stage key={stage.key} stage={stage} />
        ))}
      </ol>
      <div className="claim__now">
        {line.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
    </Card>
  );
}

function Stage({ stage }: { stage: TrackerStage }) {
  return (
    <li
      className={`claim__stage claim__stage--${stage.state}`}
      aria-current={stage.state === "current" ? "step" : undefined}
    >
      <span className="claim__stage-mark" aria-hidden="true">
        {stage.state === "done" ? <Icon name="check" size={14} /> : null}
      </span>
      <span className="claim__stage-text">
        <strong>{stage.label}</strong>
        {stage.state === "current" ? null : (
          <span className="kb-sr-only">
            {stage.state === "done" ? "Completed" : "Not reached yet"}
          </span>
        )}
        {stage.at ? <span className="claim__stage-meta">{dateAtTime(stage.at)}</span> : null}
        {stage.detail ? <span className="claim__stage-meta">{stage.detail}</span> : null}
      </span>
    </li>
  );
}
