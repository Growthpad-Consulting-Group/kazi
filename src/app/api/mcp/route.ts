import { NextResponse } from "next/server";
import {
  authenticateConnectorRequest,
  CONNECTOR_SCOPE,
  publicBaseUrl,
} from "@/lib/ai-connectors/oauth";
import { handleMcpPayload } from "@/lib/ai-connectors/mcp";
import { checkRateLimit, rateLimitHeaders } from "@/lib/rate-limit";

// Read-only Model Context Protocol endpoint (Streamable HTTP, JSON responses only).
// Callers authenticate with an OAuth access token issued by /api/oauth/token.

function unauthorized(request: Request) {
  const base = publicBaseUrl(new URL(request.url).origin);
  return new NextResponse(
    JSON.stringify({ error: "unauthorized", error_description: "Sign in to Kazi to connect." }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="${CONNECTOR_SCOPE}"`,
      },
    },
  );
}

export async function POST(request: Request) {
  const auth = await authenticateConnectorRequest(request);
  if (!auth) return unauthorized(request);

  const limit = await checkRateLimit({
    scope: "ai-connector-mcp",
    identifier: auth.tokenId,
    limit: 120,
    windowSeconds: 60,
  });
  if (!limit.allowed)
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32029, message: "Too many requests" } },
      { status: 429, headers: rateLimitHeaders(limit) },
    );

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
  }

  const response = await handleMcpPayload(payload, auth);
  if (response === null) return new NextResponse(null, { status: 202 });
  return NextResponse.json(response, { headers: { "Cache-Control": "no-store" } });
}

// The server does not open a server-sent event stream, so GET is not offered.
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
