/**
 * When a notification was last tapped. A restart into a downloaded update waits for this:
 * the tap's chat would be lost if the app restarted right after it.
 */
let openedAt = 0

export function markPushOpened(at = Date.now()): void {
  openedAt = at
}

export const pushOpenedSince = (since: number): boolean => openedAt >= since
