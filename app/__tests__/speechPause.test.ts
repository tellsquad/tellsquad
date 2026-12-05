import { LEVEL_BARS, levelBarHeight, listenForPause, meteringToLevel, newSpeechWatch, pushLevel, type SpeechVerdict } from '../src/speechPause'

// The same cases as the web app's chatVoice.test.ts, since the detector is a copy.
describe('listenForPause', () => {
  const ROOM = 0.002
  const VOICE = 0.08
  function feed(levels: number[], stepMs = 100): SpeechVerdict[] {
    const watch = newSpeechWatch()
    return levels.map((level) => listenForPause(watch, level, stepMs))
  }
  const repeat = (level: number, ms: number) => Array<number>(Math.round(ms / 100)).fill(level)

  it('finishes 1.5 seconds after the speaker stops', () => {
    const verdicts = feed([...repeat(ROOM, 500), ...repeat(VOICE, 2000), ...repeat(ROOM, 1500)])
    expect(verdicts.at(-2)).toBe('listening')
    expect(verdicts.at(-1)).toBe('finished')
  })
  it('keeps listening through a short pause between sentences', () => {
    const verdicts = feed([...repeat(VOICE, 1000), ...repeat(ROOM, 1000), ...repeat(VOICE, 1000), ...repeat(ROOM, 1000)])
    expect(verdicts).not.toContain('finished')
  })
  it('does not end on a cough or a click', () => {
    const verdicts = feed([...repeat(ROOM, 300), ...repeat(VOICE, 200), ...repeat(ROOM, 3000)])
    expect(verdicts).not.toContain('finished')
  })
  it('hears speech over a noisy room and waits for the room level again', () => {
    const noise = 0.03
    const verdicts = feed([...repeat(noise, 1000), ...repeat(0.15, 1500), ...repeat(noise, 1500)])
    expect(verdicts.slice(0, 10)).not.toContain('finished')
    expect(verdicts.at(-1)).toBe('finished')
  })
  it('treats steady room noise as nobody speaking', () => {
    expect(feed(repeat(0.03, 9000))).not.toContain('finished')
  })
  it('gives up after 10 seconds when nobody speaks', () => {
    const verdicts = feed(repeat(ROOM, 10_000))
    expect(verdicts.at(-2)).toBe('listening')
    expect(verdicts.at(-1)).toBe('silent')
  })
  it('never gives up on a meter that reads exactly nothing, since it may be broken', () => {
    expect(feed(repeat(0, 30_000))).not.toContain('silent')
  })
  it('counts a long gap from a background tab as one second at most', () => {
    const watch = newSpeechWatch()
    listenForPause(watch, ROOM, 100)
    listenForPause(watch, VOICE, 100)
    expect(listenForPause(watch, VOICE, 60_000)).toBe('listening')
    expect(watch.spokenMs).toBe(1100)
  })
  it('does not end on the gaps between words in a background tab', () => {
    // Read once a second, a quiet reading can land between two words while speech goes on.
    expect(feed([ROOM, VOICE, ROOM, ROOM, VOICE, ROOM, ROOM, VOICE], 1000)).not.toContain('finished')
  })
  it('still finishes in a background tab once the speaker has been quiet for a while', () => {
    const verdicts = feed([ROOM, VOICE, ...Array<number>(6).fill(ROOM)], 1000)
    expect(verdicts.at(-2)).toBe('listening')
    expect(verdicts.at(-1)).toBe('finished')
  })
  it('catches up with someone who starts talking before the first reading', () => {
    const syllables = Array.from({ length: 20 }, (_, i) => (i % 4 === 3 ? 0.01 : VOICE))
    const verdicts = feed([...syllables, ...repeat(ROOM, 1500)])
    expect(verdicts.at(-1)).toBe('finished')
  })
  it('never throws away a recording that had anything loud in it', () => {
    expect(feed([...repeat(VOICE, 500), ...repeat(ROOM, 15_000)])).not.toContain('silent')
  })
  it('keeps listening in a loud room rather than guessing', () => {
    expect(feed(repeat(0.03, 15_000))).toEqual(Array(150).fill('listening'))
  })
  it('does not cut off speech that carries on more softly', () => {
    const verdicts = feed([...repeat(ROOM, 500), ...repeat(VOICE, 1000), ...repeat(0.008, 5000)])
    expect(verdicts).not.toContain('finished')
  })
  it('never throws away steady quiet speech as silence', () => {
    expect(feed([...repeat(0.015, 12_000)])).not.toContain('silent')
  })
  it('finishes for someone talking steadily from the very first reading', () => {
    expect(feed([...repeat(VOICE, 2000), ...repeat(ROOM, 1500)]).at(-1)).toBe('finished')
  })
  it('never throws away a whisper that stands out from a very quiet room', () => {
    expect(feed([...repeat(0.001, 500), ...repeat(0.004, 12_000)])).not.toContain('silent')
  })
  it('ends on a perfectly steady soft sound only after the room estimate catches up with it', () => {
    const verdicts = feed([...repeat(ROOM, 500), ...repeat(VOICE, 1000), ...repeat(0.008, 12_000)])
    expect(verdicts.slice(0, 80)).not.toContain('finished')
    expect(verdicts).toContain('finished')
  })
  it('still finishes after noise suppression reads exactly zero for a moment', () => {
    // Levels from a real Chrome run: room, speech with two zero readings, then near silence.
    const verdicts = feed([...repeat(0.0008, 1000), 0.35, 0.3, 0.24, 0, 0, 0.48, 0.34, 0.22, 0.18, 0.3, 0.1, ...repeat(0.0002, 1500)])
    expect(verdicts.at(-1)).toBe('finished')
  })
  it('gives up on a room that noise suppression keeps just above zero', () => {
    expect(feed(repeat(0.00005, 10_000)).at(-1)).toBe('silent')
  })
  it('ignores readings that are not numbers', () => {
    const watch = newSpeechWatch()
    expect(listenForPause(watch, Number.NaN, 100)).toBe('listening')
    expect(watch.waitedMs).toBe(0)
  })
})

