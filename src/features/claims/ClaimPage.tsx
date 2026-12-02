import { useEffect, type ReactNode } from "react";

import { Badge } from "#/components/display/Badge";
import { Icon } from "#/components/display/Icon";
import type { ClaimPageView } from "#/server/data/claims";

import { ClaimActivity } from "./ClaimActivity";
import { ClaimDetailsCard } from "./ClaimDetailsCard";
import { ClaimTracker } from "./ClaimTracker";
import { claimTitle, dateAtTime } from "./claim-page-model";
import { SettlementCard } from "./SettlementCard";
import { CLAIM_STATUS_LABELS } from "./status-labels";

// A sent claim's page (6.6; Figma 304:4975–304:5035). Two columns on wide screens: the activity,
// messages, files and details on the left, the progress and settlement on the right. On a phone the
// progress comes first. The messages and files sections are slots, filled by the route.

export interface ClaimPageProps {
  claim: ClaimPageView;
  /** When the page's data was read (taken before the read): what "seen" reaches up to */
  now: Date;
  /** Marks the claim's staff messages and notifications read, up to `now` (decision 10) */
  markSeen: (upTo: Date) => Promise<unknown>;
  messages?: ReactNode;
  files?: ReactNode;
}

export function ClaimPage({ claim, now, markSeen, messages, files }: ClaimPageProps) {
  const badge = CLAIM_STATUS_LABELS[claim.status];
  const at = now.getTime();

  // Once per read: the first load, and each refresh that brings newer data (decision 10)
  useEffect(() => {
    void markSeen(new Date(at)).catch(() => undefined);
  }, [at, markSeen]);

  return (
    <div className="claims claim">
      <a href="/account/claims" className="claim__back">
        <Icon name="arrow-left" size={16} />
        Your claims
      </a>
      <header className="claims__head">
        <p className="claims__eyebrow">Claim {claim.reference}</p>
        <h1 className="account__title">{claimTitle(claim.status)}</h1>
        <p className="claims__lede">{claim.policyLine}</p>
        <p className="claim__small">Last updated {dateAtTime(claim.lastUpdatedAt)}</p>
        <Badge tone={badge.tone} className="claim__badge">
          {badge.label}
        </Badge>
      </header>
      <div className="claim__grid">
        <div className="claim__aside">
          <ClaimTracker
            status={claim.status}
            events={claim.events}
            handlerName={claim.handlerName}
            settlement={claim.settlement}
          />
          {claim.settlement ? <SettlementCard settlement={claim.settlement} /> : null}
        </div>
        <div className="claim__main">
          <ClaimActivity
            events={claim.events}
            messages={claim.messages}
            settlement={claim.settlement}
          />
          {messages}
          {files}
          <ClaimDetailsCard
            product={claim.product}
            details={claim.details}
            excessPence={claim.excessPence}
          />
        </div>
      </div>
    </div>
  );
}
