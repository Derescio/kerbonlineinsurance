import { DIRECT, sortVisit, type Acquisition } from "./acquisition";

// The visit's acquisition (6.14, decision 5): sorted once, when the client code starts and before
// any client navigation, and kept in memory only. No cookie, storage or journey field holds it, so
// a full reload is a new visit. src/client.tsx captures it before hydrating: the journey shell's
// effect sends quote.started, and React runs it before any root effect.

let visit: Acquisition | null = null;

export function captureVisit(env?: { search: string; referrer: string; ownHost: string }): void {
  if (visit) return;
  if (!env) {
    if (typeof window === "undefined") return;
    env = {
      search: window.location.search,
      referrer: document.referrer,
      ownHost: window.location.host,
    };
  }
  visit = sortVisit(env);
}

export function visitAcquisition(): Acquisition {
  return visit ?? { ...DIRECT };
}

export function resetVisitForTests(): void {
  visit = null;
}
