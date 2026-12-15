import { supabaseBrowser } from "@/lib/supabase-browser";

/** Minimum gap between reads caused by reconnects, so a flapping channel can't cause a read loop. */
export const RECONNECT_READ_GAP_MS = 10_000;

type SharedSubscription = {
  listeners: Set<() => void>;
  remove: () => void;
};

// One realtime channel per topic per tab. Several components can listen to the
// same timer, and the client reuses one channel per topic, so each callback is
// wired up only once.
const subscriptions = new Map<string, SharedSubscription>();

function openSubscription(channelName: string): SharedSubscription {
  const listeners = new Set<() => void>();
  let connectedBefore = false;
  let lastReconnectRead = 0;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const channel = supabaseBrowser
    .channel(channelName)
    .on("broadcast", { event: "changed" }, notify)
    .subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (!connectedBefore) {
        connectedBefore = true;
        return;
      }
      // Reconnected: changes sent while offline are not replayed, so re-read.
      // A flapping connection re-subscribes repeatedly, so space these reads out.
      const now = Date.now();
      if (now - lastReconnectRead < RECONNECT_READ_GAP_MS) return;
      lastReconnectRead = now;
      notify();
    });
  return {
    listeners,
    remove: () => {
      void supabaseBrowser.removeChannel(channel);
    },
  };
}

/**
 * Calls `onChange` whenever the shared timer on `channelName` changes on any
 * device, and again after a reconnect. The channel name comes from the timer
 * API. Returns a function that stops listening.
 */
export function subscribeToDailyTimer(
  channelName: string,
  onChange: () => void,
) {
  let subscription = subscriptions.get(channelName);
  if (!subscription) {
    subscription = openSubscription(channelName);
    subscriptions.set(channelName, subscription);
  }
  const current = subscription;
  current.listeners.add(onChange);
  return () => {
    current.listeners.delete(onChange);
    if (current.listeners.size > 0) return;
    if (subscriptions.get(channelName) === current)
      subscriptions.delete(channelName);
    current.remove();
  };
}
