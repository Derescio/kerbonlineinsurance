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
  if (!session) {
    return Response.json(
      { signedIn: false, unread: 0 },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const { unread, firstName } = await accountFor(
    session.user.id,
    session.user.name,
    session.session.twoFactorVerifiedAt ?? null,
  );
  // The account and first name are for Kerbie's launcher on public pages, so its thread belongs to
  // this account and its greeting is the signed-in one (7.4, decisions 16 and 28). This answer is
  // never cached, and it only ever describes the caller's own session.
  return Response.json(
    { signedIn: true, unread, userId: session.user.id, firstName },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function accountFor(
  userId: string,
  signUpName: string,
  twoFactorVerifiedAt: Date | null,
): Promise<{ unread: number; firstName: string | null }> {
  const first = (name: string) => name.trim().split(/\s+/)[0] || null;
  try {
    const [{ getDb }, { resolveActor }, { countMyUnread }, { getMyCustomerName }, { displayName }] =
      await Promise.all([
        import("#/server/db/client"),
        import("./actor"),
        import("#/server/data/notifications"),
        import("#/server/data/quotes"),
        import("#/features/account/display-name"),
      ]);
    const actor = await resolveActor(getDb(), userId, { twoFactorVerifiedAt });
    // A session owing a code is refused by the reads; the header then shows no count, and the
    // greeting falls back to the sign-up name
    const [unread, customer] = await Promise.all([
      countMyUnread(actor, {}).catch(() => 0),
      getMyCustomerName(actor, {}).catch(() => null),
    ]);
    return { unread, firstName: first(displayName(customer, signUpName)) };
  } catch {
    return { unread: 0, firstName: first(signUpName) };
  }
}
