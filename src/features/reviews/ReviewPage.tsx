import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "#/components/actions/Button";
import { Badge } from "#/components/display/Badge";
import { Card } from "#/components/display/Card";
import { Icon } from "#/components/display/Icon";
import { Alert } from "#/components/feedback/Alert";
import { Input } from "#/components/forms/Input";
import { Textarea } from "#/components/forms/Textarea";
import { longDay } from "#/features/account/overview-model";
import { useHydrated } from "#/features/auth/form";
import { Turnstile } from "#/features/auth/Turnstile";
import type { WriteResult } from "#/lib/validation";
import { focusFirstError } from "#/lib/validation";
import { useIdempotencyKey, writeOutcome } from "#/lib/writes";
import type { ReviewPage as ReviewPageData } from "#/server/data/reviews";
import type { ReviewTag } from "#/server/db/schema/values";

import { reviewStatusLine } from "./review-model";
import { ALREADY_REVIEWED, BODY_MAX, REVIEW_LIMITED, reviewFields } from "./schema";
import { ReviewPhotos } from "./ReviewPhotos";
import { StarRating } from "./StarRating";
import { TagPicker } from "./TagPicker";
import { titleIdeas } from "./title-ideas";
import { TitleIdeas } from "./TitleIdeas";
import { ReviewThanks } from "./ReviewThanks";
import { useReviewPhotos, type PhotoDeps } from "./use-review-photos";

import "./reviews.css";

// Writing or editing a review of one policy (6.7, decisions 2, 3, 5, 7 and 8; Figma
// 319:10662–319:10714). Every save is pending. Photos (Task 6) go up after the review saves, so
// the form hands them the review's id; a photo that fails leaves the review saved and the form
// open to try again.

export type SaveResult = WriteResult<{ reviewId: string }> | { ok: false; limited: true };

export interface ReviewSubmission {
  reference: string;
  rating: number;
  tags: ReviewTag[];
  title: string;
  body: string;
  turnstileToken: string;
}

export type SaveReview = (
  kind: "submit" | "update",
  envelope: { input: ReviewSubmission; idempotencyKey: string },
) => Promise<SaveResult>;

export type { PhotoDeps } from "./use-review-photos";

type FieldName = "rating" | "title" | "body" | "turnstileToken";
type Errors = Partial<Record<FieldName, string>>;

const ROBOT_CHECK_PENDING = "Wait for the check above to finish, then try again.";
const SOMETHING_WRONG = "Something went wrong. Please try again.";
const SUMMARY_ORDER: FieldName[] = ["rating", "title", "body"];

const productName = (product: "car" | "home") => (product === "car" ? "Car" : "Home");

function photoFailureLine(failed: number) {
  return failed === 1
    ? "Your review is saved. 1 photo didn’t upload."
    : `Your review is saved. ${failed} photos didn’t upload.`;
}

