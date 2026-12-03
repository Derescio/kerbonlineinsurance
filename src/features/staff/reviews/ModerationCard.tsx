import { useEffect, useId, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Tag } from "#/components/display/Tag";
import { Alert } from "#/components/feedback/Alert";
import { clockTime, longDate } from "#/features/claims/claim-page-model";
import { RATING_WORDS, reasonLabel, REVIEW_TAG_LABELS } from "#/features/reviews/schema";
import { StarsShown } from "#/features/reviews/StarsShown";
import { useIdempotencyKey, writeOutcome } from "#/lib/writes";
import type { Product, ReviewRejectReason } from "#/server/db/schema/values";

import { REVIEW_CHANGED, type ModerationReview, type QueueActions } from "../types";
import { PhotoDialog } from "./PhotoDialog";
import { ReasonDialog } from "./ReasonDialog";

// One review in the queue (6.8, decisions 4 and 5; frames 338:11040, 338:11504, 338:11662 and
// 338:11807). Everything the customer wrote is shown as plain text.

const BADGES = {
  pending: { tone: "warning", label: "Waiting for checks" },
  published: { tone: "success", label: "Published" },
  rejected: { tone: "danger", label: "Not published" },
} as const;

const PRODUCTS: Record<Product, string> = {
  car: "Car insurance",
  home: "Home insurance",
  business: "Business insurance",
};

const at = (d: Date) => `${longDate(d)}, ${clockTime(d)}`;

/** "Sent …", and on a Waiting card " · Edited …" when the customer changed it since */
export function sentLine(review: ModerationReview): string {
  const sent = `Sent ${at(review.createdAt)}`;
  const edited =
    review.status === "pending" && review.updatedAt.getTime() > review.createdAt.getTime();
  return edited ? `${sent} · Edited ${at(review.updatedAt)}` : sent;
}

type Notice = { kind: "changed" } | { kind: "error"; message: string } | null;

