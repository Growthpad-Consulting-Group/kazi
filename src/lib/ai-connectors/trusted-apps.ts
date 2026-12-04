/**
 * Recognises the assistant apps Kazi knows by where they send people back to.
 * The name an app gives itself during registration is not trusted, because anyone
 * can register an app under any name. Only the redirect host is checked.
 */
const VERIFIED_HOSTS: Record<string, string> = {
  "claude.ai": "Claude",
  "chatgpt.com": "ChatGPT",
};

export type RedirectTrust =
  | { kind: "verified"; host: string; appName: string }
  | { kind: "local"; host: string }
  | { kind: "unverified"; host: string };

export function classifyRedirect(redirectUri: string): RedirectTrust {
  const url = new URL(redirectUri);
  const host = url.host;
  if (url.protocol === "https:" && VERIFIED_HOSTS[url.hostname])
    return { kind: "verified", host, appName: VERIFIED_HOSTS[url.hostname] };
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    return { kind: "local", host };
  return { kind: "unverified", host };
}
