/**
 * Work an automatic update restart must not throw away: a message being typed,
 * a picked photo, a send in flight, a sign-in being completed. Screens hold
 * while they have it; the app only switches to a downloaded update when
 * nothing is held (otherwise it waits for the next time, or for Restart).
 */
const holds = new Set<string>()

export function setUpdateHold(id: string, held: boolean): void {
  if (held) holds.add(id)
  else holds.delete(id)
}

export function updateHeld(): boolean {
  return holds.size > 0
}

let seq = 0

/** Hold for as long as `work` runs, whether or not its screen is still open. */
export async function withUpdateHold<T>(work: () => Promise<T>): Promise<T> {
  const id = `work:${++seq}`
  setUpdateHold(id, true)
  try {
    return await work()
  } finally {
    setUpdateHold(id, false)
  }
}