describe('meteringToLevel', () => {
  it('reads -160, the recorder\'s nothing at all, as zero', () => {
    expect(meteringToLevel(-160)).toBe(0)
  })
  it('turns dB into a level', () => {
    expect(meteringToLevel(0)).toBeCloseTo(1)
    expect(meteringToLevel(-20)).toBeCloseTo(0.1)
  })
  it('gives no reading when the recorder has none', () => {
    expect(meteringToLevel(undefined)).toBeNull()
    expect(meteringToLevel(Number.NaN)).toBeNull()
  })
  it('ends a recording from Android peaks: speech, then a quiet room', () => {
    const peaks = [-160, -52, -50, -51, -12, -8, -15, -40, -10, -9, -14, -11, ...Array(15).fill(-50)]
    const watch = newSpeechWatch()
    const verdicts = peaks.map((db) => listenForPause(watch, meteringToLevel(db) ?? 0, 100))
    expect(verdicts.at(-1)).toBe('finished')
  })
  const fromDb = (dbs: number[]) => {
    const watch = newSpeechWatch()
    return dbs.map((db) => listenForPause(watch, meteringToLevel(db) ?? 0, 100))
  }
  it('never throws quiet Android speech away as silence, even from the first reading', () => {
    expect(fromDb(Array(120).fill(-38))).not.toContain('silent')
    expect(fromDb(Array(120).fill(-32))).not.toContain('silent')
  })
  it('finishes quiet Android speech once the room goes quiet', () => {
    const dbs = [-58, -57, ...Array(10).fill(0).map((_, i) => (i % 3 === 2 ? -45 : -36)), ...Array(16).fill(-58)]
    expect(fromDb(dbs).at(-1)).toBe('finished')
  })
  it('gives up when an Android phone hears only a quiet room', () => {
    expect(fromDb(Array(100).fill(-58)).at(-1)).toBe('silent')
  })
})

// The same cases as the web app's recording-bar tests.
describe('recording bars', () => {
  it('draws nothing for silence and grows with the voice, capped at full height', () => {
    expect(levelBarHeight(0)).toBe(0)
    expect(levelBarHeight(0.001)).toBe(0)
    expect(levelBarHeight(Number.NaN)).toBe(0)
    expect(levelBarHeight(0.1)).toBeGreaterThan(levelBarHeight(0.01))
    expect(levelBarHeight(0.01)).toBeGreaterThan(0)
    expect(levelBarHeight(1)).toBe(1)
  })

  it('keeps the newest readings on the right and never grows past the bar count', () => {
    let bars: number[] = []
    for (let i = 0; i < LEVEL_BARS + 5; i++) bars = pushLevel(bars, i === LEVEL_BARS + 4 ? 1 : 0)
    expect(bars).toHaveLength(LEVEL_BARS)
    expect(bars[LEVEL_BARS - 1]).toBe(1)
    expect(bars.slice(0, -1).every((h) => h === 0)).toBe(true)
  })
})
