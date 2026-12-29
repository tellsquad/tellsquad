/*
 * Makes sure a tap on a chat row actually opens the chat.
 *
 * Expo Router 58 queues `router.push` and applies it after the next commit, and its reducer
 * drops an action silently in a release build when no navigator takes it. When that happened the
 * tap had already hidden the row's unread count (src/alertReads.ts noteChatOpening), so the
 * person saw the count vanish and stayed on the list.
 *
 * So a tap is watched: if the screen the tap came from is still the one on show a moment later,
 * nothing was applied, and the chat is asked for once more with `router.navigate`. That retry is
 * safe even when the first push did land late, because the router reduces actions in order and a
 * NAVIGATE to the chat route that is already on top reuses it rather than stacking a second one.
 * If the second ask lands nowhere either, `giveUp` runs so the count comes back at once instead
 * of 75 s later.
 */

/** How long a tap's navigation gets to change the screen before it is asked for again. */
export const CHAT_OPEN_CHECK_MS = 1_000

// The pathname on show, kept by <ChatOpenPathTracker /> in the root layout. Null until it has
// rendered: then there is no way to tell, and taps are not watched.
let currentPath: string | null = null
// Bumped on every change of screen. A tap is judged by whether the screen changed at all since it,
// not by where it is now: open-then-back inside the window ends on the same path, and asking for
// the chat again then would drag the person back into a chat they just left.
let moves = 0
// How many times each chat has come on screen (the chat screen reports it on focus). A tap whose
// chat has not come up since went nowhere, whatever else the screen did meanwhile.
const shown = new Map<string, number>()

type Watch = {
  key: string
  fromChat: boolean
  timer: ReturnType<typeof setTimeout>
  movesAtTap: number
  shownAtTap: number
  giveUp: () => void
}
let watching: Watch | null = null

export function noteCurrentPath(path: string): void {
  if (path === currentPath) return
  currentPath = path
  moves++
}

/** The chat screen for `key` came on screen. */
export function noteChatShown(key: string): void {
  shown.set(key, (shown.get(key) ?? 0) + 1)
}

function arrived(w: Watch): boolean {
  return (shown.get(w.key) ?? 0) !== w.shownAtTap
}

/**
 * True when this chat was tapped a moment ago and the screen has not changed since: a second tap
 * on it should ask with `router.navigate`, which cannot stack a second copy of the chat.
 */
export function chatOpenPending(key: string): boolean {
  return watching !== null && !watching.fromChat && watching.key === key && moves === watching.movesAtTap
}

/**
 * The chat `key` was tapped and asked for. `retry` asks for it again (idempotent once it is on
 * top); `giveUp` undoes what the tap did ahead of the chat opening.
 */
export function watchChatOpen(key: string, retry: () => void, giveUp: () => void): void {
  const previous = watching
  watching = null
  if (previous) {
    clearTimeout(previous.timer)
    // The same chat again before the screen moved: this tap carries on for that one (its row
    // already shows no count, so it holds nothing of its own to give back). Otherwise a tap whose
    // chat never came up went nowhere, and its count should not wait 75 s to come back.
    if (arrived(previous)) {
      // Its chat came up: the chat takes over its count, nothing to give back or carry on.
    } else if (moves === previous.movesAtTap && previous.key === key) {
      const own = giveUp
      giveUp = () => {
        previous.giveUp()
        own()
      }
    } else previous.giveUp()
  }
  const from = currentPath
  if (from === null) return
  // From a chat on screen (the Mac list beside it), a NAVIGATE to the chat route would turn that
  // chat into the tapped one instead of opening it, so it is not asked for again there: a tap that
  // goes nowhere only gets its count back.
  const fromChat = from.startsWith('/chat/')
  let retried = fromChat
  const me: Watch = { key, fromChat, timer: setTimeout(check, CHAT_OPEN_CHECK_MS), movesAtTap: moves, shownAtTap: shown.get(key) ?? 0, giveUp }
  watching = me
  function check() {
    if (watching !== me) return
    // The tapped chat came up, even with no change of path (its live chat over an earlier session
    // of it, both at /chat/<key>): it takes over the count.
    if (arrived(me)) {
      watching = null
      return
    }
    // Anything that moved the screen settles it. The tapped chat came up: it takes over the count.
    // It did not (the person switched tab, or opened another chat, while the push was lost): the
    // count comes back, and the chat is not asked for again over where they went.
    if (moves !== me.movesAtTap) {
      watching = null
      if (!arrived(me)) me.giveUp()
      return
    }
    if (!retried) {
      retried = true
      retry()
      me.timer = setTimeout(check, CHAT_OPEN_CHECK_MS)
      return
    }
    watching = null
    me.giveUp()
  }
}

/** For tests. */
export function resetChatOpen(): void {
  if (watching) clearTimeout(watching.timer)
  watching = null
  currentPath = null
  moves = 0
  shown.clear()
}
