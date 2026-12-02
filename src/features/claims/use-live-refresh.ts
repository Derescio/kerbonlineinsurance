import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

// Keeps a page fresh without sockets (6.6, decision 13): while the tab is visible the route's data
// is re-read every `ms`, and again as soon as the tab comes back into view or focus.

export const LIVE_REFRESH_MS = 30_000;

export function useLiveRefresh(ms = LIVE_REFRESH_MS) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void router.invalidate();
    };
    const timer = window.setInterval(refresh, ms);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router, ms]);
}
