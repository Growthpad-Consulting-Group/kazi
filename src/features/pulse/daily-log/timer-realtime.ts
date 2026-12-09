import { supabaseBrowser } from "@/lib/supabase-browser";

/**
 * Calls `onChange` whenever the shared timer on `channelName` changes on any
 * device, and again after a reconnect, since changes sent while offline are not
 * replayed. The channel name comes from the timer API. Returns a function that
 * stops listening.
 */
export function subscribeToDailyTimer(channelName: string, onChange: () => void) {
  let connectedBefore = false;
  const channel = supabaseBrowser
    .channel(channelName)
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
