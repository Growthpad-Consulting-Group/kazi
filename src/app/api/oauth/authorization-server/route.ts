import { NextResponse } from "next/server";
import { CONNECTOR_SCOPE, publicBaseUrl } from "@/lib/ai-connectors/oauth";

// RFC 8414 metadata for the authorization server that protects /api/mcp.
export async function GET(request: Request) {
  const base = publicBaseUrl(new URL(request.url).origin);
  return NextResponse.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    scopes_supported: [CONNECTOR_SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  });
}
