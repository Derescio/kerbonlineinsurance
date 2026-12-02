import { useEffect, useState } from "react";

// Whether anyone is signed in, asked after the page loads (6.1, decision 8). The public pages are
// CDN-cached, so the server can't say; /api/session-hint is never cached. Any failure is "signed
// out", which only leaves the header saying "Log in". It also brings the bell's unread count (6.6).

type SessionHint = "unknown" | "signed-in" | "signed-out";

interface HintAnswer {
  signedIn: boolean;
  unread: number;
}

/** Asks the hint once; also the public bell's way to refresh its count */
export async function askSessionHint(): Promise<HintAnswer> {
  try {
    const response = await fetch("/api/session-hint", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const body = (await response.json()) as { signedIn?: unknown; unread?: unknown };
    return {
      signedIn: body.signedIn === true,
      unread: typeof body.unread === "number" ? body.unread : 0,
    };
  } catch {
    return { signedIn: false, unread: 0 };
  }
}

export function useSessionHint(): { hint: SessionHint; unread: number } {
  const [state, setState] = useState<{ hint: SessionHint; unread: number }>({
    hint: "unknown",
    unread: 0,
  });
  useEffect(() => {
    let live = true;
    void askSessionHint().then(({ signedIn, unread }) => {
      if (live) setState({ hint: signedIn ? "signed-in" : "signed-out", unread });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}
