import { useEffect, useState } from "react";

import { Button } from "#/components/actions/Button";
import { Dialog } from "#/components/feedback/Dialog";

// One review photo at full size (6.8, decision 4; frames 338:13377 and 338:13597). The link is
// fetched when a photo is shown, since presigned links expire.

export function PhotoDialog({
  photoIds,
  index,
  onIndex,
  onClose,
  photoUrl,
}: {
  photoIds: string[];
  /** The photo shown, or null when the dialog is closed */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  photoUrl: (fileId: string) => Promise<{ url: string }>;
}) {
  const [shown, setShown] = useState<{ id: string; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const id = index === null ? null : (photoIds[index] ?? null);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    setFailed(false);
    photoUrl(id).then(
      ({ url }) => live && setShown({ id, url }),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [id, photoUrl]);

  const total = photoIds.length;
  const n = (index ?? 0) + 1;
  return (
    <Dialog
      open={index !== null}
      onClose={onClose}
      size="lg"
      title={`Photo ${n} of ${total}`}
      actions={
        total > 1 ? (
          <>
            <Button variant="secondary" disabled={n === 1} onClick={() => onIndex(n - 2)}>
              Previous
            </Button>
            <Button variant="secondary" disabled={n === total} onClick={() => onIndex(n)}>
              Next
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="review-mod-photo">
        {failed ? (
          <p>We couldn’t load this photo. Close it and try again.</p>
        ) : shown && shown.id === id ? (
          <img src={shown.url} alt={`Photo ${n} of ${total} from the customer’s review`} />
        ) : (
          <p>Loading photo…</p>
        )}
      </div>
    </Dialog>
  );
}
