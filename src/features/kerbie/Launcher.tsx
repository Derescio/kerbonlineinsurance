import { Suspense, lazy, useEffect, useRef, useState } from "react";

import { cx } from "#/lib/cx";

import { Mark } from "./Mark";
import "./kerbie.css";

// The launcher (7.2, decisions 16 and 17; Figma 399:26702 to 399:26707). It's small on purpose:
// the panel, the AI SDK, the Markdown renderer and Turnstile load only on first open (preloaded on
// hover or focus), so none of them is in the landing bundle.

const loadPanel = () => import("./Panel");
const Panel = lazy(loadPanel);

export interface LauncherProps {
  /** Stone bar and no spring: claim pages (calm beats tint) */
  calm?: boolean;
  /** The signed-in customer's first name, for the greeting; null for a guest */
  signedInName?: string | null;
}

export function Launcher({ calm = false, signedInName = null }: LauncherProps) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !open) button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={cx("kerbie-launcher", calm && "kerbie-launcher--calm")}
        hidden={open}
        aria-haspopup="dialog"
        aria-label="Ask Kerbie, Kerb’s AI assistant"
        onMouseEnter={() => void loadPanel()}
        onFocus={() => void loadPanel()}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
      >
        <Mark state={calm ? "calm" : "idle"} />
        <span>Ask Kerbie</span>
      </button>
      {opened ? (
        <Suspense fallback={null}>
          <Panel
            open={open}
            onClose={() => setOpen(false)}
            calm={calm}
            signedInName={signedInName}
          />
        </Suspense>
      ) : null}
    </>
  );
}
