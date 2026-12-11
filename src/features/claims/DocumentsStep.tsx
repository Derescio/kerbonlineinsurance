import type { ReactNode } from "react";

import { Button } from "#/components/actions/Button";
import type { DraftView } from "#/server/data/claims";
import type { MyClaimFile } from "#/server/data/files";
import { IMAGE_INPUT_TYPES, KIND_LIMITS } from "#/server/uploads/limits";

import { ClaimStepper } from "./ClaimStepper";
import { DocumentList } from "./DocumentList";
import type { StepNext } from "./IncidentStep";
import { PhotoGrid } from "./PhotoGrid";
import { UploadZone } from "./UploadZone";
import { counts, useClaimUploads, type UploadItem } from "./use-claim-uploads";

// Step 3, "Add photos and documents" (6.5, decisions 3–5; Figma 293:15424, 293:15144, 293:14205,
// home 293:15688): damage photos as a thumbnail grid, then PDFs as a list. Both are optional. Each
// file is saved as it uploads, so Continue and Save and exit only move on.

const HINTS = {
  car: {
    photos: "Clear photos of the damage from a few angles. JPG, PNG or HEIC, up to 10 MB each.",
    documents: "PDFs only, like a police report, repair estimate or receipt. Up to 10 MB each.",
  },
  home: {
    photos:
      "Photos of the damage, and the cause if you can see it, like a burst pipe or a forced lock. JPG, PNG or HEIC, up to 10 MB each.",
    documents:
      "PDFs only, like a repair quote, receipts or a tradesperson’s report. Up to 10 MB each.",
  },
} as const;

const PHOTO_ACCEPT = IMAGE_INPUT_TYPES.join(",");

export function DocumentsStep({
  draft,
  files,
  onDone,
}: {
  draft: DraftView;
  files: MyClaimFile[];
  onDone: (next: StepNext, reference: string) => void;
}) {
  const uploads = useClaimUploads(draft.id, draft.reference, files);
  const hints = HINTS[draft.policy.product];

  return (
    <form
      className="claims claims__step"
      onSubmit={(e) => {
        e.preventDefault();
        onDone("details", draft.reference);
      }}
    >
      <ClaimStepper current={3} />
      <header className="claims__head">
        <h1 className="account__title">Add photos and documents</h1>
        <p className="claims__lede">Good evidence helps us assess your claim more quickly.</p>
      </header>

      <UploadSection
        id="claims-photos"
        title="Damage photos"
        items={uploads.photos}
        max={KIND_LIMITS.claim_photo.maxCount}
        full="You’ve added 10 photos, the most we can take."
        hint={hints.photos}
        extra="Optional · WebP is also supported."
        list={
          <PhotoGrid
            photos={uploads.photos}
            onRemove={(i) => void uploads.remove(i)}
            onExpired={uploads.refresh}
          />
        }
        zone={(full) => (
          <UploadZone
            label="Choose photos"
            wide="Choose photos"
            narrow="Add photos"
            dragText="Drag photos here or"
            accept={PHOTO_ACCEPT}
            disabled={full}
            onFiles={(picked) => void uploads.add("claim_photo", picked)}
          />
        )}
      />

      <UploadSection
        id="claims-documents"
        title="Documents"
        items={uploads.documents}
        max={KIND_LIMITS.claim_document.maxCount}
        full="You’ve added 5 documents, the most we can take."
        hint={hints.documents}
        list={
          <DocumentList documents={uploads.documents} onRemove={(i) => void uploads.remove(i)} />
        }
        zone={(full) => (
          <UploadZone
            label="Choose PDFs"
            wide="Choose PDFs"
            narrow="Choose PDFs"
            dragText="Drag PDFs here or"
            accept="application/pdf"
            disabled={full}
            onFiles={(picked) => void uploads.add("claim_document", picked)}
          />
        )}
      />

      {uploads.error ? (
        <p role="alert" className="claims__error">
          {uploads.error}
        </p>
      ) : null}

      <p className="claims__muted">
        Photos and documents are optional. You can continue without adding any.
      </p>

      <div className="claims__form-actions">
        <div className="claims__actions">
          <a
            href={`/account/claims/${draft.reference}/what-happened`}
            className="kb-btn kb-btn--ghost kb-btn--md"
          >
            <span>Back</span>
          </a>
          <Button
            type="button"
            variant="ghost"
            disabled={uploads.busy}
            onClick={() => onDone("exit", draft.reference)}
          >
            Save and exit
          </Button>
        </div>
        <Button
          type="submit"
          variant="accent"
          size="lg"
          iconRight="arrow-right"
          disabled={uploads.busy}
        >
          Continue to review
        </Button>
      </div>
    </form>
  );
}

function UploadSection({
  id,
  title,
  items,
  max,
  full,
  hint,
  extra,
  zone,
  list,
}: {
  id: string;
  title: string;
  items: UploadItem[];
  max: number;
  full: string;
  hint: string;
  extra?: string;
  /** The drop zone, disabled at the limit */
  zone: (full: boolean) => ReactNode;
  list: ReactNode;
}) {
  const count = items.filter(counts).length;
  const atLimit = count >= max;
  return (
    <section className="claims__upload" aria-labelledby={id}>
      <div className="claims__upload-head">
        <h2 id={id} className="claims__h2">
          {title}
        </h2>
        <span className="claims__muted">
          {count} of {max}
        </span>
      </div>
      <p className="claims__muted">{hint}</p>
      {extra ? <p className="claims__small">{extra}</p> : null}
      {zone(atLimit)}
      {atLimit ? <p className="claims__small">{full}</p> : null}
      {list}
    </section>
  );
}
