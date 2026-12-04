import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase";
import { getExtraPermissions } from "@/lib/user-permissions";
import type { UserRole } from "@/types/database";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- connector tables are newer than generated types.
const db = supabaseAdmin as any;

export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
/** The only scope. The connector is read-only, so there is no write scope to request. */
export const CONNECTOR_SCOPE = "kazi:read";

const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function randomSecret(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Public origin of this deployment, used for issuer and resource URLs. NEXTAUTH_URL
 * is read first because it names the environment this process runs in; the
 * production URL is only a fallback.
 */
export function publicBaseUrl(fallbackOrigin?: string): string {
  const configured = process.env.NEXTAUTH_URL ?? process.env.PRODUCTION_APP_URL;
  return (configured ?? fallbackOrigin ?? "").replace(/\/$/, "");
}

/**
 * Redirect targets must be HTTPS, or loopback HTTP for local desktop clients,
 * and may not carry a fragment (OAuth 2.1 section 1.5).
 */
export function isAllowedRedirectUri(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * Whether a requested redirect URI matches a registered one. Loopback addresses
 * (localhost or 127.0.0.1) match on everything except the port, because desktop
 * clients such as Codex pick a free port each time they sign in (RFC 8252 §7.3).
 * All other URIs must match exactly.
 */
export function redirectUriMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  try {
    const a = new URL(registered);
    const b = new URL(requested);
    const isLoopback = (url: URL) =>
      url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    return (
      isLoopback(a) &&
      isLoopback(b) &&
      a.hostname === b.hostname &&
      a.pathname === b.pathname &&
      a.search === "" &&
      b.search === "" &&
      b.hash === ""
    );
  } catch {
    return false;
  }
}

/** PKCE S256: the challenge must equal the base64url SHA-256 of the verifier. */
export function verifyPkce(codeVerifier: string, codeChallenge: string) {
  if (!PKCE_VERIFIER.test(codeVerifier)) return false;
  const computed = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return safeEqual(computed, codeChallenge);
}

export async function registerClient(input: {
  clientName: string;
  redirectUris: string[];
}) {
  const clientId = randomSecret(24);
  const { error } = await db.from("ai_connector_clients").insert({
    client_id: clientId,
    client_name: input.clientName,
    redirect_uris: input.redirectUris,
  });
  if (error) throw new Error(`Could not register client: ${error.message}`);
  return { clientId, clientName: input.clientName, redirectUris: input.redirectUris };
}

async function findClient(clientId: string) {
  const { data } = await db
    .from("ai_connector_clients")
    .select("client_id, client_name, redirect_uris")
    .eq("client_id", clientId)
    .maybeSingle();
  return (data ?? null) as {
    client_id: string;
    client_name: string;
    redirect_uris: string[];
  } | null;
}

export type AuthorizeRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
};

export type AuthorizeCheck =
  | { ok: true; request: AuthorizeRequest }
  /** Errors that cannot be sent back to the client are shown on the consent page. */
  | { ok: false; message: string }
  /** Errors the client is told about through its redirect URI. */
  | { ok: false; message: string; redirectError: { redirectUri: string; state: string | null; error: string } };

/** Validates an authorization request. Used by the consent page and again on approval. */
export async function checkAuthorizeRequest(
  params: URLSearchParams,
): Promise<AuthorizeCheck> {
  const clientId = params.get("client_id") ?? "";
  const client = clientId ? await findClient(clientId) : null;
  if (!client)
    return { ok: false, message: "This app is not registered with Kazi." };

  const redirectUri = params.get("redirect_uri") ?? "";
  if (!client.redirect_uris.some((registered) => redirectUriMatches(registered, redirectUri)))
    return {
      ok: false,
      message: "The return address does not match the app's registration.",
    };

  const state = params.get("state");
  const fail = (error: string, message: string) => ({
    ok: false as const,
    message,
    redirectError: { redirectUri, state, error },
  });

  if (params.get("response_type") !== "code")
    return fail("unsupported_response_type", "Unsupported response type.");
  if (params.get("code_challenge_method") !== "S256")
    return fail("invalid_request", "PKCE with S256 is required.");
  const codeChallenge = params.get("code_challenge") ?? "";
  if (!PKCE_CHALLENGE.test(codeChallenge))
    return fail("invalid_request", "A valid code challenge is required.");

  return {
    ok: true,
    request: {
      clientId: client.client_id,
      clientName: client.client_name,
      redirectUri,
      codeChallenge,
      state,
    },
  };
}

/** Appends OAuth response parameters to the client's redirect URI. */
export function redirectUrlWith(
  redirectUri: string,
  values: Record<string, string | null>,
) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values))
    if (value !== null) url.searchParams.set(key, value);
  return url.toString();
}

export async function issueAuthorizationCode(input: {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
}) {
  const code = randomSecret();
  const { error } = await db.from("ai_connector_auth_codes").insert({
    code_hash: sha256(code),
    client_id: input.clientId,
    user_id: input.userId,
    redirect_uri: input.redirectUri,
    code_challenge: input.codeChallenge,
    expires_at: new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString(),
  });
  if (error) throw new Error(`Could not issue code: ${error.message}`);
  return code;
}

async function mintTokens(userId: string, clientId: string) {
  const accessToken = randomSecret();
  const refreshToken = randomSecret();
  const now = Date.now();
  const { error } = await db.from("ai_connector_tokens").insert({
    user_id: userId,
    client_id: clientId,
    access_token_hash: sha256(accessToken),
    access_expires_at: new Date(now + ACCESS_TOKEN_TTL_MS).toISOString(),
    refresh_token_hash: sha256(refreshToken),
    refresh_expires_at: new Date(now + REFRESH_TOKEN_TTL_MS).toISOString(),
  });
  if (error) throw new Error(`Could not issue tokens: ${error.message}`);
  return tokenResponse(accessToken, refreshToken);
}

