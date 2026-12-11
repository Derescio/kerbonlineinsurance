import { useRef, useState, type DragEvent } from "react";

import { Button } from "#/components/actions/Button";
import { cx } from "#/lib/cx";

// A section's drop zone (6.5, decision 3): drag and drop or a button on laptops, the button alone
// on phones (4.10, decision 3), where it offers the library, the camera or Files.

export function UploadZone({
  label,
  wide,
  narrow,
  dragText,
  accept,
  disabled,
  onFiles,
}: {
  /** The file input's name: "Choose photos" */
  label: string;
  /** The button's text on a laptop, and on a phone */
  wide: string;
  narrow: string;
  dragText: string;
  accept: string;
  disabled: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (!disabled && event.dataTransfer.files.length > 0) {
      onFiles(Array.from(event.dataTransfer.files));
    }
  }

  return (
    <div
      className={cx(
        "claims__dropzone",
        dragging && "claims__dropzone--over",
        disabled && "claims__dropzone--off",
      )}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <span className="claims__wide claims__muted">{dragText}</span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className="claims__choose"
      >
        <span className="claims__wide">{wide}</span>
        <span className="claims__narrow">{narrow}</span>
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        disabled={disabled}
        aria-label={label}
        onChange={(event) => {
          const files = event.target.files;
          if (files && files.length > 0) onFiles(Array.from(files));
          event.target.value = "";
        }}
      />
    </div>
  );
}
