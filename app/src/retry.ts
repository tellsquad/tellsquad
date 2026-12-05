/**
 * When a screen whose load failed tries again by itself (src/hooks.ts). No connection: every
 * 8 seconds, so the error clears soon after the network is back. A server that answered with an
 * error: 8 s, then twice as long each time up to a minute. An answer that will not change by
 * asking again (not allowed, gone): never. It used to ask every 8 seconds whatever the answer,
 * for as long as the screen stayed open.
 */
const FIRST_MS = 8_000
const LONGEST_MS = 60_000

/** `status` 0: the request never got an answer. `fails`: failures in a row, this one included. Null: stop. */
export function retryDelayMs(status: number, fails: number): number | null {
  if (status === 403 || status === 404 || status === 410) return null
  if (status === 0) return FIRST_MS
  return Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.max(0, Math.min(fails, 10) - 1))
}

/**
 * A screen that asks again and again (an open chat, every 2 seconds while a reply runs): how
 * long to wait at least after `fails` failures in a row. It kept its full pace against a
 * server that was down, which is when the server least needs it.
 */
export function pollBackoffMs(fails: number): number {
  return fails <= 0 ? 0 : Math.min(30_000, 2_000 * 2 ** Math.min(fails - 1, 6))
}
