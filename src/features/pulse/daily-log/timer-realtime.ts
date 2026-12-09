import { supabaseBrowser } from "@/lib/supabase-browser";
import { dailyTimerChannelName } from "@/lib/daily-timer-channel";

/**
 * Calls `onChange` whenever the user's shared timer changes on any device, and
 * again after a reconnect, since changes sent while offline are not replayed.
 * Returns a function that stops listening.
 */
export function subscribeToDailyTimer(userId: string, onChange: () => void) {
  let connectedBefore = false;
  const channel = supabaseBrowser
    .channel(dailyTimerChannelName(userId))
    .on("broadcast", { event: "changed" }, () => onChange())
    .subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (connectedBefore) onChange();
      connectedBefore = true;
    });
  return () => {
    void supabaseBrowser.removeChannel(channel);
  };
}
