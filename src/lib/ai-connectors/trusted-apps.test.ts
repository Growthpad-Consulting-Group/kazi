import { describe, expect, it } from "vitest";
import { classifyRedirect } from "./trusted-apps";

describe("classifyRedirect", () => {
  it("recognises Claude by its redirect host", () => {
    expect(classifyRedirect("https://claude.ai/api/mcp/auth_callback")).toEqual({
      kind: "verified",
      host: "claude.ai",
      appName: "Claude",
    });
  });

  it("labels loopback callbacks as running on this computer", () => {
    expect(classifyRedirect("http://127.0.0.1:53211/callback")).toEqual({ kind: "local", host: "127.0.0.1:53211" });
  });

  it("treats any other host as unverified, whatever name it claims", () => {
    expect(classifyRedirect("https://claude.ai.evil.test/cb").kind).toBe("unverified");
    expect(classifyRedirect("https://evil.test/cb").kind).toBe("unverified");
    expect(classifyRedirect("http://claude.ai/cb").kind).toBe("unverified");
  });
});
