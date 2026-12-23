import { google } from "better-auth/social-providers";
import { describe, expect, it } from "vite-plus/test";

// Google sign-in's protections (8.1a, ASVS V10.1.2, V10.2.1, V10.5.1): Better Auth's Google
// provider, as Kerb configures it, sends a state and a PKCE challenge, and won't start without a
// code verifier.

const provider = google({
  clientId: "client-id",
  clientSecret: "client-secret",
  prompt: "select_account",
});
const redirectURI = "https://kerb.example/api/auth/callback/google";

describe("Google sign-in", () => {
  it("sends the state and a S256 PKCE challenge with the code flow", async () => {
    const url = await provider.createAuthorizationURL({
      state: "state-123",
      codeVerifier: "verifier-0123456789-0123456789-0123456789-012",
      scopes: [],
      redirectURI,
    });
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("state-123");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
    expect(url.searchParams.get("prompt")).toBe("select_account");
  });

  it("refuses to start without a PKCE code verifier", async () => {
    await expect(
      provider.createAuthorizationURL({
        state: "state-123",
        codeVerifier: "",
        scopes: [],
        redirectURI,
      }),
    ).rejects.toThrow("codeVerifier is required for Google");
  });
});
