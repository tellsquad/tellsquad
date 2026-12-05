import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { Alert } from './notice'
import { useFocusEffect } from 'expo-router'
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import * as Haptics from 'expo-haptics'
import { ApiError } from './api'
import { errorMessage } from './hooks'
import { listenForPause, meteringToLevel, newSpeechWatch, pushLevel } from './speechPause'
import { t } from './i18n'

/** One message's worth; the transcription limits are per bot. */
const MAX_SECONDS = 120
/** Whisper invents a sentence for a blip of silence, so a mis-tap is not sent. */
const MIN_MS = 700
/** Plenty for speech, and small enough to stay well under a megabyte. Metering gives
 *  the level that tells when the speaker has finished. */
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, sampleRate: 16_000, numberOfChannels: 1, bitRate: 32_000, isMeteringEnabled: true }

export type VoiceState = 'idle' | 'recording' | 'working'

/** The live levels for the recording row's bars. Kept outside React state: a reading lands
 *  ten times a second, and only the bars should redraw, not the whole chat around them. */
export type LevelStore = { get: () => number[] | null; subscribe: (onChange: () => void) => () => void }

function levelStore(): LevelStore & { set: (next: number[] | null) => void } {
  let levels: number[] | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => levels,
    set: (next) => {
      levels = next
      listeners.forEach((l) => l())
    },
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => { listeners.delete(onChange) }
    },
  }
}

/** The phone's own reason, which says far more than "Something went wrong" (a server error keeps its message). */
function why(e: unknown): string {
  if (e instanceof ApiError) return errorMessage(e)
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  return m.trim() || errorMessage(e)
}

/** Resolves true once the app is in front again (it pauses while Android asks for the
 *  mic), or false if it is not back within a few seconds. */
function backInFront(ms = 3000): Promise<boolean> {
  if (AppState.currentState === 'active') return Promise.resolve(true)
  return new Promise((resolve) => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return
      clearTimeout(timer)
      sub.remove()
      resolve(true)
    })
    const timer = setTimeout(() => {
      sub.remove()
      resolve(false)
    }, ms)
  })
}

/** Records speech and hands back its text. The text fills the box; it is never sent for the user.
 *  The recording ends by itself when the speaker pauses, or with the tick. */
export function useVoiceInput(transcribe: (uri: string) => Promise<string>, onText: (text: string) => void) {
  const recorder = useAudioRecorder(OPTIONS)
  const [state, setState] = useState<VoiceState>('idle')
  const [seconds, setSeconds] = useState(0)
  /** Recent mic levels for the recording row's bars; null while this phone gives no level. */
  const levels = useRef(levelStore()).current
  const startedAt = useRef(0)
  /** Set from the first tap until the recorder is released, so a second tap does nothing. */
  const active = useRef(false)
  const recording = useRef(false)
  /** Bumped by a cancel, so a start still getting ready, or a recording still being
   *  read, gives up. */
  const attempt = useRef(0)
  /** Counts each time the user leaves this chat. */
  const leaves = useRef(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const release = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    recording.current = false
    active.current = false
    levels.set(null)
    return setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
  }, [levels])

  /** heardNothing: nobody spoke, so nothing is sent to be transcribed. */
  const finish = useCallback(async (heardNothing: boolean) => {
    if (!recording.current) return
    recording.current = false
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    // Leaving the chat or the app while this runs bumps attempt, and the result is dropped.
    const mine = attempt.current
    const held = Date.now() - startedAt.current
    setState('working')
    try {
      await recorder.stop().finally(release)
      if (mine !== attempt.current) return
      const uri = recorder.uri
      if (heardNothing) Alert.alert(t('voice.nothingHeardTitle'), t('voice.nothingHeard'))
      else if (uri && held >= MIN_MS) {
        const text = await transcribe(uri)
        if (mine === attempt.current && text.trim()) onText(text)
      }
    } catch (e) {
      if (mine === attempt.current) {
        console.warn('[voice] transcribe failed', e)
        Alert.alert(t('voice.readFailed'), why(e))
      }
    } finally {
      setState('idle')
    }
  }, [onText, recorder, release, transcribe])

  const cancel = useCallback(async () => {
    attempt.current += 1
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    if (!recording.current) return
    recording.current = false
    setState('idle')
    await recorder.stop().catch(() => undefined)
    await release()
  }, [recorder, release])

  /** The tick. Takes no arguments, so a press event can never pass for "nobody spoke". */
  const stop = useCallback(() => finish(false), [finish])

  const finishRef = useRef(finish)
  finishRef.current = finish

  const start = useCallback(async () => {
    if (active.current) return
    active.current = true
    let mine = ++attempt.current
    try {
      // Asking opens Android's permission screen even when the mic is already allowed,
      // and that pause reads as leaving the app, which cancels this attempt. So ask only
      // when needed, and after asking count the attempt again once the app is back.
      let { granted } = await AudioModule.getRecordingPermissionsAsync()
      if (mine !== attempt.current) {
        await release()
        return
      }
      if (!granted) {
        const left = leaves.current
        granted = (await AudioModule.requestRecordingPermissionsAsync()).granted
        if (granted && (await backInFront()) && left === leaves.current) mine = ++attempt.current
      }
      if (!granted) {
        Alert.alert(t('voice.micOffTitle'), t('voice.micOff'))
        await release()
        return
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      try {
        await recorder.prepareToRecordAsync()
      } catch (e) {
        // A recording left half started (an earlier tap that failed) blocks the next
        // one on Android until it is stopped. Stop it and try once more.
        if (!/already been prepared/i.test(e instanceof Error ? e.message : '')) throw e
        await recorder.stop().catch(() => undefined)
        await recorder.prepareToRecordAsync()
      }
      if (mine !== attempt.current) {
        await release()
        return
      }
      recorder.record()
      void Haptics.selectionAsync().catch(() => undefined)
      recording.current = true
      startedAt.current = Date.now()
      setSeconds(0)
      setState('recording')
      const watch = newSpeechWatch()
      let lastReading = Date.now()
      timer.current = setInterval(() => {
        if (!recording.current) return
        const now = Date.now()
        const s = (now - startedAt.current) / 1000
        setSeconds(Math.floor(s))
        if (s >= MAX_SECONDS) {
          void finishRef.current(false)
          return
        }
        let level: number | null = null
        try {
          level = meteringToLevel(recorder.getStatus().metering)
        } catch {
          // No level from this phone: the tick still ends the recording.
        }
        if (level === null) {
          lastReading = now
          return
        }
        levels.set(pushLevel(levels.get() ?? [], level))
        const verdict = listenForPause(watch, level, now - lastReading)
        lastReading = now
        if (verdict !== 'listening') void finishRef.current(verdict === 'silent')
      }, 100)
    } catch (e) {
      await release()
      console.warn('[voice] start failed', e)
      Alert.alert(t('voice.startFailed'), why(e))
    }
  }, [recorder, release, levels])

  // The microphone never stays on behind the user's back: leaving the chat, covering it
  // with another screen or leaving the app all drop the recording.
  useFocusEffect(useCallback(() => () => {
    leaves.current += 1
    void cancel()
  }, [cancel]))
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') void cancel()
    })
    return () => sub.remove()
  }, [cancel])

  return { state, seconds, levels, start, stop, cancel }
}
