import type { Auth } from "./auth";

// "Is anyone signed in?" for the public header (6.1, decision 8). The public pages are CDN-cached
// (4.4, decision 7), so the header asks this after it loads instead. Never cached. A session still
// owing a 2FA code counts as signed in, since that only picks a label; the bell's unread count
// (6.6, decision 14) is given only to a session that has passed 2FA, and is 0 otherwise.

export async function sessionHintResponse(headers: Headers, auth?: Auth): Promise<Response> {
  const { getAuth } = await import("./auth");
  const session = await (auth ?? getAuth()).api
    .getSession({ headers, query: { disableCookieCache: true } })
    .catch(() => null);
  const unread = session
    ? await unreadFor(session.user.id, session.session.twoFactorVerifiedAt ?? null)
    : 0;
  return Response.json(
    { signedIn: session !== null, unread },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function unreadFor(userId: string, twoFactorVerifiedAt: Date | null): Promise<number> {
  try {
    const [{ getDb }, { resolveActor }, { countMyUnread }] = await Promise.all([
      import("#/server/db/client"),
      import("./actor"),
      import("#/server/data/notifications"),
    ]);
    const actor = await resolveActor(getDb(), userId, { twoFactorVerifiedAt });
    // A session owing a code is refused by the read; the header then shows no count
    return await countMyUnread(actor, {});
  } catch {
    return 0;
  }
}
