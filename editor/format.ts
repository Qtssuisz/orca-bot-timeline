// Small formatting helpers for the timeline, all in the local time zone.
import type { Strings } from '../src/i18n'

export function hm(t: number): string {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function dayTitle(t: number, today: number, S: Strings): string {
  const d = new Date(t)
  const base = S.dayTitle(d.getMonth() + 1, d.getDate(), S.week[d.getDay()])
  const diff = Math.round((t - today) / 86_400_000)
  if (diff === 0) return `${S.today} · ${base}`
  if (diff === -1) return `${S.yesterday} · ${base}`
  return base
}

export function isoDate(t: number): string {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 1h 05m · 12m · 40s */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h ${String(r).padStart(2, '0')}m` : `${h}h`
}

export function ago(t: number, now: number, S: Strings): string {
  const s = Math.round((now - t) / 1000)
  if (s < 60) return S.justNow
  const m = Math.round(s / 60)
  if (m < 60) return S.minAgo(m)
  return S.hourAgo(Math.round(m / 60))
}

export function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function addDays(t: number, n: number): number {
  const d = new Date(t)
  d.setDate(d.getDate() + n)
  return startOfDay(d.getTime())
}
