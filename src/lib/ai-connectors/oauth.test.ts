import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/user-permissions", () => ({ getExtraPermissions: async () => [] }));

import { isAllowedRedirectUri, redirectUriMatches, verifyPkce } from "./oauth";

describe("redirectUriMatches", () => {
  it("matches loopback callbacks on any port", () => {
    expect(redirectUriMatches("http://127.0.0.1:1455/callback", "http://127.0.0.1:53211/callback")).toBe(true);
    expect(redirectUriMatches("http://localhost/cb", "http://localhost:8080/cb")).toBe(true);
  });

  it("requires exact matches for everything else", () => {
    expect(redirectUriMatches("https://a.test/cb", "https://a.test/cb")).toBe(true);
    expect(redirectUriMatches("https://a.test/cb", "https://a.test/other")).toBe(false);
    expect(redirectUriMatches("https://a.test/cb", "https://a.test:444/cb")).toBe(false);
    expect(redirectUriMatches("http://localhost/cb", "http://localhost/cb?x=1")).toBe(false);
    expect(redirectUriMatches("http://localhost/cb", "http://evil.test/cb")).toBe(false);
  });
});

describe("verifyPkce", () => {
  // Worked example from RFC 7636, appendix B.
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

  it("accepts the matching S256 challenge", () => {
    expect(verifyPkce(verifier, challenge)).toBe(true);
  });

  it("rejects a different verifier or a malformed one", () => {
    expect(verifyPkce(`${verifier.slice(0, -1)}A`, challenge)).toBe(false);
    expect(verifyPkce("too-short", challenge)).toBe(false);
  });
});

describe("isAllowedRedirectUri", () => {
  it("allows HTTPS and loopback HTTP addresses", () => {
    expect(isAllowedRedirectUri("https://chatgpt.com/connector/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:8080/cb")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1/cb")).toBe(true);
  });

  it("rejects remote HTTP, fragments and invalid URLs", () => {
    expect(isAllowedRedirectUri("http://example.com/cb")).toBe(false);
    expect(isAllowedRedirectUri("https://example.com/cb#frag")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });
});