function tokenResponse(accessToken: string, refreshToken: string) {
  return {
    access_token: accessToken,
    token_type: "Bearer" as const,
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: CONNECTOR_SCOPE,
  };
}

export type TokenResult =
  | { ok: true; body: ReturnType<typeof tokenResponse> }
  | { ok: false; error: "invalid_grant" | "invalid_request" };

/** Exchanges a single-use authorization code for tokens after checking PKCE. */
export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResult> {
  const { data: row } = await db
    .from("ai_connector_auth_codes")
    .select("code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at, used_at")
    .eq("code_hash", sha256(input.code))
    .maybeSingle();
  if (
    !row ||
    row.client_id !== input.clientId ||
    row.redirect_uri !== input.redirectUri ||
    row.used_at ||
    new Date(row.expires_at).getTime() <= Date.now() ||
    !verifyPkce(input.codeVerifier, row.code_challenge)
  )
    return { ok: false, error: "invalid_grant" };

  // Claim the code atomically so a replayed request cannot mint a second set of tokens.
  const { data: claimed } = await db
    .from("ai_connector_auth_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", row.code_hash)
    .is("used_at", null)
    .select("code_hash");
  if (!claimed?.length) return { ok: false, error: "invalid_grant" };

  return { ok: true, body: await mintTokens(row.user_id, row.client_id) };
}

/** Rotates the refresh token: the presented one stops working as soon as this succeeds. */
export async function refreshAccessToken(input: {
  refreshToken: string;
  clientId: string;
}): Promise<TokenResult> {
  const { data: row } = await db
    .from("ai_connector_tokens")
    .select("id, client_id, refresh_token_hash, refresh_expires_at, revoked_at")
    .eq("refresh_token_hash", sha256(input.refreshToken))
    .maybeSingle();
  if (
    !row ||
    row.client_id !== input.clientId ||
    row.revoked_at ||
    new Date(row.refresh_expires_at).getTime() <= Date.now()
  )
    return { ok: false, error: "invalid_grant" };

  const accessToken = randomSecret();
  const refreshToken = randomSecret();
  const now = Date.now();
  const { data: rotated } = await db
    .from("ai_connector_tokens")
    .update({
      access_token_hash: sha256(accessToken),
      access_expires_at: new Date(now + ACCESS_TOKEN_TTL_MS).toISOString(),
      refresh_token_hash: sha256(refreshToken),
      refresh_expires_at: new Date(now + REFRESH_TOKEN_TTL_MS).toISOString(),
    })
    .eq("id", row.id)
    .eq("refresh_token_hash", row.refresh_token_hash)
    .is("revoked_at", null)
    .select("id");
  if (!rotated?.length) return { ok: false, error: "invalid_grant" };

  return { ok: true, body: tokenResponse(accessToken, refreshToken) };
}

export type ConnectorAuth = {
  tokenId: string;
  clientId: string;
  user: {
    id: string;
    name: string;
    role: UserRole;
    extraPermissions: string[];
  };
};

/**
 * Resolves a bearer access token to the signed-in user it was issued to. The
 * role and active flag are read on every call, so changes take effect at once.
 */
export async function authenticateConnectorRequest(
  request: Request,
): Promise<ConnectorAuth | null> {
  const bearer = request.headers
    .get("authorization")
    ?.match(/^Bearer (.+)$/i)?.[1];
  if (!bearer) return null;

  const { data: token } = await db
    .from("ai_connector_tokens")
    .select("id, user_id, client_id")
    .eq("access_token_hash", sha256(bearer))
    .is("revoked_at", null)
    .gt("access_expires_at", new Date().toISOString())
    .maybeSingle();
  if (!token) return null;

  const { data: user } = await db
    .from("users")
    .select("id, name, role, is_active")
    .eq("id", token.user_id)
    .maybeSingle();
  if (!user || !user.is_active) return null;

  await db
    .from("ai_connector_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", token.id);

  return {
    tokenId: token.id,
    clientId: token.client_id,
    user: {
      id: user.id,
      name: user.name,
      role: user.role as UserRole,
      extraPermissions: await getExtraPermissions(user.id),
    },
  };
}

export type ConnectedApp = {
  clientId: string;
  name: string;
  connectedAt: string;
  lastUsedAt: string | null;
};

/** Active connections for one person, grouped by app. */
export async function listConnectedApps(userId: string): Promise<ConnectedApp[]> {
  const { data } = await db
    .from("ai_connector_tokens")
    .select("client_id, created_at, last_used_at, ai_connector_clients(client_name)")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .gt("refresh_expires_at", new Date().toISOString())
    .order("created_at", { ascending: true });

  const apps = new Map<string, ConnectedApp>();
  for (const row of (data ?? []) as {
    client_id: string;
    created_at: string;
    last_used_at: string | null;
    ai_connector_clients: { client_name: string } | null;
  }[]) {
    const existing = apps.get(row.client_id);
    if (!existing) {
      apps.set(row.client_id, {
        clientId: row.client_id,
        name: row.ai_connector_clients?.client_name ?? "Connected app",
        connectedAt: row.created_at,
        lastUsedAt: row.last_used_at,
      });
    } else if (row.last_used_at && (!existing.lastUsedAt || row.last_used_at > existing.lastUsedAt)) {
      existing.lastUsedAt = row.last_used_at;
    }
  }
  return [...apps.values()];
}

/** Ends every session a person granted to one app. Returns how many were revoked. */
export async function revokeConnectedApp(userId: string, clientId: string) {
  const { data } = await db
    .from("ai_connector_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("client_id", clientId)
    .is("revoked_at", null)
    .select("id");
  return (data ?? []).length as number;
}
