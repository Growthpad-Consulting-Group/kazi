import { NextResponse } from "next/server";
import { isAllowedRedirectUri, registerClient } from "@/lib/ai-connectors/oauth";
import { checkRateLimit, requestIp } from "@/lib/rate-limit";

// RFC 7591 dynamic client registration for public (PKCE) clients.
export async function POST(request: Request) {
  const limit = await checkRateLimit({
    scope: "ai-connector-register",
    identifier: requestIp(request.headers),
    limit: 20,
    windowSeconds: 60 * 60,
  });
  if (!limit.allowed)
    return NextResponse.json(
      { error: "temporarily_unavailable", error_description: "Too many registrations. Try again later." },
      { status: 429 },
    );

  const body = (await request.json().catch(() => null)) as {
    client_name?: unknown;
    redirect_uris?: unknown;
  } | null;
  const clientName = typeof body?.client_name === "string" ? body.client_name.trim() : "";
  const redirectUris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];

  if (!clientName || clientName.length > 100)
    return invalidMetadata("client_name must be 1 to 100 characters");
  if (
    redirectUris.length === 0 ||
    redirectUris.length > 10 ||
    !redirectUris.every((uri): uri is string => typeof uri === "string" && isAllowedRedirectUri(uri))
  )
    return invalidMetadata("redirect_uris must be HTTPS (or localhost) addresses without fragments");

  const client = await registerClient({ clientName, redirectUris });
  return NextResponse.json(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

function invalidMetadata(description: string) {
  return NextResponse.json(
    { error: "invalid_client_metadata", error_description: description },
    { status: 400 },
  );
}
