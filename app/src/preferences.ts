import { useSyncExternalStore } from 'react'
import { readCache, writeCache } from './cache'

export type ThemePreference = 'system' | 'light' | 'dark'

const THEME_KEY = 'prefs:theme'
const CLOCK_KEY = 'prefs:24h'

let themePref: ThemePreference = readCache<ThemePreference>(THEME_KEY) ?? 'system'
let clock24h: boolean = readCache<boolean>(CLOCK_KEY) ?? true

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getThemePreference(): ThemePreference {
  return themePref
}

export function setThemePreference(next: ThemePreference): void {
  if (themePref === next) return
  themePref = next
  writeCache(THEME_KEY, next)
  emit()
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, getThemePreference, getThemePreference)
}

export function getUse24Hour(): boolean {
  return clock24h
}

export function setUse24Hour(next: boolean): void {
  if (clock24h === next) return
  clock24h = next
  writeCache(CLOCK_KEY, next)
  emit()
}

export function use24HourClock(): boolean {
  return useSyncExternalStore(subscribe, getUse24Hour, getUse24Hour)
}

export function formatClock(hours: number, minutes: number, is24h: boolean = clock24h): string {
  const mm = minutes < 10 ? `0${minutes}` : String(minutes)
  if (is24h) {
    const hh = hours < 10 ? `0${hours}` : String(hours)
    return `${hh}:${mm}`
  }
  const suffix = hours >= 12 ? 'PM' : 'AM'
  const h12 = hours % 12 || 12
  return `${h12}:${mm} ${suffix}`
}
