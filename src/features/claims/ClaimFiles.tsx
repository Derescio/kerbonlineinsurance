import { useRouter } from "@tanstack/react-router";
import { useRef } from "react";

import { Button } from "#/components/actions/Button";
import { Card } from "#/components/display/Card";
import type { MyClaimFile } from "#/server/data/files";
import { IMAGE_INPUT_TYPES, KIND_LIMITS } from "#/server/uploads/limits";

import { shortDate } from "./claim-page-model";
import { DocumentList } from "./DocumentList";
import { PhotoGrid } from "./PhotoGrid";
import type { SubmittedStatus } from "./status-labels";
import { counts, useClaimUploads, type ClaimFileKind, type UploadItem } from "./use-claim-uploads";

// "Photos and documents" on a sent claim (6.6, decision 11; Figma 304:5931–304:6375): 6.5's tiles
// and rows with no Remove, since a sent claim's evidence is a record. More can be added while the
// claim is received, being assessed or approved, the statuses the server's createUpload accepts.

const ADD_OPEN: readonly SubmittedStatus[] = ["received", "assessing", "approved"];
const PHOTO_ACCEPT = IMAGE_INPUT_TYPES.join(",");

export function ClaimFiles({
  claimId,
  reference,
  status,
  submittedAt,
  files,
}: {
  claimId: string;
  reference: string;
  status: SubmittedStatus;
  submittedAt: Date;
  files: MyClaimFile[];
}) {
  const uploads = useClaimUploads(claimId, reference, files, { readyOnly: true });
  const router = useRouter();
  const canAdd = ADD_OPEN.includes(status);
  // Once a batch is in, the page re-reads so Activity shows "You added …" (decision 6)
  const add = (kind: ClaimFileKind, picked: File[]) =>
    void uploads.add(kind, picked).then(() => router.invalidate());
  const added = (item: UploadItem) =>
    item.confirmedAt && item.confirmedAt > submittedAt
      ? `Added ${shortDate(item.confirmedAt)}`
      : null;

  return (
    <Card as="section" variant="outline" aria-labelledby="claim-files" className="claim__card">
      <h2 id="claim-files" className="claims__h3 claim__card-title">
        Photos and documents
      </h2>

      <Part title="Photos" kind="claim_photo" items={uploads.photos} counter={canAdd}>
        <PhotoGrid
          photos={uploads.photos}
          removable={false}
          caption={added}
          onRemove={uploads.dismiss}
          onExpired={uploads.refresh}
        />
        {canAdd ? (
          <AddButton
            label="Add photos"
            accept={PHOTO_ACCEPT}
            full={atLimit(uploads.photos, "claim_photo")}
            onFiles={(picked) => add("claim_photo", picked)}
          />
        ) : null}
        {canAdd && atLimit(uploads.photos, "claim_photo") ? (
          <p className="claim__small">This claim has 10 photos, the most we can take.</p>
        ) : null}
      </Part>

      <Part title="Documents" kind="claim_document" items={uploads.documents} counter={canAdd}>
        <DocumentList
          documents={uploads.documents}
          removable={false}
          caption={added}
          onRemove={uploads.dismiss}
        />
        {canAdd ? (
          <AddButton
            label="Add documents"
            accept="application/pdf"
            full={atLimit(uploads.documents, "claim_document")}
            onFiles={(picked) => add("claim_document", picked)}
          />
        ) : null}
        {canAdd && atLimit(uploads.documents, "claim_document") ? (
          <p className="claim__small">This claim has 5 documents, the most we can take.</p>
        ) : null}
      </Part>

      {uploads.error ? (
        <p role="alert" className="claims__error">
          {uploads.error}
        </p>
      ) : null}
      <p className="claim__small">Files can’t be removed after you submit your claim.</p>
    </Card>
  );
}

const atLimit = (items: UploadItem[], kind: ClaimFileKind) =>
  items.filter(counts).length >= KIND_LIMITS[kind].maxCount;

function Part({
  title,
  kind,
  items,
  counter,
  children,
}: {
  title: string;
  kind: ClaimFileKind;
  items: UploadItem[];
  /** "3 of 10" while more can be added; a closed claim has no use for it */
  counter: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="claim__files-part">
      <div className="claims__upload-head">
        <h3 className="claim__files-title">{title}</h3>
        {counter ? (
          <span className="claims__muted">
            {items.filter(counts).length} of {KIND_LIMITS[kind].maxCount}
          </span>
        ) : null}
      </div>
      {/* 6.5's Review wording for an empty kind (Damion's manual check, 1 Dec 2026) */}
      {items.length === 0 ? (
        <p className="claims__muted">
          {kind === "claim_photo" ? "No photos added" : "No documents added"}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function AddButton({
  label,
  accept,
  full,
  onFiles,
}: {
  label: string;
  accept: string;
  full: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={full}
        className="claim__add"
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        disabled={full}
        aria-label={label}
        onChange={(event) => {
          const picked = event.target.files;
          if (picked && picked.length > 0) onFiles(Array.from(picked));
          event.target.value = "";
        }}
      />
    </>
  );
}
