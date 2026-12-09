import { supabaseAdmin } from "@/lib/supabase";
import { dailyTimerChannelName } from "@/lib/daily-timer-channel";

/** Tells open tabs for this user to re-read their timer. Server-only. */
export async function broadcastDailyTimerChange(userId: string) {
  const channel = supabaseAdmin.channel(dailyTimerChannelName(userId));
  await channel.send({ type: "broadcast", event: "changed", payload: {} });
  await supabaseAdmin.removeChannel(channel);
}
