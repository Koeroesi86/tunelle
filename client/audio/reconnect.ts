const maxReconnectDelay = 30_000;

/** The pause before a station is asked again, which grows with each attempt that did not last */
export const reconnectDelay = (attempt: number) => Math.min(1000 * 2 ** attempt, maxReconnectDelay);

/** A station that plays this long without a break is healthy again: one that drops sooner keeps its growing pause, as a reconnect replays the burst it sends on connect */
export const stableAfter = 20_000;
