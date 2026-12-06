import { Button } from "#/components/actions/Button";
import { Dialog } from "#/components/feedback/Dialog";

// A published review's photo at full size (6.9; frames 356:14455 and 356:14481). The photo route
// serves it only while the review is published.

export function PhotoDialog({
  shownAs,
  photoIds,
  index,
  onIndex,
  onClose,
}: {
  shownAs: string;
  photoIds: string[];
  /** The photo shown, or null when the dialog is closed */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const total = photoIds.length;
  const n = (index ?? 0) + 1;
  const id = index === null ? null : photoIds[index];
  const counter = `Photo ${n} of ${total}`;
  return (
    <Dialog
      open={index !== null}
      onClose={onClose}
      closeLabel="Close photo"
      size="lg"
      title={shownAs}
      description={
        <>
          <span className="public-photo__count">{counter}</span>
          <span className="public-photo__verified">Verified Kerb demo customer</span>
        </>
      }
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
      <div className="public-photo">
        {id ? (
          <img key={id} src={`/media/r/${id}`} alt={`${counter} from ${shownAs}’s review`} />
        ) : null}
      </div>
    </Dialog>
  );
}
