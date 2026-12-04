import { NextResponse } from "next/server";
import {
  exchangeAuthorizationCode,
  refreshAccessToken,
} from "@/lib/ai-connectors/oauth";
import { checkRateLimit, requestIp } from "@/lib/rate-limit";

// OAuth token endpoint: exchanges an authorization code (PKCE) or refreshes a token.
export async function POST(request: Request) {
  const limit = await checkRateLimit({
    scope: "ai-connector-token",
    identifier: requestIp(request.headers),
    limit: 60,
    windowSeconds: 60,
  });
  if (!limit.allowed)
    return tokenError("temporarily_unavailable", 429);

  const form = await request.formData().catch(() => null);
  if (!form) return tokenError("invalid_request", 400);
  const value = (key: string) => {
    const entry = form.get(key);
    return typeof entry === "string" ? entry : "";
  };
  const clientId = value("client_id");
  if (!clientId) return tokenError("invalid_request", 400);

  const result =
    value("grant_type") === "authorization_code"
      ? await exchangeAuthorizationCode({
          code: value("code"),
          clientId,
          redirectUri: value("redirect_uri"),
          codeVerifier: value("code_verifier"),
        })
      : value("grant_type") === "refresh_token"
        ? await refreshAccessToken({ refreshToken: value("refresh_token"), clientId })
        : null;

  if (!result) return tokenError("unsupported_grant_type", 400);
  if (!result.ok) return tokenError(result.error, 400);
  return NextResponse.json(result.body, { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } });
}

function tokenError(error: string, status: number) {
  return NextResponse.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
