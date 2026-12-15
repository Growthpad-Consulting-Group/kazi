import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  callbacks: [] as {
    broadcast?: () => void;
    status?: (status: string) => void;
  }[],
  removeChannel: vi.fn(async () => "ok"),
  channelCalls: 0,
}));

vi.mock("@/lib/supabase-browser", () => ({
  supabaseBrowser: {
    channel: () => {
      store.channelCalls += 1;
      const entry: { broadcast?: () => void; status?: (s: string) => void } =
        {};
      store.callbacks.push(entry);
      const chain = {
        on: (_type: string, _filter: unknown, cb: () => void) => {
          entry.broadcast = cb;
          return chain;
        },
        subscribe: (cb: (s: string) => void) => {
          entry.status = cb;
          return chain;
        },
      };
      return chain;
    },
    removeChannel: store.removeChannel,
  },
}));

import {
  RECONNECT_READ_GAP_MS,
  subscribeToDailyTimer,
} from "./timer-realtime";

describe("subscribeToDailyTimer", () => {
  beforeEach(() => {
    store.callbacks.length = 0;
    store.channelCalls = 0;
    store.removeChannel.mockClear();
    vi.useRealTimers();
  });

  it("shares one channel between listeners on the same timer", () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = subscribeToDailyTimer("daily-timer-x", a);
    const stopB = subscribeToDailyTimer("daily-timer-x", b);

    expect(store.channelCalls).toBe(1);
    store.callbacks[0].broadcast?.();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    stopA();
    expect(store.removeChannel).not.toHaveBeenCalled();
    stopB();
    expect(store.removeChannel).toHaveBeenCalledTimes(1);
  });

  it("does not read on the first connection", () => {
    const a = vi.fn();
    subscribeToDailyTimer("daily-timer-y", a);
    store.callbacks[0].status?.("SUBSCRIBED");
    expect(a).not.toHaveBeenCalled();
  });

  it("reads again after a reconnect, but not in a flapping loop", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const a = vi.fn();
    subscribeToDailyTimer("daily-timer-z", a);
    const status = store.callbacks[0].status!;

    status("SUBSCRIBED");
    status("CHANNEL_ERROR");
    status("SUBSCRIBED");
    expect(a).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(1_000);
      status("CHANNEL_ERROR");
      status("SUBSCRIBED");
    }
    expect(a).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(RECONNECT_READ_GAP_MS);
    status("SUBSCRIBED");
    expect(a).toHaveBeenCalledTimes(2);
  });
});
