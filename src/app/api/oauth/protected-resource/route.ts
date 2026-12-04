import { NextResponse } from "next/server";
import { CONNECTOR_SCOPE, publicBaseUrl } from "@/lib/ai-connectors/oauth";

// RFC 9728 metadata: tells clients where the MCP server's authorization server is.
export async function GET(request: Request) {
  const base = publicBaseUrl(new URL(request.url).origin);
  return NextResponse.json({
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    scopes_supported: [CONNECTOR_SCOPE],
    resource_name: "Kazi",
  });
}
