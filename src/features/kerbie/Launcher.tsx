import { Suspense, lazy, useEffect, useRef, useState } from "react";

import { askSessionHint } from "#/components/site/use-session-hint";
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
  /** The signed-in account's id: the thread belongs to it (7.4, decision 28); null for a guest */
  ownerId?: string | null;
  /** A car or home policy page's tint (7.4, decision 15). Calm wins */
  tint?: "car" | "home" | null;
  /**
   * Public pages are cached and don't know who's signed in: ask /api/session-hint when Kerbie is
   * about to open, so a signed-in customer gets their own greeting and thread (7.4)
   */
  askSession?: boolean;
}

type Who = { name: string | null; ownerId: string | null };

export function Launcher({
  calm = false,
  signedInName = null,
  ownerId = null,
  tint = null,
  askSession = false,
}: LauncherProps) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [who, setWho] = useState<Who>({ name: signedInName, ownerId });
  const asked = useRef<Promise<Who> | null>(null);
  const ask = () => {
    asked.current ??= askSessionHint().then((answer) => ({
      name: answer.signedIn ? (answer.firstName ?? "there") : null,
      ownerId: answer.userId,
    }));
    return asked.current;
  };
  const prepare = () => {
    void loadPanel();
    if (askSession) void ask();
  };
  const shownTint = calm ? null : tint;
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
        className={cx(
          "kerbie-launcher",
          calm && "kerbie-launcher--calm",
          shownTint && `kerbie-launcher--${shownTint}`,
        )}
        hidden={open}
        aria-haspopup="dialog"
        aria-label="Ask Kerbie, Kerb’s AI assistant"
        onMouseEnter={prepare}
        onFocus={prepare}
        onClick={async () => {
          if (askSession && !opened) {
            let answer = await ask();
            // A hover's answer of "signed out" may have been a network blip, or come before a
            // sign-in in another tab: ask once more before the panel picks its greeting and
            // thread (final review)
            if (!answer.ownerId) {
              asked.current = null;
              answer = await ask();
            }
            setWho(answer);
          }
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
            tint={shownTint}
            signedInName={askSession ? who.name : signedInName}
            ownerId={askSession ? who.ownerId : ownerId}
          />
        </Suspense>
      ) : null}
    </>
  );
}
