// When a spoken message is over. A copy of listenForPause in the web app's
// src/lib/voice/chatVoice.ts (this app is its own package); change both together.

/** A pause this long after speech ends the recording, and the text is fetched straight away. */
export const PAUSE_ENDS_SPEECH_MS = 1500
/** Speech has to last this long before a pause counts, so a cough or a click does not end it. */
export const SPEECH_BEFORE_PAUSE_MS = 300
/** Nobody spoke for this long: stop without sending anything, so silence is never transcribed. */
export const NO_SPEECH_GIVE_UP_MS = 10_000
/** One reading vouches for this much of a pause at most. A background tab reads about once a
 *  second, and one quiet reading there may only be the gap between two words. */
const QUIET_PER_READING_MS = 250
/** Below this a sound counts as quiet in any room (RMS of -1..1 samples, about -40 dB). */
const QUIET_LEVEL = 0.01
/** Speech has to stand this far above the room's own background noise. */
const ABOVE_ROOM = 2.5
/** Below this a sound is a pause in any room (about -54 dB). Noise suppression can read
 *  exactly zero for a moment, so the room's own level alone cannot be the yardstick. */
const SILENT_LEVEL = 0.002
/** A meter that only ever reads exactly nothing is not working, so it cannot say nobody spoke. */
const ANY_SOUND = 0
/** Anything louder may have been someone talking quietly, so the recording is never thrown away as silent. */
const MAYBE_SPOKE = 0.005

export type SpeechWatch = { room: number | null; loudest: number; aboveRoom: boolean; spokenMs: number; quietMs: number; waitedMs: number }
export type SpeechVerdict = 'listening' | 'finished' | 'silent'

export function newSpeechWatch(): SpeechWatch {
  return { room: null, loudest: 0, aboveRoom: false, spokenMs: 0, quietMs: 0, waitedMs: 0 }
}

/** Feed one mic reading taken stepMs after the last. 'finished' once the speaker has
 *  paused after speaking, 'silent' when nobody has spoken at all. Anything it cannot
 *  judge stays 'listening', which leaves the user to tap the mic as before. */
export function listenForPause(watch: SpeechWatch, level: number, stepMs: number): SpeechVerdict {
  if (!Number.isFinite(level) || level < 0) return 'listening'
  // A tab in the background is woken about once a second; never count more than that.
  const step = Math.min(Math.max(0, stepMs), 1000)
  watch.waitedMs += step
  watch.loudest = Math.max(watch.loudest, level)
  // The room's own noise: the first reading comes before anyone can start talking.
  // It drops at once to anything quieter and rises slowly while nobody talks.
  const room = watch.room ?? level
  if (level >= Math.max(QUIET_LEVEL, room * ABOVE_ROOM)) {
    watch.aboveRoom = true
    watch.spokenMs += step
    watch.quietMs = 0
  } else if (level < Math.max(SILENT_LEVEL, room * ABOVE_ROOM)) {
    // Far quieter than a loud start: that start was someone already talking, not the room.
    if (room >= QUIET_LEVEL && level * ABOVE_ROOM <= room) watch.spokenMs = Math.max(watch.spokenMs, watch.waitedMs - step)
    // An exact zero is a gap in the readings (noise suppression, a recorder's first
    // reading), not the room; taken as the room it makes any hiss look like speech.
    if (level > 0) watch.room = level < room ? level : room + (level - room) * 0.05
    if (watch.spokenMs >= SPEECH_BEFORE_PAUSE_MS) watch.quietMs += Math.min(step, QUIET_PER_READING_MS)
  } else {
    // Softer than speech but clearly above the room: someone may still be talking
    // quietly, so this is no pause. The room only creeps up, in case it got louder.
    watch.aboveRoom = true
    watch.quietMs = 0
    watch.room = room + (level - room) * 0.003
  }
  if (watch.spokenMs >= SPEECH_BEFORE_PAUSE_MS) return watch.quietMs >= PAUSE_ENDS_SPEECH_MS ? 'finished' : 'listening'
  // Silent only if nothing ever stood out from the room and it all stayed very quiet.
  const nobodySpoke = !watch.aboveRoom && watch.loudest > ANY_SOUND && watch.loudest < MAYBE_SPOKE
  return nobodySpoke && watch.waitedMs >= NO_SPEECH_GIVE_UP_MS ? 'silent' : 'listening'
}

/** The recorder's metering in dB as a 0..1 level like the web reads. -160 is the
 *  recorder's "nothing at all". Android reports the loudest moment since the last
 *  reading, a little above the average the thresholds were set for. It is used as
 *  it is: that errs towards hearing speech, so a noisy room waits for the tick
 *  rather than quiet speech ever being taken for silence. */
export function meteringToLevel(db: number | undefined): number | null {
  if (typeof db !== 'number' || !Number.isFinite(db)) return null
  if (db <= -159) return 0
  return Math.pow(10, Math.min(db, 0) / 20)
}

// Same as the web app's chatVoice.ts bar helpers; change both together.
/** How many bars the recording row draws, newest on the right. */
export const LEVEL_BARS = 12

/** A mic reading as a bar height from 0 to 1. Speech mostly reads 0.02 to 0.2, so the
 *  square root keeps quiet talkers visible without loud ones hitting the top at once. */
export function levelBarHeight(level: number): number {
  if (!Number.isFinite(level) || level <= SILENT_LEVEL) return 0
  return Math.min(1, Math.sqrt(level / 0.12))
}

/** The bar heights after one more reading: drop the oldest, add the newest. */
export function pushLevel(bars: readonly number[], level: number): number[] {
  return [...bars.slice(-(LEVEL_BARS - 1)), levelBarHeight(level)]
}