export function ModerationCard({
  review,
  actions,
  onDecided,
  onReload,
  onPublished,
}: {
  review: ModerationReview;
  actions: QueueActions;
  /** The card leaves the list */
  onDecided: (reviewId: string) => void;
  onReload: () => void;
  onPublished: () => void;
}) {
  const titleId = useId();
  const approveKey = useIdempotencyKey(`review.approve:${review.id}`);
  const rejectKey = useIdempotencyKey(`review.reject:${review.id}`);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<"reject" | "takedown" | null>(null);
  const [photo, setPhoto] = useState<number | null>(null);

  // A reloaded review is a fresh start: the changed alert goes and the buttons come back
  useEffect(() => setNotice(null), [review]);

  const seen = {
    reviewId: review.id,
    seenUpdatedAt: review.updatedAt.toISOString(),
    seenPhotoIds: review.photos.map((p) => p.id),
  };

  /** Runs one decision and says how it went */
  async function run(
    kind: "approve" | "reject",
    send: () => ReturnType<QueueActions["approve"]>,
  ): Promise<"decided" | "changed" | "failed"> {
    const key = kind === "approve" ? approveKey : rejectKey;
    setBusy(kind);
    setNotice(null);
    try {
      const result = await send();
      if (result.ok) {
        key.rotate();
        onDecided(review.id);
        return "decided";
      }
      if (result.error.message === REVIEW_CHANGED) {
        key.rotate();
        setNotice({ kind: "changed" });
        return "changed";
      }
      setNotice({ kind: "error", message: result.error.message });
      return "failed";
    } catch (error) {
      const outcome = writeOutcome(error);
      if (outcome.kind === "sign_in") {
        window.location.assign("/login?redirect=%2Fadmin%2Freviews");
        return "failed";
      }
      if (outcome.rotateKey) key.rotate();
      setNotice({ kind: "error", message: outcome.message });
      return "failed";
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if ((await run("approve", () => actions.approve(seen, approveKey.key))) === "decided") {
      onPublished();
    }
  }

  async function reject(reason: ReviewRejectReason) {
    const from = review.status === "published" ? "published" : "pending";
    const outcome = await run("reject", () =>
      actions.reject({ ...seen, from, reason }, rejectKey.key),
    );
    if (outcome !== "failed") setDialog(null);
  }

  const badge = BADGES[review.status];
  const reason = reasonLabel(review.reason);
  const word = RATING_WORDS[review.rating as 1 | 2 | 3 | 4 | 5];

  return (
    <article className="review-mod" aria-labelledby={titleId}>
      <div className="review-mod__top">
        <span className="review-mod__rating">
          <StarsShown rating={review.rating} />
          <span>{word}</span>
        </span>
        <Badge tone={badge.tone} dot>
          {badge.label}
        </Badge>
      </div>
      {review.tags.length > 0 && (
        <ul className="review-mod__tags" aria-label="Tags">
          {review.tags.map((tag) => (
            <li key={tag}>
              <Tag>{REVIEW_TAG_LABELS[tag]}</Tag>
            </li>
          ))}
        </ul>
      )}
      <h2 className="review-mod__title" id={titleId} tabIndex={-1} data-review-heading={review.id}>
        {review.title}
      </h2>
      <p className="review-mod__body">{review.body}</p>
      {review.photos.length > 0 && (
        <ul className="review-mod__photos" aria-label="Photos">
          {review.photos.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                className="review-mod__thumb"
                aria-label={`Open photo ${i + 1} of ${review.photos.length}`}
                onClick={() => setPhoto(i)}
              >
                {p.thumbUrl ? <img src={p.thumbUrl} alt="" /> : <span>Photo {i + 1}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="review-mod__meta">
        {review.shownAs} · {PRODUCTS[review.product]} · {review.reference}
      </p>
      <p className="review-mod__meta">{sentLine(review)}</p>
      {review.status === "published" && review.publishedAt && (
        <p className="review-mod__meta">Published {longDate(review.publishedAt)}</p>
      )}
      {review.status === "rejected" && (
        <>
          {reason && <p className="review-mod__meta">{reason}</p>}
          {review.moderatedAt && (
            <p className="review-mod__meta">Rejected {longDate(review.moderatedAt)}</p>
          )}
        </>
      )}

      {notice?.kind === "changed" && (
        <Alert
          tone="danger"
          announce
          action={
            <Button size="sm" variant="secondary" onClick={onReload}>
              Reload
            </Button>
          }
        >
          {REVIEW_CHANGED}
        </Alert>
      )}
      {notice?.kind === "error" && dialog === null && (
        <Alert tone="danger" announce>
          {notice.message}
        </Alert>
      )}

      {notice?.kind !== "changed" && (
        <div className="review-mod__actions">
          {review.status !== "published" && (
            <Button onClick={approve} loading={busy === "approve"} disabled={busy !== null}>
              Approve
            </Button>
          )}
          {review.status === "pending" && (
            <Button
              variant="secondary"
              onClick={() => setDialog("reject")}
              disabled={busy !== null}
            >
              Reject
            </Button>
          )}
          {review.status === "published" && (
            <Button
              variant="secondary"
              onClick={() => setDialog("takedown")}
              disabled={busy !== null}
            >
              Take down
            </Button>
          )}
        </div>
      )}

      <ReasonDialog
        open={dialog !== null}
        mode={dialog ?? "reject"}
        busy={busy === "reject"}
        failure={notice?.kind === "error" ? notice.message : null}
        onCancel={() => {
          setDialog(null);
          setNotice(null);
        }}
        onConfirm={reject}
      />
      <PhotoDialog
        photoIds={review.photos.map((p) => p.id)}
        index={photo}
        onIndex={setPhoto}
        onClose={() => setPhoto(null)}
        photoUrl={actions.photoUrl}
      />
    </article>
  );
}
