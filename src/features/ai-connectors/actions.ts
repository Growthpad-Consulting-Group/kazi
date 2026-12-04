"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { revalidatePath } from "next/cache";
import { authOptions } from "@/lib/auth";
import {
  checkAuthorizeRequest,
  issueAuthorizationCode,
  listConnectedApps,
  publicBaseUrl,
  redirectUrlWith,
  revokeConnectedApp,
} from "@/lib/ai-connectors/oauth";

async function requireUserId() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthenticated");
  return session.user.id as string;
}

/** Called from the consent screen. The request is validated again before a code is issued. */
export async function approveConnectorAuthorization(formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const params = new URLSearchParams();
  for (const key of [
    "client_id",
    "redirect_uri",
    "response_type",
    "code_challenge",
    "code_challenge_method",
    "state",
  ]) {
    const value = formData.get(key);
    if (typeof value === "string" && value) params.set(key, value);
  }

  const check = await checkAuthorizeRequest(params);
  if (!check.ok) {
    if ("redirectError" in check)
      redirect(
        redirectUrlWith(check.redirectError.redirectUri, {
          error: check.redirectError.error,
          state: check.redirectError.state,
        }),
      );
    throw new Error(check.message);
  }

  if (formData.get("decision") !== "allow")
    redirect(
      redirectUrlWith(check.request.redirectUri, {
        error: "access_denied",
        state: check.request.state,
      }),
    );

  const code = await issueAuthorizationCode({
    clientId: check.request.clientId,
    userId: session.user.id as string,
    redirectUri: check.request.redirectUri,
    codeChallenge: check.request.codeChallenge,
  });
  redirect(
    redirectUrlWith(check.request.redirectUri, {
      code,
      state: check.request.state,
    }),
  );
}

/** Connected apps for the signed-in person, plus the server address to paste into the app. */
export async function getConnectedApps() {
  const userId = await requireUserId();
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const origin = host ? `${requestHeaders.get("x-forwarded-proto") ?? "https"}://${host}` : undefined;
  const base = publicBaseUrl(origin);
  return {
    mcpUrl: `${base}/api/mcp`,
    apps: await listConnectedApps(userId),
  };
}

export async function disconnectConnectedApp(clientId: string) {
  const userId = await requireUserId();
  if (typeof clientId !== "string" || !clientId) throw new Error("Unknown app");
  const revoked = await revokeConnectedApp(userId, clientId);
  revalidatePath("/settings/profile");
  return revoked;
}
