import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const store = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock("next-auth/jwt", () => ({ getToken: store.getToken }));
// The signed-out path returns before these run; stub them so no database client loads.
vi.mock("@/lib/user-permissions", () => ({ getExtraPermissions: vi.fn() }));
vi.mock("@/lib/page-access-server", () => ({ getAllowedPaths: vi.fn() }));
vi.mock("@/lib/hire-company-access", () => ({ hasHireCompanyAccess: vi.fn() }));
vi.mock("@/lib/must-change-password", () => ({ mustChangePassword: vi.fn() }));

import { proxy } from "./proxy";

function get(path: string) {
  return proxy(new NextRequest(new URL(path, "https://kazi.test")));
}

describe("proxy for signed-out visitors", () => {
  beforeEach(() => {
    store.getToken.mockResolvedValue(null);
  });

  it("sends a signed-out page visit to /login", async () => {
    const response = await get("/dashboard");
    expect(response.headers.get("location")).toBe("https://kazi.test/login");
  });

  it("lets the sign-in page's logo and hero image load", async () => {
    for (const path of ["/assets/images/logo.svg", "/assets/images/login-hero.png", "/apple-touch-icon.png"]) {
      const response = await get(path);
      expect(response.headers.get("location"), path).toBeNull();
    }
  });
});
