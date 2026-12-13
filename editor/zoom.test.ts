import { assert, test } from 'orca/testing'
import { AUTO_MAX_PX, clampPx, MAX_PX_PER_MIN, widen, Zoom, type ZoomView } from './zoom'

const MIN = 60_000
const H = 60 * MIN
const T = new Date(2026, 11, 13, 12, 0).getTime()

/** A plugin installed 40 minutes ago: a day's range loaded, 40 minutes of it recorded, so the
 *  track is the shortest v0.1.0 drew (an hour). */
const fresh = (): ZoomView => ({ rangeFrom: T - 24 * H, rangeTo: T + H, viewFrom: T - 45 * MIN, viewTo: T + 15 * MIN, trackW: 1100 })

test('v0.1.0 pinned the zoom when little was recorded (the bug this replaces)', () => {
  const v = fresh()
  // v0.1.0: the floor came from the drawn track (1 h → 18 px/min), the ceiling was 16 px/min,
  // so every zoom landed on 16: the buttons, the keys and a pinch all did nothing.
  const oldMin = v.trackW / ((v.viewTo - v.viewFrom) / MIN)
  const oldClamp = (px: number) => Math.min(16, Math.max(oldMin, px))
  assert.equal(oldClamp(16 * 1.5), 16)
  assert.equal(oldClamp(16 / 1.5), 16)
})

test('+ zooms in, − zooms out, even when little was recorded', () => {
  const v = fresh()
  const z = new Zoom()
  const auto = z.settle(v, () => 30, true)
  assert.equal(auto, AUTO_MAX_PX)
  assert.ok(z.by(1.5, v))
  assert.ok(z.px > auto)
  assert.ok(z.by(1 / 1.5, v) && z.by(1 / 1.5, v))
  assert.ok(z.px < auto)
})

test('a zoom the person set holds through a data refresh and a resize', () => {
  const v = fresh()
  const z = new Zoom()
  z.settle(v, () => 8, true)
  assert.ok(z.by(1.5, v))
  const set = z.px
  // A refresh: the data moved on a minute and asks for another zoom.
  const next = { ...v, viewTo: v.viewTo + MIN }
  assert.equal(z.settle(next, () => 3, true), set)
  // The window got narrower.
  assert.equal(z.settle({ ...next, trackW: 900 }, () => 3, true), set)
})

test('before the person zooms, a refresh refits to the data', () => {
  const v = fresh()
  const z = new Zoom()
  z.settle(v, () => 8, true)
  assert.equal(z.settle(v, () => 5, true), 5)
  assert.equal(z.settle(v, () => 9, false), 5)
})

test('zoom stops at the limits and says so', () => {
  const v = fresh()
  const z = new Zoom()
  z.settle(v, () => 8, true)
  while (z.by(1.5, v));
  assert.equal(z.px, MAX_PX_PER_MIN)
  assert.equal(z.by(1.5, v), false)
  while (z.by(1 / 1.5, v));
  assert.ok(Math.abs(z.px - clampPx(0, v)) < 1e-9)
  // The farthest zoom shows the whole loaded day.
  const [from, to] = widen(v, z.px)
  assert.equal(from, v.rangeFrom)
  assert.ok(Math.abs(to - from - (v.trackW / z.px) * MIN) < 1)
})

test('zooming out grows the track to the left to fill the window', () => {
  const v = fresh()
  const [from, to] = widen(v, 4)
  assert.equal(to, v.viewTo)
  assert.equal(to - from, (v.trackW / 4) * MIN)
  // Close in, the recorded part already fills the window: nothing changes.
  assert.deepEqual(widen(v, 30), [v.viewFrom, v.viewTo])
})
