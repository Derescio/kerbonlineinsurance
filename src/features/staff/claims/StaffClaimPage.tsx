import { useCallback, useRef, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Icon } from "#/components/display/Icon";
import { Alert } from "#/components/feedback/Alert";
import { useToast } from "#/components/feedback/Toaster";
import { Textarea } from "#/components/forms/Textarea";
import { ConfirmDialog } from "#/features/auth/two-factor/ConfirmDialog";
import { dateAtTime } from "#/features/claims/claim-page-model";
import { chipLabel, chipsFor, incidentLabel } from "#/features/claims/incident";
import { DECLINE_REASON_LABELS } from "#/features/claims/status";
import { statusBadge, type SubmittedStatus } from "#/features/claims/status-labels";
import { HOME_TIERS, TIERS } from "#/features/quote/cover";
import { formatPounds } from "#/features/rating/money";

import {
  ApproveDialog,
  DeclineDialog,
  MarkPaidDialog,
  ReassignDialog,
  ReopenDialog,
} from "./ClaimDialogs";
import { dayTime, longDay, longTime } from "./dates";
import { SettlementDialog } from "./SettlementDialog";
import type { ClaimActions, StaffClaimView, TimelineItem } from "./types";
import { useClaimWrite } from "./use-claim-write";
import "./claims-console.css";

// The staff claim page (6.10, decisions 8–20; frames 367:17138 to 367:23718). Shared UI: the route
// passes the claim and the server calls in, and re-reads the page through onChanged.

export interface StaffClaimPageProps {
  claim: StaffClaimView;
  /** An admin: reassign, and act on any held claim */
  canAssign: boolean;
  actions: ClaimActions;
  now: number;
  /** Re-reads the claim, the counts and the nav badge */
  onChanged: () => void;
}

type Open = "approve" | "decline" | "reopen" | "settlement" | "paid" | "reassign" | null;
type Failure = { message: string; fields: Record<string, string> } | null;

const OPEN_STATUSES: readonly SubmittedStatus[] = ["received", "assessing", "approved"];
const PRODUCT = { car: "Car", home: "Home" } as const;

function coverName(product: "car" | "home", level: string): string {
  const tiers: Record<string, { name: string }> = product === "car" ? TIERS : HOME_TIERS;
  return tiers[level]?.name ?? level;
}

