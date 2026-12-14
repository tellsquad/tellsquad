import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { ApiError } from './api'
import { readCache, writeCache } from './cache'
import { t } from './i18n'
import { onAppTimeZoneChange } from './timeZone'
import { pollBackoffMs, retryDelayMs } from './retry'
import { appAwake, onAwake } from './awake'

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  return t('error.generic')
}

/**
 * Load once on mount and on every focus; `reload()` for pull to refresh.
 * Keeps the last good data on a failed refresh. With `pollMs`, also reloads
 * quietly on that interval while the screen is focused (a failed poll shows no
 * error; the next one or a pull to refresh will).
 */

export function useLoad<T>(fn: () => Promise<T>, opts: { cacheKey?: string; pollMs?: number } = {}) {
  const cacheKey = opts.cacheKey
  // Seeded from the phone's last good copy, so the screen has content before the network answers.
  const [data, setDataState] = useState<T | null>(() => (cacheKey ? readCache<T>(cacheKey) : null))
  const cacheRef = useRef(cacheKey)
  cacheRef.current = cacheKey
  const setData = useCallback((next: T | null | ((prev: T | null) => T | null)) => {
    setDataState((prev) => {
      const value = typeof next === 'function' ? (next as (p: T | null) => T | null)(prev) : next
      // The same object as before (an unchanged poll): already saved, and nothing to draw.
      if (cacheRef.current && value !== null && value !== prev) writeCache(cacheRef.current, value)
      return value
    })
  }, [])
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const fnRef = useRef(fn)
  fnRef.current = fn

  // Background loads (polling, retrying after an error) never stack on a slow one, and
  // only the newest load may set what the screen shows.
  const pending = useRef(0)
  const latest = useRef(0)
  // The last failure and how many came in a row, for when to try again (src/retry.ts).
  const failure = useRef({ status: 0, count: 0 })
  const [failSeq, setFailSeq] = useState(0)
  const [stale, setStale] = useState(false)
  // Refreshes waiting for a load asked for after them (`after`: the newest load id when asked).
  // Any such load whose answer is shown settles them, also a focus load that overtook their own;
  // one already on its way when they were asked may have started too early, so it does not.
  const waiters = useRef<{ after: number; resolve: (landed: boolean) => void }[]>([])
  const refreshAfter = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      for (const w of waiters.current.splice(0)) w.resolve(false)
    }
  }, [])
  const settle = (id: number, landed: boolean) => {
    if (!waiters.current.length) return
    waiters.current = waiters.current.filter((w) => {
      if (id <= w.after) return true
      w.resolve(landed)
      return false
    })
  }
  // True: this load's answer is now on screen.
  const run = useCallback(async (asRefresh: boolean, quiet = false): Promise<boolean> => {
    if (quiet && pending.current > 0) return false
    const id = ++latest.current
    pending.current++
    if (asRefresh) setRefreshing(true)
    try {
      const value = await fnRef.current()
      if (id !== latest.current) return false
      failure.current = { status: 0, count: 0 }
      setStale(false)
      setData(value)
      setError(null)
      settle(id, true)
      return true
    } catch (e) {
      if (id === latest.current) failure.current = { status: e instanceof ApiError ? e.status : 0, count: failure.current.count + 1 }
      // A load the person asked for failed anew: the retry timer below starts over (it may have
      // stopped on a "not found", and this failure may be one worth retrying).
      if (id === latest.current && !quiet) setFailSeq((n) => n + 1)
      // Polls failing one after another: the list on screen is getting old, and should say so.
      if (id === latest.current && quiet && failure.current.count >= 2) setStale(true)
      // A 401 already sent the app to sign-in; nothing to show here.
      if (id === latest.current && !quiet && !(e instanceof ApiError && e.status === 401)) setError(errorMessage(e))
      if (id === latest.current) settle(id, false)
      return false
    } finally {
      pending.current--
      if (asRefresh) setRefreshing(false)
      if (refreshAfter.current && pending.current === 0) {
        refreshAfter.current = false
        if (mountedRef.current) void run(false, true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const refresh = useCallback((): Promise<boolean> => {
    if (!mountedRef.current) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      waiters.current.push({ after: latest.current, resolve })
      if (pending.current > 0) refreshAfter.current = true
      else void run(false, true)
    })
  }, [run])

  useFocusEffect(
    useCallback(() => {
      void run(false)
    }, [run]),
  )

  // A load that failed (no connection) tries again on its own while the screen is open,
  // so the error clears by itself once the network is back. Polled screens already do.
  const failed = error !== null
  useFocusEffect(
    useCallback(() => {
      if (!failed || opts.pollMs) return undefined
      let alive = true
      let timer: ReturnType<typeof setTimeout> | null = null
      const again = () => {
        const wait = retryDelayMs(failure.current.status, failure.current.count)
        if (!alive || wait === null) return
        // In the background nobody sees the error: wait for the app to come back (below).
        timer = setTimeout(() => (appAwake() ? void run(false, true).then(again) : again()), wait)
      }
      again()
      return () => {
        alive = false
        if (timer) clearTimeout(timer)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [failed, failSeq, run, opts.pollMs]),
  )

  const pollMs = opts.pollMs ?? 0
  useFocusEffect(
    useCallback(() => {
      if (!pollMs) return undefined
      // The focus load above covers the first fetch; this only repeats it.
      let last = Date.now()
      const t = setInterval(() => {
        if (!appAwake()) return
        // A server that keeps failing is asked less often (src/retry.ts), not at the full pace.
        if (failure.current.count > 1 && Date.now() - last < pollBackoffMs(failure.current.count)) return
        last = Date.now()
        void run(false, true)
      }, pollMs)
      const off = onAwake(() => void run(false, true))
      return () => {
        clearInterval(t)
        off()
      }
    }, [run, pollMs]),
  )

  // `stale`: data is shown, but the last refreshes failed (no connection); the screen says so.
  // `refresh`: ask again quietly (no spinner, no error shown), after a load already on its way:
  // for when something is known to have just changed on the server. True once its answer is shown.
  return { data, setData, error, stale: stale && data !== null && error === null, refreshing, reload: async () => { await run(true) }, refetch: async () => { await run(false) }, refresh }
}

/**
 * Call `tick` repeatedly while the screen is focused. The delay is read after
 * each tick, so a screen can poll fast while a reply runs and slow otherwise.
 */
export function useFocusPolling(tick: () => Promise<boolean | void>, delayMs: () => number, canPause?: () => boolean) {
  const pauseRef = useRef(canPause)
  pauseRef.current = canPause
  const tickRef = useRef(tick)
  const delayRef = useRef(delayMs)
  tickRef.current = tick
  delayRef.current = delayMs

  useFocusEffect(
    useCallback(() => {
      let alive = true
      let timer: ReturnType<typeof setTimeout> | null = null
      let busy = false
      let fails = 0
      const loop = async () => {
        timer = null
        // A phone app in the background with nothing under way: no asking until it is back (src/awake.ts).
        if (appAwake() || !pauseRef.current?.()) {
          busy = true
          try {
            // False: the load failed (the screen shows its own error state).
            // True: it answered. Nothing: not this load's to say (a newer one answered first).
            const ok = await tickRef.current()
            fails = ok === false ? fails + 1 : ok === true ? 0 : fails
          } catch {
            fails += 1
          }
          busy = false
        }
        if (alive) timer = setTimeout(loop, Math.max(delayRef.current(), pollBackoffMs(fails)))
      }
      void loop()
      const off = onAwake(() => {
        if (!alive || busy) return
        if (timer) clearTimeout(timer)
        void loop()
      })
      return () => {
        alive = false
        off()
        if (timer) clearTimeout(timer)
      }
    }, []),
  )
}

/** Re-render on an interval, for relative times. */
export function useNow(ms = 60_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms)
    // The account's zone arrives after the first paint: draw the times again in it at once.
    const off = onAppTimeZoneChange(() => setNow(new Date()))
    return () => {
      clearInterval(t)
      off()
    }
  }, [ms])
  return now
}

/**
 * Adds the time a list arrived, keeping the same object for the same answer: an unchanged poll
 * (the api hands back the identical object) then draws nothing and saves nothing.
 */
export function stamper<T extends object>(): (raw: T) => T & { at: number } {
  let last: { raw: T; out: T & { at: number } } | null = null
  return (raw) => {
    if (last && last.raw === raw) {
      // Still the newest word from the server: its time moves on (the tab badge is judged by it), the object stays.
      last.out.at = Date.now()
      return last.out
    }
    last = { raw, out: { at: Date.now(), ...raw } }
    return last.out
  }
}