export function ReviewPage({
  page,
  save,
  onStale,
  onSignedOut,
  photoDeps,
}: {
  page: ReviewPageData;
  save: SaveReview;
  /** The page's data is out of date (another tab already sent a review): read it again */
  onStale: () => void;
  onSignedOut?: () => void;
  /** Uploads and removals for the review's photos, run once the review has saved */
  photoDeps: PhotoDeps;
}) {
  const { policy, review } = page;
  const hydrated = useHydrated();
  const { key, rotate } = useIdempotencyKey(`review:${policy.reference}`);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const [rating, setRating] = useState<number | null>(review?.rating ?? null);
  const [tags, setTags] = useState<ReviewTag[]>(review?.tags ?? []);
  const [title, setTitle] = useState(review?.title ?? "");
  // A title they typed (or saved before) hides the ideas until it's cleared (6.7b, decision 4)
  const [titleOwn, setTitleOwn] = useState(Boolean(review?.title.trim()));
  const [body, setBody] = useState(review?.body ?? "");
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [summary, setSummary] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [photoFailure, setPhotoFailure] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Once a review exists (here or from the server), the button updates it
  const [existing, setExisting] = useState(review !== null);

  const photos = useReviewPhotos(review?.photos ?? [], photoDeps);

  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);

  // "Try again" outside a save put every failed photo up (or it was removed): the review is
  // complete. During a save the submit handler decides, once all of its photos are done.
  useEffect(() => {
    if (photoFailure > 0 && !busy && photos.failedCount === 0 && !photos.busy) {
      setPhotoFailure(0);
      setDone(true);
    }
  }, [photoFailure, busy, photos.failedCount, photos.busy]);

  const status = existing && !done ? (review ? reviewStatusLine(review) : null) : null;
  const shownStatus =
    photoFailure > 0
      ? reviewStatusLine({ status: "pending", publishedAt: null, moderationReason: null })
      : status;

  function clear(field: FieldName) {
    setErrors((old) => ({ ...old, [field]: undefined }));
  }

  /** A token works once: any answer from the server needs a fresh check */
  function freshCheck() {
    setToken(null);
    setResetKey((n) => n + 1);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setMessage(null);

    const parsed = reviewFields.safeParse({ rating: rating ?? undefined, tags, title, body });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as FieldName;
        next[field] ??= issue.message;
      }
      setErrors(next);
      setSummary(SUMMARY_ORDER.flatMap((f) => (next[f] ? [next[f]!] : [])));
      focusFirstError(form.current);
      return;
    }
    setSummary([]);
    if (!token) {
      setErrors({ turnstileToken: ROBOT_CHECK_PENDING });
      return;
    }
    setErrors({});

    setBusy(true);
    try {
      const result = await save(existing ? "update" : "submit", {
        input: { reference: policy.reference, ...parsed.data, turnstileToken: token },
        idempotencyKey: key,
      });
      freshCheck();
      if (!result.ok) {
        if ("limited" in result) {
          setMessage(REVIEW_LIMITED);
        } else if (result.error.message === ALREADY_REVIEWED) {
          setMessage(ALREADY_REVIEWED);
          rotate();
          onStale();
        } else if (Object.keys(result.error.fields).length > 0) {
          setErrors(result.error.fields as Errors);
          focusFirstError(form.current);
        } else {
          setMessage(result.error.message);
        }
        return;
      }
      rotate();
      setExisting(true);
      const { failed } = await photos.flush(result.data.reviewId);
      if (failed > 0) {
        setPhotoFailure(failed);
        return;
      }
      setPhotoFailure(0);
      setDone(true);
    } catch (thrown) {
      const outcome = writeOutcome(thrown);
      if (outcome.kind === "sign_in") {
        onSignedOut?.();
        return;
      }
      if (outcome.rotateKey) rotate();
      setMessage(outcome.message ?? SOMETHING_WRONG);
    } finally {
      setBusy(false);
    }
  }

  const productLine =
    policy.status === "active"
      ? `${productName(policy.product)} insurance · Active since ${longDay(policy.startsOn)}`
      : `${productName(policy.product)} insurance · Started ${longDay(policy.startsOn)}`;

  return (
    <div className="review">
      <header className="review__head">
        <Link
          to="/account/policies/$reference"
          params={{ reference: policy.reference }}
          className="review__back"
        >
          <Icon name="arrow-left" size={16} />
          Your policy
        </Link>
        <p className="review__eyebrow">Review · {policy.reference}</p>
        <h1 ref={heading} tabIndex={-1} className="account__title review__title">
          {done ? "Thanks for your review" : `How’s your ${policy.product} insurance?`}
        </h1>
        <p className="review__lede">{policy.line}</p>
        <p className="review__small">{productLine}</p>
        {shownStatus ? (
          <div className="review__status">
            <Badge tone={shownStatus.tone} dot className="review__badge">
              {shownStatus.label}
            </Badge>
            {shownStatus.detail ? <p className="review__small">{shownStatus.detail}</p> : null}
            {review?.status === "published" && photoFailure === 0 ? (
              <p className="review__small">Saving sends it for checks again.</p>
            ) : null}
          </div>
        ) : null}
      </header>

      {done ? (
        <ReviewThanks reference={policy.reference} />
      ) : (
        <Card padding="lg" className="review__card">
          <form ref={form} method="post" noValidate onSubmit={onSubmit} className="review__form">
            {summary.length > 0 ? (
              <Alert
                tone="danger"
                announce
                title={
                  summary.length === 1
                    ? "There is 1 thing to check"
                    : `There are ${summary.length} things to check`
                }
              >
                <ul className="review__summary">
                  {summary.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            {photoFailure > 0 ? (
              <Alert tone="warning" announce title={photoFailureLine(photoFailure)}>
                Try again below. Your words and rating are saved.
              </Alert>
            ) : null}
            {message ? (
              <Alert tone="danger" announce>
                {message}
              </Alert>
            ) : null}

            <StarRating
              value={rating}
              errorId="review-rating-error"
              error={errors.rating}
              onChange={(next) => {
                setRating(next);
                clear("rating");
              }}
            />
            <TagPicker value={tags} onChange={setTags} />
            <div className="review__field">
              <Input
                label="Give it a title"
                name="title"
                value={title}
                error={errors.title}
                aria-invalid={errors.title ? true : undefined}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleOwn(e.target.value.trim() !== "");
                  clear("title");
                }}
              />
              {titleOwn ? null : (
                <TitleIdeas
                  ideas={titleIdeas(rating, tags)}
                  title={title}
                  onPick={(idea) => {
                    setTitle(idea);
                    clear("title");
                  }}
                />
              )}
            </div>
            <div className="review__field">
              <Textarea
                label="Your review"
                name="body"
                rows={5}
                value={body}
                error={errors.body}
                aria-invalid={errors.body ? true : undefined}
                onChange={(e) => {
                  setBody(e.target.value);
                  clear("body");
                }}
              />
              <p
                className={
                  body.length > BODY_MAX
                    ? "review__counter review__counter--over"
                    : "review__counter"
                }
              >
                {body.length.toLocaleString("en-GB")} / {BODY_MAX.toLocaleString("en-GB")}
              </p>
            </div>

            <ReviewPhotos photos={photos} />

            <p className="review__text">Shown as {page.shownAs} · Verified Kerb demo customer</p>
            <p className="review__note">
              We check every review before it appears on our site. Please don’t include your policy
              number, registration, address or contact details.
            </p>

            <div>
              <Turnstile
                resetKey={resetKey}
                onToken={(next) => {
                  setToken(next);
                  if (next) clear("turnstileToken");
                }}
              />
              {errors.turnstileToken ? (
                <p className="kb-field__error" role="alert">
                  {errors.turnstileToken}
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy}
              disabled={!hydrated || busy || photos.busy}
              className="review__submit"
            >
              {existing ? "Save changes" : "Send review"}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
