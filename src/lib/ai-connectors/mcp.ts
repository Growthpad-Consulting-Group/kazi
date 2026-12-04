import type { ConnectorAuth } from "./oauth";
import {
  callConnectorTool,
  ConnectorToolError,
  toolDescriptors,
} from "./tools";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26"] as const;

const SERVER_INFO = { name: "Kazi", version: "1.0.0" };
const INSTRUCTIONS =
  "Read-only access to Kazi workforce data. Results only include records the signed-in person is allowed to see in Kazi.";

const ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

type JsonRpcId = string | number | null;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rpcError(id: JsonRpcId, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function rpcResult(id: JsonRpcId, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

/**
 * Handles a JSON-RPC payload from an MCP client. Returns null when the payload
 * only contains notifications, which get no response body.
 */
export async function handleMcpPayload(
  payload: unknown,
  auth: ConnectorAuth,
): Promise<unknown | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0)
      return rpcError(null, ERROR.invalidRequest, "Empty batch");
    const responses = (
      await Promise.all(payload.map((message) => handleMessage(message, auth)))
    ).filter((response) => response !== null);
    return responses.length > 0 ? responses : null;
  }
  return handleMessage(payload, auth);
}

async function handleMessage(message: unknown, auth: ConnectorAuth) {
  if (
    !isObject(message) ||
    message.jsonrpc !== "2.0" ||
    typeof message.method !== "string"
  ) {
    const id = isObject(message) && (typeof message.id === "string" || typeof message.id === "number") ? message.id : null;
    return rpcError(id, ERROR.invalidRequest, "Invalid JSON-RPC request");
  }

  const isNotification = !("id" in message);
  const id = (isNotification ? null : message.id) as JsonRpcId;

  try {
    const result = await dispatch(message.method, message.params, auth);
    return isNotification ? null : rpcResult(id, result);
  } catch (error) {
    if (isNotification) return null;
    if (error instanceof RpcError) return rpcError(id, error.code, error.message);
    console.error("[ai-connector] MCP request failed", error);
    return rpcError(id, ERROR.internal, "Internal error");
  }
}

async function dispatch(method: string, params: unknown, auth: ConnectorAuth) {
  switch (method) {
    case "initialize": {
      const requested = isObject(params) ? params.protocolVersion : undefined;
      const protocolVersion =
        typeof requested === "string" &&
        (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      };
    }
    case "notifications/initialized":
      return {};
    case "ping":
      return {};
    case "tools/list":
      return { tools: toolDescriptors(auth.user) };
    case "tools/call":
      return callTool(params, auth);
    default:
      throw new RpcError(ERROR.methodNotFound, `Method not found: ${method}`);
  }
}

async function callTool(params: unknown, auth: ConnectorAuth) {
  if (!isObject(params) || typeof params.name !== "string")
    throw new RpcError(ERROR.invalidParams, "Tool name is required");
  const args = params.arguments ?? {};
  if (!isObject(args))
    throw new RpcError(ERROR.invalidParams, "Tool arguments must be an object");

  try {
    const data = await callConnectorTool(params.name, args, auth);
    return {
      content: [{ type: "text", text: JSON.stringify(data) }],
      isError: false,
    };
  } catch (error) {
    // Tool failures are reported inside the result so the assistant can read them.
    if (error instanceof ConnectorToolError)
      return { content: [{ type: "text", text: error.message }], isError: true };
    console.error("[ai-connector] tool failed", error);
    return {
      content: [{ type: "text", text: "The request could not be completed." }],
      isError: true,
    };
  }
}
