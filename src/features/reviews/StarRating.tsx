import { RATING_WORDS } from "./schema";

// The rating as five large stars (6.7, decision 3; Figma 320:7628): a native radio group, so the
// arrow keys move the choice and a screen reader names each one "4 stars". The word under each
// star is the scale; the line under the row repeats the choice.

export const STAR_PATH =
  "M25.93 5.16a1.2 1.2 0 0 1 2.14 0l5.2 10.53a5.4 5.4 0 0 0 4.06 2.95l11.15 1.63a1.2 1.2 0 0 1 .66 2.04l-8.4 8.19a5.4 5.4 0 0 0-1.55 4.77l1.98 11.56a1.2 1.2 0 0 1-1.73 1.26l-10.39-5.46a5.4 5.4 0 0 0-5.04 0l-10.39 5.46a1.2 1.2 0 0 1-1.73-1.26l1.98-11.56a5.4 5.4 0 0 0-1.55-4.77l-8.4-8.19a1.2 1.2 0 0 1 .66-2.04l11.62-1.7a5.4 5.4 0 0 0 4.06-2.95z";

const SCORES = [1, 2, 3, 4, 5] as const;

export function StarRating({
  value,
  onChange,
  error,
  errorId,
}: {
  value: number | null;
  onChange: (rating: number) => void;
  error?: string;
  errorId: string;
}) {
  return (
    <fieldset
      className="review__rating"
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="review__label">Your rating</legend>
      <div className="review__stars">
        {SCORES.map((score) => {
          const on = value !== null && score <= value;
          return (
            <label key={score} className="review__star">
              <input
                type="radio"
                name="rating"
                value={score}
                checked={value === score}
                onChange={() => onChange(score)}
                aria-label={score === 1 ? "1 star" : `${score} stars`}
                aria-invalid={error ? true : undefined}
              />
              <svg
                className={on ? "review__star-icon review__star-icon--on" : "review__star-icon"}
                viewBox="0 0 54 54"
                aria-hidden="true"
              >
                <path d={STAR_PATH} />
              </svg>
              <span
                className={
                  value === score ? "review__star-word review__star-word--on" : "review__star-word"
                }
                aria-hidden="true"
              >
                {RATING_WORDS[score]}
              </span>
            </label>
          );
        })}
      </div>
      {value !== null ? (
        <p className="review__rating-word" data-testid="rating-word">
          {RATING_WORDS[value as keyof typeof RATING_WORDS]}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="kb-field__error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
