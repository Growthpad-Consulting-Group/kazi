/**
 * Realtime channel that signals a change to someone's shared daily-log timer.
 * The message carries no data: clients re-read the timer when they hear it.
 * Kept free of server imports so browser code can use it too.
 */
export function dailyTimerChannelName(userId: string) {
  return `daily-timer-${userId}`;
}
