// Zoom of the timeline, apart from the DOM so it can be tested: how many pixels a minute takes,
// the limits on that, and how far the drawn track must reach to fill the window.

const MIN = 60_000

/** Closest zoom: 40 px a minute, so a 1 000 px window shows 25 minutes. */
export const MAX_PX_PER_MIN = 40
/** The default zoom never goes closer than this; the person can. */
export const AUTO_MAX_PX = 16

export interface ZoomView {
  /** What was loaded: today is the last 24 h and a bit, another day is that day. */
  rangeFrom: number
  rangeTo: number
  /** What the track draws now: the recorded part of the range, widened by `widen`. */
  viewFrom: number
  viewTo: number
  /** Width the track has in the window, in px. */
  trackW: number
}

/** Farthest zoom: the whole loaded range fits the window. It does not depend on how much of the
 *  range was recorded, so a short recording does not pin the zoom. */
export function minPx(v: ZoomView): number {
  return v.trackW / Math.max(1, (v.rangeTo - v.rangeFrom) / MIN)
}

export function clampPx(px: number, v: ZoomView): number {
  const lo = Math.min(minPx(v), MAX_PX_PER_MIN)
  return Math.min(MAX_PX_PER_MIN, Math.max(lo, px))
}

/** The track at this zoom: grown to the left (then the right) inside the loaded range until it
 *  fills the window, so zooming out shows earlier time instead of stopping. */
export function widen(v: ZoomView, px: number): [number, number] {
  let from = v.viewFrom
  let to = v.viewTo
  const need = (v.trackW / px) * MIN
  if (to - from < need) from = Math.max(v.rangeFrom, to - need)
  if (to - from < need) to = Math.min(v.rangeTo, from + need)
  return [from, to]
}

/** The zoom level, and whether the person set it. Until they do, it follows the data and the
 *  window; after, loads and resizes keep it. */
export class Zoom {
  px = 0
  user = false

  /** Before a render: `auto` is the zoom the data asks for; `refit` is true after a load that
   *  should look at the data again (a new day, the first layout, a resize). */
  settle(v: ZoomView, auto: () => number, refit: boolean): number {
    if (!this.px || (refit && !this.user)) this.px = Math.min(auto(), AUTO_MAX_PX)
    this.px = clampPx(this.px, v)
    return this.px
  }

  /** Zooms by `factor`; false when already at the limit that way. */
  by(factor: number, v: ZoomView): boolean {
    if (!this.px) return false
    const next = clampPx(this.px * factor, v)
    if (Math.abs(next - this.px) < 1e-9) return false
    this.user = true
    this.px = next
    return true
  }

  reset(): void {
    this.px = 0
    this.user = false
  }
}