export function StaffClaimPage({ claim, canAssign, actions, now, onChanged }: StaffClaimPageProps) {
  const toast = useToast();
  const [open, setOpenState] = useState<Open>(null);
  /** The version the open dialog was opened on: a refresh underneath it mustn't move it (final review) */
  const [openVersion, setOpenVersion] = useState(claim.version);
  const title = useRef<HTMLHeadingElement>(null);
  const setOpen = (next: Open) => {
    if (next !== null) setOpenVersion(claim.version);
    setOpenState(next);
  };
  const [failure, setFailure] = useState<Failure>(null);
  const [changed, setChanged] = useState(false);
  const [confirm, setConfirm] = useState<{ retry: () => void; description: string } | null>(null);
  const [confirmFor, setConfirmFor] = useState("");

  const confirmFresh = useCallback(
    (retry: () => void) =>
      setConfirm({
        retry,
        description: `Enter the 6-digit code from your authenticator app ${confirmFor}.`,
      }),
    [confirmFor],
  );
  const write = useClaimWrite(`claim:${claim.id}:${open ?? "page"}`, confirmFresh);

  const isOpen = OPEN_STATUSES.includes(claim.status);
  const holderGone = claim.handlerDeactivated;
  // The holder acts on their claim; an admin acts on any held claim (decision 10)
  const canAct = claim.handler !== null && (claim.isMine || canAssign) && !holderGone;
  const canReopen =
    claim.moves.includes("reopen") &&
    (holderGone ? canAssign : canAct || (claim.handler === null && canAssign));
  const v = { claimId: claim.id, version: open === null ? claim.version : openVersion };

  function close() {
    setOpen(null);
    setFailure(null);
  }
  const handlers = <T,>(onDone: (data: T) => void) => ({
    done: (data: T) => {
      close();
      onDone(data);
      onChanged();
      // The button that opened the dialog may be gone now; the claim's heading takes focus
      requestAnimationFrame(() => title.current?.focus());
    },
    changed: () => {
      close();
      setChanged(true);
    },
    refused: (error: { message: string; fields: Record<string, string> }) =>
      setFailure({ message: error.message, fields: error.fields }),
  });

  const assign = () =>
    void write.run(
      (key) => actions.assign(v, key),
      handlers(() =>
        toast({
          tone: "success",
          title: "Assigned to you.",
          message:
            claim.status === "received" ? `${claim.reference} is now being assessed.` : undefined,
        }),
      ),
    );

  const showFiles = claim.files.length > 0;
  const photos = claim.files.filter((f) => f.kind === "claim_photo");
  const documents = claim.files.filter((f) => f.kind === "claim_document");
  // The tab opens inside the click, so a popup blocker lets it through; the signed link arrives
  // after (final review)
  const openFile = async (fileId: string) => {
    const tab = window.open("", "_blank");
    try {
      const { url } = await actions.fileUrl(fileId);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      }
    } catch {
      tab?.close();
      toast({ tone: "danger", title: "We couldn’t open that file. Try again." });
    }
  };
  const badge = statusBadge(claim.status);
  const excess = claim.policy.compulsoryExcessPence + claim.policy.voluntaryExcessPence;
  const chips = chipsFor(claim.product).filter((chip) => claim.details.chips[chip]);

  return (
    <article className="claim-staff" aria-labelledby="claim-staff-title">
      <a href="/staff/claims" className="claim-staff__back">
        ← Claims
      </a>
      <h1 id="claim-staff-title" className="claims-queue__title" ref={title} tabIndex={-1}>
        {claim.reference}
      </h1>
      {changed && (
        <Alert
          tone="warning"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setChanged(false);
                onChanged();
              }}
            >
              Reload
            </Button>
          }
        >
          <p className="claim-staff__alert-text">
            This claim changed while you were looking. Reload to see it.
          </p>
        </Alert>
      )}
      <div className="claim-staff__summary">
        <Badge tone={badge.tone}>{badge.label}</Badge>
        <p className="claim-staff__lead">{`${PRODUCT[claim.product]} · ${incidentLabel(claim.product, claim.details.incidentType)}`}</p>
        <p>
          {claim.handler
            ? `Handled by ${claim.handler.name} (${claim.handler.code})`
            : "Unassigned"}
        </p>
        <p className="claims-queue__muted">{`Sent ${longTime(claim.submittedAt)}`}</p>
      </div>
      <section className="claim-staff__actions" aria-label="Claim actions">
        {claim.handler === null && isOpen && (
          <>
            <Button onClick={assign} loading={write.busy && open === null}>
              Assign to me
            </Button>
            {claim.status === "received" && (
              <p className="claims-queue__muted">Picking it up moves it to Being assessed.</p>
            )}
          </>
        )}
        {canAct && claim.moves.includes("approve") && (
          <Button onClick={() => setOpen("approve")}>Approve</Button>
        )}
        {canAct && claim.moves.includes("decline") && (
          <Button variant="secondary" onClick={() => setOpen("decline")}>
            Decline
          </Button>
        )}
        {canAct && claim.status === "approved" && !claim.settlement && (
          <Button
            onClick={() => {
              setConfirmFor("to record this settlement");
              setOpen("settlement");
            }}
          >
            Record settlement
          </Button>
        )}
        {canAct && claim.moves.includes("settle") && (
          <Button
            onClick={() => {
              setConfirmFor("to mark this payout as paid");
              setOpen("paid");
            }}
          >
            Mark as paid
          </Button>
        )}
        {canReopen && (
          <Button variant="secondary" onClick={() => setOpen("reopen")}>
            Reopen
          </Button>
        )}
      </section>

      <div className="claim-staff__grid">
        <div className="claim-staff__main">
          <section className="claim-staff__card" aria-labelledby="what-happened">
            <h2 id="what-happened" className="claim-staff__h2">
              What happened
            </h2>
            <p className="claim-staff__strong">
              {incidentLabel(claim.product, claim.details.incidentType)}
            </p>
            <p>
              {claim.details.incidentAt ? dateAtTime(claim.details.incidentAt) : null}
              {claim.details.location ? (
                <>
                  <br />
                  {claim.details.location}
                </>
              ) : null}
            </p>
            {claim.details.description && (
              <p className="claim-staff__text">{claim.details.description}</p>
            )}
            {chips.length > 0 && (
              <ul className="claim-staff__chips">
                {chips.map((chip) => (
                  <li key={chip}>{chipLabel(claim.product, chip)}</li>
                ))}
              </ul>
            )}
            <p>
              {claim.details.policeAttended
                ? `Police: reference ${claim.details.policeReference ?? "not given"}`
                : "Police: not attended"}
            </p>
          </section>

          {claim.details.thirdParties.length > 0 && (
            <section className="claim-staff__card" aria-labelledby="third-party">
              <h2 id="third-party" className="claim-staff__h2">
                Third party
              </h2>
              {claim.details.thirdParties.map((p, i) => (
                <div key={i}>
                  <p className="claim-staff__strong">{p.name ?? "Name not given"}</p>
                  <p className="claim-staff__text">
                    {[
                      [p.registration, p.insurerName].filter(Boolean).join(" · "),
                      p.policyNumber && `Policy ${p.policyNumber}`,
                      p.phone,
                    ]
                      .filter(Boolean)
                      .join("\n")}
                  </p>
                </div>
              ))}
            </section>
          )}

          {showFiles && (
            <section className="claim-staff__card" aria-labelledby="claim-files">
              <h2 id="claim-files" className="claim-staff__h2">
                Photos and documents
              </h2>
              {photos.length > 0 && (
                <>
                  <p className="claim-staff__row">
                    <span>Photos</span>
                    <span>{`${photos.length} ${photos.length === 1 ? "photo" : "photos"}`}</span>
                  </p>
                  <ul className="claim-staff__photos">
                    {photos.map((f, i) => (
                      <li key={f.id}>
                        <button
                          type="button"
                          className="claim-staff__photo"
                          onClick={() => void openFile(f.id)}
                          aria-label={`Open photo ${i + 1}`}
                        >
                          {f.thumbUrl ? (
                            <img src={f.thumbUrl} alt="" />
                          ) : (
                            <Icon name="image" size={24} />
                          )}
                        </button>
                        {f.addedOn && (
                          <span className="claims-queue__muted">{`Added ${longDay(f.addedOn).replace(/ \d{4}$/, "")}`}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {documents.length > 0 && (
                <>
                  <p className="claim-staff__row">
                    <span>Documents</span>
                    <span>{`${documents.length} ${documents.length === 1 ? "document" : "documents"}`}</span>
                  </p>
                  <ul className="claim-staff__docs">
                    {documents.map((f, i) => (
                      <li key={f.id}>
                        <button
                          type="button"
                          className="claim-staff__doc"
                          onClick={() => void openFile(f.id)}
                          aria-label={`Open document ${i + 1} (PDF)`}
                        >
                          <Icon name="file-text" size={20} />
                          <span>{`Document ${i + 1}`}</span>
                          <span className="claims-queue__muted">PDF</span>
                        </button>
                        {f.addedOn && (
                          <span className="claims-queue__muted">{`Added ${longDay(f.addedOn).replace(/ \d{4}$/, "")}`}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          <section className="claim-staff__card" aria-labelledby="timeline">
            <h2 id="timeline" className="claim-staff__h2">
              Timeline
            </h2>
            <p className="claims-queue__muted">Newest first</p>
            <ol className="claim-staff__timeline">
              {claim.timeline.map((item) => (
                <TimelineEntry key={item.id} item={item} customerName={claim.customer.name} />
              ))}
            </ol>
          </section>

          <Composer
            claim={claim}
            actions={actions}
            onSent={(title) => {
              toast({ tone: "success", title });
              onChanged();
            }}
          />
        </div>

        <aside className="claim-staff__side">
          <section className="claim-staff__card" aria-labelledby="customer-policy">
            <h2 id="customer-policy" className="claim-staff__h2">
              Customer and policy
            </h2>
            <p className="claim-staff__strong">{claim.customer.name}</p>
            <p>
              <a href={`mailto:${claim.customer.email}`}>{claim.customer.email}</a>
              {claim.customer.mobile && (
                <>
                  <br />
                  {claim.customer.mobile}
                </>
              )}
            </p>
            <p className="claim-staff__mono">{claim.policy.reference}</p>
            <p>
              {`${PRODUCT[claim.product]} · ${coverName(claim.product, claim.policy.coverLevel)}`}
              <br />
              {claim.policy.policyLine}
            </p>
            <p>{`${longDay(claim.policy.startsOn)} to ${longDay(claim.policy.endsOn)}`}</p>
            <p className="claim-staff__strong">{`Excess ${formatPounds(excess)}`}</p>
            <p className="claims-queue__muted">
              {`Compulsory ${formatPounds(claim.policy.compulsoryExcessPence)}`}
              <br />
              {`Voluntary ${formatPounds(claim.policy.voluntaryExcessPence)}`}
            </p>
          </section>

          <section className="claim-staff__card" aria-label="Handled by">
            <p className="claim-staff__strong">
              {claim.handler
                ? `Handled by ${claim.handler.name} (${claim.handler.code})`
                : "Unassigned"}
            </p>
            {canAssign && isOpen && (
              <Button variant="secondary" size="sm" onClick={() => setOpen("reassign")}>
                Reassign
              </Button>
            )}
          </section>

          {(claim.settlement || claim.status === "approved") && (
            <section className="claim-staff__card" aria-labelledby="settlement">
              <h2 id="settlement" className="claim-staff__h2">
                Settlement
              </h2>
              {claim.settlement ? (
                <>
                  <dl className="claim-staff__sums">
                    <div>
                      <dt>Approved</dt>
                      <dd>{formatPounds(claim.settlement.approvedPence)}</dd>
                    </div>
                    <div>
                      <dt>Excess</dt>
                      <dd>{`−${formatPounds(claim.settlement.excessPence)}`}</dd>
                    </div>
                    <div className="claim-staff__payout-row">
                      <dt>Payout</dt>
                      <dd>{formatPounds(claim.settlement.payoutPence)}</dd>
                    </div>
                  </dl>
                  <p>{`To ${claim.settlement.payeeName}, account ending ${claim.settlement.accountLast4}`}</p>
                  {claim.settlement.status === "paid" && claim.settlement.paidAt ? (
                    <p className="claim-staff__strong">{`Paid ${longTime(claim.settlement.paidAt)}`}</p>
                  ) : (
                    <p>{`Expected ${longDay(claim.settlement.expectedOn)}`}</p>
                  )}
                  {claim.settlement.recordedBy && (
                    <p className="claims-queue__muted">{`Recorded by ${claim.settlement.recordedBy.name}, ${dayTime(claim.settlement.recordedAt).split(",")[0]}`}</p>
                  )}
                  {canAct && claim.settlement.status === "scheduled" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setConfirmFor("to record this settlement");
                        setOpen("settlement");
                      }}
                    >
                      Edit settlement
                    </Button>
                  )}
                </>
              ) : (
                <p>No settlement yet. Record the amount and when it’ll be paid.</p>
              )}
            </section>
          )}
        </aside>
      </div>

      <ApproveDialog
        open={open === "approve"}
        claim={claim}
        busy={write.busy}
        failure={failure}
        onCancel={close}
        onConfirm={() =>
          void write.run(
            (key) => actions.move({ ...v, move: "approve" }, key),
            handlers(() => {}),
          )
        }
      />
      {open === "decline" && (
        <DeclineDialog
          open
          claim={claim}
          busy={write.busy}
          failure={failure}
          onCancel={close}
          onConfirm={(reason, explanation) =>
            void write.run(
              (key) => actions.move({ ...v, move: "decline", reason, explanation }, key),
              handlers(() => {}),
            )
          }
        />
      )}
      {open === "reopen" && (
        <ReopenDialog
          open
          claim={claim}
          busy={write.busy}
          failure={failure}
          onCancel={close}
          onConfirm={(note) =>
            void write.run(
              (key) => actions.move({ ...v, move: "reopen", note }, key),
              handlers(() => {}),
            )
          }
        />
      )}
      {open === "settlement" && (
        <SettlementDialog
          open
          claim={claim}
          now={now}
          busy={write.busy}
          failure={failure}
          onCancel={close}
          onSave={(input) =>
            void write.run(
              (key) => actions.saveSettlement({ ...v, ...input }, key),
              handlers(() => toast({ tone: "success", title: "Settlement saved." })),
            )
          }
        />
      )}
      <MarkPaidDialog
        open={open === "paid"}
        claim={claim}
        busy={write.busy}
        failure={failure}
        onCancel={close}
        onConfirm={() =>
          void write.run(
            (key) => actions.markPaid(v, key),
            handlers(() => toast({ tone: "success", title: `${claim.reference} marked as paid.` })),
          )
        }
      />
      {open === "reassign" && (
        <ReassignDialog
          open
          claim={claim}
          busy={write.busy}
          failure={failure}
          loadHandlers={actions.handlers}
          onCancel={close}
          onConfirm={(toUserId) =>
            void write.run(
              (key) => actions.reassign({ ...v, toUserId }, key),
              handlers(() => toast({ tone: "success", title: "Claim reassigned." })),
            )
          }
        />
      )}
      <ConfirmDialog
        open={confirm !== null}
        description={confirm?.description}
        onCancel={() => setConfirm(null)}
        onConfirmed={() => {
          const retry = confirm?.retry;
          setConfirm(null);
          retry?.();
        }}
      />
    </article>
  );
}

const STATUS_WORDS: Record<string, string> = {
  received: "Received",
  assessing: "Being assessed",
  approved: "Approved",
  declined: "Declined",
  settled: "Paid",
};

function eventText(item: Extract<TimelineItem, { kind: "event" }>): string {
  switch (item.type) {
    case "submitted":
      return "Claim sent by the customer";
    case "status_changed":
      return `${STATUS_WORDS[item.fromStatus ?? ""] ?? "Sent"} → ${STATUS_WORDS[item.toStatus ?? ""] ?? item.toStatus}`;
    case "file_added":
      return `Customer added 1 ${item.note === "document" ? "document" : "photo"}`;
    case "settlement_scheduled":
      return "Payout scheduled";
    case "settlement_paid":
      return "Payout paid";
    default:
      return item.note ?? "";
  }
}

function byLine(by: Extract<TimelineItem, { kind: "event" }>["by"]): string | null {
  return typeof by === "object" ? `${by.name} (${by.code})` : null;
}

function TimelineEntry({ item, customerName }: { item: TimelineItem; customerName: string }) {
  if (item.kind === "message") {
    const who =
      item.from === "customer"
        ? `${customerName} · Customer`
        : item.by
          ? `${item.by.name} (${item.by.code}) · Reply`
          : "Kerb · Reply";
    return (
      <li className="claim-staff__entry claim-staff__entry--message">
        <p className="claim-staff__strong">{who}</p>
        <p className="claim-staff__text">{item.body}</p>
        <p className="claims-queue__muted">{longTime(item.at)}</p>
      </li>
    );
  }
  const internal = item.visibility === "internal";
  const by = byLine(item.by);
  const isNoteLike = item.type === "note" || item.type === "details_checked";
  if (internal) {
    return (
      <li className="claim-staff__entry claim-staff__entry--internal">
        <p className="claim-staff__internal">
          <Icon name="lock" size={16} />
          {by ? `Internal · ${by}` : "Internal"}
        </p>
        <p className="claim-staff__text">{isNoteLike ? item.note : eventText(item)}</p>
        <p className="claims-queue__muted">{longTime(item.at)}</p>
      </li>
    );
  }
  return (
    <li className="claim-staff__entry">
      <p>{eventText(item)}</p>
      {item.reason && (
        <p className="claim-staff__internal">
          <Icon name="lock" size={16} />
          <span>Internal ·</span>
          <span className="claim-staff__reason">{DECLINE_REASON_LABELS[item.reason]}</span>
        </p>
      )}
      {item.type === "status_changed" && item.note && (
        <p className="claim-staff__text">{item.note}</p>
      )}
      {item.type === "note" && item.note && <p className="claim-staff__text">{item.note}</p>}
      <p className="claims-queue__muted">{[by, longTime(item.at)].filter(Boolean).join(" · ")}</p>
    </li>
  );
}

function Composer({
  claim,
  actions,
  onSent,
}: {
  claim: StaffClaimView;
  actions: ClaimActions;
  onSent: (title: string) => void;
}) {
  const [tab, setTab] = useState<"reply" | "note">("reply");
  const [text, setText] = useState({ reply: "", note: "" });
  const [error, setError] = useState<string | undefined>();
  const write = useClaimWrite(`claim:${claim.id}:${tab}`, () => {});
  const reply = tab === "reply";
  const value = text[tab];

  function send() {
    if (value.trim() === "") {
      setError(reply ? "Write a reply." : "Write a note.");
      return;
    }
    setError(undefined);
    void write.run<unknown>(
      (key) =>
        reply
          ? actions.reply({ claimId: claim.id, body: value.trim() }, key)
          : actions.note({ claimId: claim.id, note: value.trim() }, key),
      {
        done: () => {
          setText((t) => ({ ...t, [tab]: "" }));
          onSent(reply ? "Reply sent." : "Note added.");
        },
        changed: () => {},
        refused: (e) => setError(e.message),
      },
    );
  }

  return (
    <section
      className={`claim-staff__card claim-staff__composer${reply ? "" : " claim-staff__composer--internal"}`}
      aria-label="Write to the claim"
    >
      <div role="group" className="claim-staff__tabs" aria-label="Who sees it">
        <button
          type="button"
          aria-pressed={reply}
          className="claim-staff__tab"
          onClick={() => {
            setTab("reply");
            setError(undefined);
          }}
        >
          Reply to customer
        </button>
        <button
          type="button"
          aria-pressed={!reply}
          className="claim-staff__tab"
          onClick={() => {
            setTab("note");
            setError(undefined);
          }}
        >
          Internal note
        </button>
      </div>
      <Textarea
        label={reply ? `Reply to ${claim.customer.firstName}` : "Internal note"}
        placeholder={
          reply ? `Write a reply to ${claim.customer.firstName}…` : "Write a note for staff…"
        }
        hint={
          reply
            ? `${claim.customer.firstName} sees this in their claim and gets a notification.`
            : "Only staff see this."
        }
        maxLength={reply ? 2000 : 1000}
        rows={4}
        value={value}
        onChange={(e) => setText((t) => ({ ...t, [tab]: e.target.value }))}
        error={error}
      />
      <div>
        <Button onClick={send} loading={write.busy}>
          {reply ? "Send reply" : "Add note"}
        </Button>
      </div>
    </section>
  );
}
