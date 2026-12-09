import { createHmac } from "node:crypto";

/**
 * The realtime channel for one user's shared timer. The name is an HMAC of the
 * user id, keyed with a server-only secret, so it can't be guessed. The server
 * sends it only to that user (in the timer API response). Server-only.
 */
export function dailyTimerChannelName(userId: string) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  const digest = createHmac("sha256", key).update(`daily-timer:${userId}`).digest("hex");
  return `daily-timer-${digest.slice(0, 40)}`;
}
