import { useLayoutEffect, useRef } from "react";

import { Button } from "#/components/actions/Button";

import { useConsent } from "./consent";
import { cookiesLink } from "./links";

/** Kerbie's launcher (7.2) needs about this much of the bottom-right corner */
const LAUNCHER_ZONE_PX = 200;

/**
 * While the bar is up and its card reaches the bottom-right corner (phones, tablets, narrower
 * desktops), it publishes the space it takes from the bottom of the viewport as
 * `--consent-bar-clearance`, and Kerbie's launcher rises above it. Cleared when the bar goes.
 */
function useLauncherClearance(card: React.RefObject<HTMLDivElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const el = card.current;
    if (!shown || !el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const reachesCorner = rect.right > window.innerWidth - LAUNCHER_ZONE_PX;
      const clearance = reachesCorner ? Math.ceil(window.innerHeight - rect.top) : 0;
      root.style.setProperty("--consent-bar-clearance", `${clearance}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--consent-bar-clearance");
    };
  }, [card, shown]);
}

/**
 * Cookie choice bar (3.6), fixed to the bottom of the viewport until the visitor chooses. It renders
 * nothing on the server, so the CDN-cached HTML is the same for everyone. Not a dialog: the page
 * stays usable, and Accept and Reject look the same (ICO: rejecting is as easy as accepting).
 */
export function ConsentBanner() {
  const consent = useConsent();
  const card = useRef<HTMLDivElement>(null);
  useLauncherClearance(card, consent?.status === "pending");
  if (consent?.status !== "pending") return null;

  // The buttons go away with the bar, so focus moves to the page instead of being lost
  const choose = (change: () => void) => () => {
    change();
    document.getElementById("main")?.focus();
  };

  return (
    <section className="consent" aria-label="Cookie choices">
      <div className="site-container">
        <div ref={card} className="consent__card">
          <p className="consent__text">
            We'd like to use cookies to see how people use Kerb, so we can improve it. We won't use
            them unless you say yes. <a href={cookiesLink.href}>Cookie policy</a>
          </p>
          <div className="consent__actions">
            <Button variant="secondary" size="sm" onClick={choose(consent.accept)}>
              Accept cookies
            </Button>
            <Button variant="secondary" size="sm" onClick={choose(consent.reject)}>
              Reject cookies
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
