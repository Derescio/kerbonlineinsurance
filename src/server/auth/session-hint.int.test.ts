import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { closeDb, getDb } from "#/server/db/client";
import { notifications, users } from "#/server/db/schema";
import { truncateAll } from "#/test/db";
import { makeAuth, requestHeaders, sessionCookie, signInWithPassword, signUp } from "#/test/auth";

import { sessionHintResponse } from "./session-hint";

// The public header's "My account" (6.1, decision 8): an uncached answer to "is anyone signed in?",
// so the CDN-cached pages never change.

beforeEach(truncateAll);
afterAll(closeDb);

async function hint(auth: ReturnType<typeof makeAuth>, cookie?: string) {
  const response = await sessionHintResponse(
    requestHeaders(cookie === undefined ? {} : { cookie }),
    auth,
  );
  return {
    response,
    body: (await response.json()) as {
      signedIn: boolean;
      unread: number;
      userId?: string;
      firstName?: string;
    },
  };
}

describe("sessionHintResponse", () => {
  it("says signed in for a session cookie", async () => {
    const auth = makeAuth();
    const { user } = await signUp(auth);
    await getDb().update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
    const cookie = sessionCookie(await signInWithPassword(auth, user.email));

    const { response, body } = await hint(auth, cookie);
    // The account and first name, for Kerbie's launcher on public pages (7.4, decision 28)
    expect(body).toEqual({ signedIn: true, unread: 0, userId: user.id, firstName: "Maya" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("gives the bell's unread count signed in, and 0 while a 2FA code is owed (6.6)", async () => {
    const auth = makeAuth();
    const { user } = await signUp(auth);
    await getDb().update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
    const cookie = sessionCookie(await signInWithPassword(auth, user.email));
    await getDb()
      .insert(notifications)
      .values(
        [1, 2].map((i) => ({
          userId: user.id,
          type: "claim.updated",
          title: `Update ${i}`,
          body: "x",
          linkPath: "/account/claims",
        })),
      );
    expect((await hint(auth, cookie)).body).toMatchObject({ signedIn: true, unread: 2 });

    // 2FA turned on after this session signed in: the session hasn't given a code
    await getDb().update(users).set({ twoFactorEnabled: true }).where(eq(users.id, user.id));
    expect((await hint(auth, cookie)).body).toMatchObject({ signedIn: true, unread: 0 });
  });

  it("says signed out with no cookie, or a cookie that isn't a session", async () => {
    const auth = makeAuth();
    for (const cookie of [undefined, "better-auth.session_token=nonsense"]) {
      const { response, body } = await hint(auth, cookie);
      expect(body).toEqual({ signedIn: false, unread: 0 });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });
});
