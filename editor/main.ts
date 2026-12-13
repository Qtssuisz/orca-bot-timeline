// The timeline view: one line per bot, its workers as smaller rows beneath, a day at a time.
// Data comes from the plugin's worker (`timeline.get`); the opened file's text only switches on
// demo data ({"demo":"many"}) for screenshots.
import type { Activity, Seg, Span, Timeline, TimelineLane, TimelineRow, TokenUse } from '../src/protocol'
import { LANG_SETTING, pickLocale, strings, type Strings } from '../src/i18n'
import { demoTimeline, type DemoKind } from './demo'
import { addDays, ago, dayTitle, duration, hm, isoDate, startOfDay } from './format'
import { addUse, freshTokens, modelName, providerIcon, providerOf, tokens as fmtTok } from './providers'
import { CSS } from './style'
import { widen, Zoom, type ZoomView } from './zoom'

const MIN = 60_000
const DAY = 24 * 60 * MIN
/** The default zoom keeps a 5-minute block at least 15 px wide. */
const AUTO_MIN_PX = 3
/** Blocks are never drawn narrower than this. */
const MIN_W = 6
/** Blocks closer than this, when one of them is narrow, are drawn as one group. */
const JOIN_GAP = 3
const NARROW = 12
/** Room left before the first record. */
const LEAD = 5 * MIN

// ---------------------------------------------------------------------------------------------
// State

const orcaLocale = () => (typeof orca !== 'undefined' ? orca.locale : navigator.language)
/** The plugin's "language" setting: auto (follow Orca), en or zh. Read once the frame starts. */
let langSetting: unknown = 'auto'
let S: Strings = strings(pickLocale(langSetting, orcaLocale()))
let demo: DemoKind | null = null
let day = startOfDay(Date.now())
/** What was asked of the worker: today is the last 24 h and a bit; another day is that day. */
let rangeFrom = day
let rangeTo = day + DAY
/** What the track draws: the recorded part of that range, so no empty stretch is drawn. */
let viewFrom = day
let viewTo = day + DAY
/** Until the person zooms, the zoom follows the data (and the window size). */
const zoom = new Zoom()
let pxPerMin = 0
let data: Timeline | null = null
let loadError: string | null = null
let loading = false
const collapsed = new Set<string>()
const quietOpen = new Set<string>()
let selected: { key: string; is: number[] } | null = null
let pendingScroll: 'focus' | null = 'focus'
let toastTimer: ReturnType<typeof setTimeout> | null = null
/** Pixels to move the scroll by after the next render (the track start moved). */
let shiftScroll = 0
/** The view was scrolled to "now" at the right edge; keep it there as time moves on. */
let followNow = true

// ---------------------------------------------------------------------------------------------
// Skeleton

const style = document.createElement('style')
style.textContent = CSS
document.head.append(style)

const icon = (d: string) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`
const I = {
  prev: icon('M10 3.5 5.5 8l4.5 4.5'),
  next: icon('M6 3.5 10.5 8 6 12.5'),
  minus: icon('M3.5 8h9'),
  plus: icon('M3.5 8h9M8 3.5v9'),
  chev: icon('M4 6l4 4 4-4')
}

document.body.innerHTML = `
<div class="app">
  <div class="bar">
    <div class="title" data-t="appName"></div>
    <div class="group">
      <button class="btn icon" data-act="prev" data-tt="prevDay">${I.prev}</button>
      <label class="date" data-tt="pickDate"><span id="date-label"></span><input id="date-input" type="date" /></label>
      <button class="btn icon" data-act="next" data-tt="nextDay">${I.next}</button>
    </div>
    <button class="btn outline" data-act="today" id="today-btn"></button>
    <div class="stats" id="stats"></div>
    <div class="spacer"></div>
    <div class="legend">
      <span><i class="work"></i><span data-t="legendWork"></span></span>
      <span><i class="wait"></i><span data-t="legendWait"></span></span>
    </div>
    <div class="zoom-hint" data-t="zoomHint"></div>
    <div class="group">
      <button class="btn icon" data-act="zoom-out" data-tt="zoomOut">${I.minus}</button>
      <span class="zoom-level num" id="zoom-level" data-tt="span"></span>
      <button class="btn icon" data-act="zoom-in" data-tt="zoomIn">${I.plus}</button>
    </div>
  </div>
  <div id="banner-slot"></div>
  <div class="stage"><div class="viewport" id="viewport"><div class="canvas" id="canvas"></div></div><div class="empty" id="empty" hidden></div></div>
</div>
<div class="tip" id="tip"></div>
`

/** Fixed labels of the skeleton, again whenever the language changes. */
function applyLang() {
  document.documentElement.lang = S === strings('zh') ? 'zh' : 'en'
  const text = S as unknown as Record<string, string>
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((el) => { el.textContent = text[el.dataset.t as string] ?? '' })
  document.querySelectorAll<HTMLElement>('[data-tt]').forEach((el) => { el.title = text[el.dataset.tt as string] ?? '' })
}
applyLang()

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const viewport = $<HTMLDivElement>('viewport')
const canvas = $<HTMLDivElement>('canvas')
const tip = $<HTMLDivElement>('tip')
const dateInput = $<HTMLInputElement>('date-input')

// ---------------------------------------------------------------------------------------------
// Helpers

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

function labelWidth(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--label-w')) || 280
}

function trackViewWidth(): number {
  return Math.max(120, viewport.clientWidth - labelWidth())
}

/** Laid out for real: before that, widths are 0 and any zoom worked out from them is wrong. */
const laidOut = () => viewport.clientWidth > labelWidth() + 80

const spanMin = () => (viewTo - viewFrom) / MIN
const zoomView = (): ZoomView => ({ rangeFrom, rangeTo, viewFrom, viewTo, trackW: trackViewWidth() })

/** Demo files draw a fixed 17:40 so screenshots look the same whatever the real time is. */
function now(): number {
  return demo ? startOfDay(Date.now()) + (17 * 60 + 40) * MIN : Date.now()
}

const isToday = () => day === startOfDay(now())
const x = (t: number) => ((t - viewFrom) / MIN) * pxPerMin
const floorTo = (t: number, step: number) => t - (((t - startOfDay(t)) % step) + step) % step
const ceilTo = (t: number, step: number) => {
  const f = floorTo(t, step)
  return f === t ? t : f + step
}

/** Today: from the hour 24 h back to the next hour after now. Another day: that day. */
function rangeFor(d: number): [number, number] {
  const t = now()
  if (d !== startOfDay(t)) return [d, d + DAY]
  return [floorTo(t - DAY, 60 * MIN), ceilTo(t + MIN, 60 * MIN)]
}

/** The stretch the totals count: today so far, or the whole day. */
function statRange(): [number, number] {
  return isToday() ? [startOfDay(now()), now()] : [day, day + DAY]
}

function union(spans: Span[]): Span[] {
  const out: Span[] = []
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

function complement(spans: Span[], from: number, to: number): Span[] {
  const out: Span[] = []
  let cur = from
  for (const [s, e] of union(spans)) {
    if (e <= cur) continue
    if (s > cur) out.push([cur, Math.min(s, to)])
    cur = Math.max(cur, e)
    if (cur >= to) break
  }
  if (cur < to) out.push([cur, to])
  return out.filter(([s, e]) => e - s >= MIN)
}

const spanSum = (spans: Span[]) => spans.reduce((n, [s, e]) => n + e - s, 0)

function rowsOf(lane: TimelineLane): TimelineRow[] {
  return [...(lane.home ? [lane.home] : []), ...lane.workers]
}

const allSegs = (rows: TimelineRow[]) => rows.flatMap((r) => r.segs)

/** Time a bot spent in `state`, counted once when it and its workers overlap. */
function laneTime(lane: TimelineLane, state: Activity, [a, b] = statRange()): number {
  const spans = allSegs(rowsOf(lane))
    .filter((s) => s[2] === state)
    .map(([s, e]): Span => [Math.max(s, a), Math.min(e, b)])
    .filter(([s, e]) => e > s)
  return spanSum(union(spans))
}

/** Summed token use of rows that have data; null when none of them has any. */
function useSum(rows: TimelineRow[]): TokenUse | null {
  let sum: TokenUse | null = null
  for (const r of rows) if (r.use) sum = sum ? addUse(sum, r.use) : r.use
  return sum
}

function laneAgent(lane: TimelineLane): string | null {
  return lane.home?.agent ?? lane.workers.find((w) => w.agent)?.agent ?? null
}

const inView = (seg: Seg) => seg[1] > viewFrom && seg[0] < viewTo
const laneActive = (lane: TimelineLane) => rowsOf(lane).some((r) => r.segs.some(inView))
const botName = (lane: TimelineLane) => (lane.unassigned ? S.unassigned : lane.bot)

/** All hosts' recorded time, merged. */
function recorded(): Span[] {
  return union(Object.values(data?.coverage ?? {}).flat())
}

interface Found {
  lane: TimelineLane
  row: TimelineRow
  isHome: boolean
}

function findRow(key: string): Found | null {
  for (const lane of data?.lanes ?? []) {
    if (lane.home?.key === key) return { lane, row: lane.home, isHome: true }
    const w = lane.workers.find((r) => r.key === key)
    if (w) return { lane, row: w, isHome: false }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Data

async function load(scroll: 'focus' | 'keep' = 'keep') {
  if (loading) return
  loading = true
  try {
    const [from, to] = rangeFor(day)
    const [sumFrom] = statRange()
    const next = demo ? demoTimeline(demo, now(), day, S) : await orca.plugin.request('timeline.get', { from, to, sumFrom, locale: orca.locale })
    rangeFrom = from
    rangeTo = to
    data = next
    loadError = null
  } catch (e) {
    loadError = (e as Error).message || String(e)
  } finally {
    loading = false
  }
  const before = viewFrom
  fitView()
  if (scroll === 'focus') pendingScroll = 'focus'
  else if (pxPerMin && before !== viewFrom) shiftScroll += ((viewFrom - before) / MIN) * pxPerMin
  render()
}

/** The track: from a little before the first record (or block) to a little after now (or the
 *  last record of that day). Stretches nothing was recorded in are left out at the edges. */
function fitView() {
  const t = now()
  const rec = recorded().filter(([s, e]) => e > rangeFrom && s < rangeTo)
  const segs = (data?.lanes ?? []).flatMap((l) => allSegs(rowsOf(l))).filter(([s, e]) => e > rangeFrom && s < rangeTo)
  const first = Math.min(...rec.map((r) => r[0]), ...segs.map((s) => s[0]))
  const last = Math.max(...rec.map((r) => r[1]), ...segs.map((s) => s[1]))
  if (isToday()) {
    viewTo = Math.min(rangeTo, ceilTo(t + 5 * MIN, 15 * MIN))
    viewFrom = Number.isFinite(first) ? Math.max(rangeFrom, floorTo(first - LEAD, 5 * MIN)) : Math.max(rangeFrom, floorTo(t - 2 * 60 * MIN, 15 * MIN))
  } else if (Number.isFinite(first)) {
    viewFrom = Math.max(rangeFrom, floorTo(first - LEAD, 5 * MIN))
    viewTo = Math.min(rangeTo, ceilTo(last + LEAD, 15 * MIN))
  } else {
    viewFrom = rangeFrom
    viewTo = rangeTo
  }
  if (viewTo - viewFrom < 60 * MIN) viewFrom = Math.max(rangeFrom, viewTo - 60 * MIN)
}

/** Where the default zoom looks: from the first block to now (today) or to the last block. */
function focusRange(): Span {
  const segs = (data?.lanes ?? []).flatMap((l) => allSegs(rowsOf(l))).filter(inView)
  const t = now()
  const from = segs.length ? Math.max(viewFrom, Math.min(...segs.map((s) => s[0])) - 3 * MIN) : viewFrom
  const to = isToday() ? Math.min(viewTo, t + 5 * MIN) : segs.length ? Math.min(viewTo, Math.max(...segs.map((s) => s[1])) + 10 * MIN) : viewTo
  return [from, Math.max(to, from + 30 * MIN)]
}

/** Fits what happened into the window, but never so far out that a 5-minute block shrinks
 *  under 15 px; then the most recent part is what shows. */
function autoPx(): number {
  const [a, b] = focusRange()
  return Math.max(trackViewWidth() / ((b - a) / MIN), AUTO_MIN_PX)
}

// ---------------------------------------------------------------------------------------------
// Rendering

function renderHeader() {
  $('date-label').textContent = dayTitle(day, startOfDay(now()), S)
  dateInput.value = isoDate(day)
  $('today-btn').textContent = isToday() ? S.backToNow : S.backToToday
  const span = pxPerMin ? trackViewWidth() / pxPerMin : 0
  $('zoom-level').textContent = span >= 90 ? S.hours(Math.round(span / 60)) : S.minutes(Math.max(1, Math.round(span)))

  const stats = $('stats')
  if (!data) {
    stats.innerHTML = `<span class="stat">${loadError ? esc(S.emptyError) : S.loading}</span>`
    return
  }
  const lanes = data.lanes
  const work = lanes.reduce((n, l) => n + laneTime(l, 'work'), 0)
  const wait = lanes.reduce((n, l) => n + laneTime(l, 'wait'), 0)
  const withData = data.hosts.filter((h) => lanes.some((l) => l.host === h.id && useSum(rowsOf(l))))
  const use = useSum(lanes.flatMap(rowsOf))
  const noTok = data.hosts.filter((h) => !withData.includes(h) && lanes.some((l) => l.host === h.id)).map((h) => h.label)
  const tokTitle = [S.newTokensTip, use ? useTitle(use) : '', noTok.length ? `${noTok.join(', ')}: ${S.noData}` : ''].filter(Boolean).join('\n')
  const [a] = statRange()
  const firstRec = recorded().find(([, e]) => e > a)?.[0]
  const recFrom = firstRec != null && firstRec > a + MIN ? `<span class="stat dim">${esc(S.recordingFrom(hm(firstRec)))}</span>` : ''
  const down = data.hosts.filter((h) => !h.ok && h.error)
  const hostNote = down.length
    ? down.map((h) => `<span class="stat warn" title="${esc(h.error ?? '')}">${esc(h.label)} ${S.hostDown}</span>`).join('')
    : data.hosts[0]?.lastOkAt && !demo
      ? `<span class="stat dim" title="${esc(data.hosts.map((h) => `${h.label}: ${h.ms != null ? S.lastReadMs(h.ms) : S.firstRead}`).join('\n'))}">${esc(S.updated(ago(data.hosts[0].lastOkAt, data.now, S)))}</span>`
      : ''
  stats.innerHTML = `
    <span class="stat" title="${esc(S.busyTimeTip)}">${S.busyTime} <b class="num">${duration(work)}</b></span>
    ${wait ? `<span class="stat">${S.waitTime} <b class="num">${duration(wait)}</b></span>` : ''}
    ${use ? `<span class="stat" title="${esc(tokTitle)}">${S.newTokens} <b class="num">${fmtTok(freshTokens(use))}</b></span>` : ''}
    ${recFrom}${hostNote}`
  const slot = $('banner-slot')
  const banner = loadError ? S.loadFailed(loadError) : data.cliError
  slot.innerHTML = banner ? `<div class="banner">${esc(banner)}</div>` : ''
}

function pickSteps(): { major: number; minor: number } {
  const steps = [5, 10, 15, 30, 60, 120, 180, 360]
  const major = steps.find((m) => m * pxPerMin >= 72) ?? 360
  const minor = [...steps].reverse().find((m) => m < major && major % m === 0 && m * pxPerMin >= 12) ?? major
  return { major, minor }
}

interface Drawn {
  is: number[]
  l: number
  r: number
  lastW: number
}

/** Blocks of a row, with ones too close to tell apart (when one is narrow) drawn as a group. */
function groupSegs(row: TimelineRow, tw: number): Drawn[] {
  const out: Drawn[] = []
  row.segs.forEach(([s, e], i) => {
    const l = Math.max(0, x(s))
    const r = Math.min(tw, x(e))
    if (r <= 0 || l >= tw) return
    const w = r - l
    const last = out[out.length - 1]
    if (last && l - last.r < JOIN_GAP && (w < NARROW || last.lastW < NARROW)) {
      last.is.push(i)
      last.r = Math.max(last.r, r, l + MIN_W)
      last.lastW = w
    } else out.push({ is: [i], l, r: Math.max(r, l + MIN_W), lastW: w })
  })
  return out
}

const textFits = (text: string, w: number) => w >= text.length * 6.4 + 12

function segHtml(row: TimelineRow, tw: number): string {
  let out = ''
  for (const d of groupSegs(row, tw)) {
    const l = Math.round(d.l)
    const w = Math.max(MIN_W, Math.round(Math.min(tw, d.r)) - l)
    const segs = d.is.map((i) => row.segs[i])
    const waitMs = segs.filter((s) => s[2] === 'wait').reduce((n, s) => n + s[1] - s[0], 0)
    const allMs = segs.reduce((n, s) => n + s[1] - s[0], 0)
    const st = waitMs * 2 > allMs ? 'wait' : 'work'
    const last = segs[segs.length - 1]
    const isOpen = data && last[1] >= data.now - MIN && isToday()
    const sel = selected && selected.key === row.key && selected.is[0] === d.is[0] ? ' selected' : ''
    const label = d.is.length > 1 ? `×${d.is.length}` : duration(last[1] - last[0])
    const text = textFits(label, w) ? `<span>${label}</span>` : ''
    out += `<div class="seg ${st}${d.is.length > 1 ? ' group' : ''}${sel}${isOpen ? ' open' : ''}" data-k="${esc(row.key)}" data-is="${d.is.join(',')}" style="left:${l}px;width:${w}px">${text}</div>`
  }
  return out
}

function botRow(lane: TimelineLane, tw: number, quiet: boolean): string {
  const home = lane.home
  const closed = collapsed.has(lane.id)
  const hasWorkers = lane.workers.length > 0
  const busy = laneTime(lane, 'work')
  const name = botName(lane)
  const laneUse = useSum(rowsOf(lane))
  const tokHtml = laneUse
    ? `<span class="tok" title="${esc(useTitle(laneUse))}">${fmtTok(freshTokens(laneUse))}</span>`
    : `<span class="tok"></span>`
  const busyHtml = `<span class="dur" title="${esc(S.busyTimeTip)}">${busy ? duration(busy) : ''}</span>`
  const more = closed && hasWorkers ? `<span class="more">${lane.workers.length}</span>` : ''
  let html = `
    <div class="row bot${quiet ? ' quiet' : ''}" data-lane="${esc(lane.id)}">
      <div class="label">
        <button class="chev${hasWorkers ? (closed ? ' closed' : '') : ' none'}" data-act="toggle" data-lane="${esc(lane.id)}" title="${closed ? S.expand : S.collapse}">${I.chev}</button>
        ${providerIcon(providerOf(laneAgent(lane)))}<span class="name" title="${esc(name)}${home?.openable ? esc(S.dblOpen) : ''}" ${home ? `data-open="${esc(home.key)}"` : ''}>${esc(name)}</span>
        ${more}<span class="meta-r">${busyHtml}${tokHtml}</span>
      </div>
      <div class="track" style="width:${tw}px">${home ? segHtml(home, tw) : ''}</div>
    </div>`
  if (!closed) {
    lane.workers.forEach((w, wi) => {
      const last = wi === lane.workers.length - 1
      html += `
        <div class="row worker${last ? ' last-of-lane' : ''}" data-row="${esc(w.key)}">
          <div class="label">${providerIcon(providerOf(w.agent))}<span class="name" title="${esc(w.name)}${w.repo ? ` · ${esc(w.repo)}` : ''}" data-open="${esc(w.key)}">${esc(w.name)}</span><span class="meta-r"><span class="dur"></span>${w.use ? `<span class="tok" title="${esc(useTitle(w.use))}">${fmtTok(freshTokens(w.use))}</span>` : '<span class="tok"></span>'}</span></div>
          <div class="track" style="width:${tw}px">${segHtml(w, tw)}</div>
        </div>`
    })
  }
  return html
}

function render() {
  if (!laidOut()) {
    renderHeader()
    return
  }
  pxPerMin = zoom.settle(zoomView(), autoPx, pendingScroll != null)
  // Zoomed out past the recorded part: draw earlier time too, so the track fills the window.
  const before = viewFrom
  ;[viewFrom, viewTo] = widen(zoomView(), pxPerMin)
  if (before !== viewFrom && !pendingScroll) shiftScroll += ((viewFrom - before) / MIN) * pxPerMin
  renderHeader()
  const lw = labelWidth()
  const tw = Math.round(spanMin() * pxPerMin)
  const t = now()
  const { major, minor } = pickSteps()

  // Axis on the clock, whatever minute the track starts at.
  let axis = ''
  let grid = ''
  const base = startOfDay(viewFrom)
  for (let m = Math.ceil((viewFrom - base) / MIN / minor) * minor; base + m * MIN < viewTo; m += minor) {
    const at = base + m * MIN
    const px = Math.round(x(at))
    if (m % major === 0) {
      const midnight = m % (24 * 60) === 0
      const text = midnight ? `${new Date(at).getMonth() + 1}/${new Date(at).getDate()}` : hm(at)
      axis += `<div class="tick major${midnight ? ' midnight' : ''}" style="left:${px}px"><span>${text}</span></div>`
      grid += `<i style="left:${px}px"></i>`
    } else axis += `<div class="tick" style="left:${px}px"></div>`
  }
  // Not recorded: a faint band along the axis, nothing in the rows.
  for (const [s, e] of complement(recorded(), viewFrom, Math.min(viewTo, t))) {
    const l = Math.round(Math.max(0, x(s)))
    const w = Math.round(x(e)) - l
    if (w > 0) axis += `<div class="gapband" data-gap="${s}-${e}" style="left:${l}px;width:${w}px"></div>`
  }
  const nowX = isToday() ? Math.round(x(t)) : null
  if (nowX != null) axis += `<div class="axis-now" style="left:${nowX}px">${hm(t)}</div>`

  // Rows: per host (headed only when there is more than one), active bots first, quiet ones
  // folded into one line.
  let rows = ''
  const lanes = data?.lanes ?? []
  const hostIds = [...new Set(lanes.map((l) => l.host))]
  for (const hostId of hostIds) {
    const hostLanes = lanes.filter((l) => l.host === hostId)
    if (hostIds.length > 1) {
      const info = data?.hosts.find((h) => h.id === hostId)
      const down = info && !info.ok && info.error
      rows += `<div class="row hosthead"><div class="label"><span class="hostname">${esc(hostLanes[0].hostLabel)}</span>${down ? `<span class="hoststate" title="${esc(info.error ?? '')}">${S.hostDown}</span>` : ''}</div><div class="track" style="width:${tw}px"></div></div>`
    }
    const quiet = hostLanes.filter((l) => !laneActive(l))
    for (const lane of hostLanes) if (laneActive(lane)) rows += botRow(lane, tw, false)
    if (quiet.length) {
      const open = quietOpen.has(hostId)
      rows += `
        <div class="row quietrow">
          <div class="label"><button class="chev${open ? '' : ' closed'}" data-act="quiet" data-host="${esc(hostId)}">${I.chev}</button><span class="name" data-act="quiet" data-host="${esc(hostId)}" title="${esc(quiet.map(botName).join('\n'))}">${esc(S.quietBots(quiet.length))}</span></div>
          <div class="track" style="width:${tw}px"></div>
        </div>`
      if (open) for (const lane of quiet) rows += botRow(lane, tw, true)
    }
  }

  let empty = ''
  const emptyEl = $('empty')
  if (data && !lanes.some(laneActive)) {
    const future = day > t
    empty = future ? `<h3>${S.emptyFuture}</h3><p>${S.emptyFutureHint}</p>` : `<h3>${S.emptyNone}</h3><p>${S.emptyNoneHint}</p>`
  } else if (!data && loadError) {
    empty = `<h3>${S.emptyError}</h3><p>${esc(loadError)}</p>`
  }
  emptyEl.hidden = !empty
  emptyEl.innerHTML = empty

  const atRight = viewport.scrollLeft + viewport.clientWidth >= viewport.scrollWidth - 24
  const nowAbs = nowX != null ? lw + nowX : null
  canvas.style.width = `${lw + tw}px`
  canvas.innerHTML = `
    <div class="row axis"><div class="label"><span class="name colhead-scope">${isToday() ? S.today : S.thatDay}</span><span class="meta-r colhead"><span class="dur" title="${esc(S.busyTimeTip)}">${S.busyTime}</span><span class="tok" title="${esc(S.newTokensTip)}">tok</span></span></div><div class="track" style="width:${tw}px">${axis}</div></div>
    <div class="grid" style="left:${lw}px;width:${tw}px">${grid}</div>
    ${rows}
    ${nowAbs != null && lanes.length ? `<div class="future" style="left:${nowAbs}px"></div><div class="nowline" style="left:${nowAbs}px"></div>` : ''}`

  if (pendingScroll) {
    pendingScroll = null
    shiftScroll = 0
    scrollToFocus()
  } else if (shiftScroll) {
    viewport.scrollLeft = Math.max(0, viewport.scrollLeft - shiftScroll)
    shiftScroll = 0
  } else if (followNow && atRight && isToday()) {
    viewport.scrollLeft = viewport.scrollWidth
  }
  refreshPinnedTip()
}

function scrollToFocus() {
  const view = trackViewWidth()
  const [a, b] = focusRange()
  // Today: end on now. Another day: start at the first block.
  viewport.scrollLeft = Math.max(0, isToday() ? x(b) - view + 8 : x(a) - 8)
  followNow = isToday()
}

// ---------------------------------------------------------------------------------------------
// Tooltip

function who(found: Found): string {
  const { lane, isHome } = found
  return lane.unassigned ? S.unassignedWorker(lane.hostLabel) : isHome ? S.botMain(lane.bot, lane.hostLabel) : S.botWorker(lane.bot, lane.hostLabel)
}

function stateChip(st: Activity): string {
  return `<span class="chip ${st}"><i></i>${st === 'work' ? S.legendWork : S.legendWait}</span>`
}

function tipFor(found: Found, i: number, pinned: boolean): string {
  const { lane, row } = found
  const seg = row.segs[i]
  const [s, e, st] = seg
  const live = data && e >= data.now - MIN && isToday()
  const sameDay = startOfDay(s) === (isToday() ? startOfDay(now()) : day)
  const action = pinned
    ? row.openable
      ? `<div class="actions"><button class="btn outline" data-act="open-ws" data-key="${esc(row.key)}">${S.openWorkspace}</button></div>`
      : `<div class="hint">${esc(S.remoteHint(lane.hostLabel))}</div>`
    : ''
  const info = seg[3] ?? {}
  const prov = providerOf(info.agent ?? row.agent)
  const models = info.models ?? []
  const model = prov
    ? `${providerIcon(prov, false)}<span>${models.length ? esc(models.map(modelName).join(', ')) : `${esc(prov.label)} <span class="nodata">· ${S.modelUnknown}</span>`}</span>`
    : `<span class="nodata">${S.noData}</span>`
  const u = info.use
  const tok = !u ? `<span class="nodata">${S.noData}</span>` : `<b class="num">${freshTokens(u).toLocaleString()}</b> <span class="dim">${S.fresh}</span>`
  const parts = u
    ? `<dt></dt><dd class="use">
        <span>${S.input}</span><b class="num">${fmtTok(u.input)}</b>
        <span>${S.cacheWrite}</span><b class="num">${fmtTok(u.cacheWrite)}</b>
        <span>${S.output}</span><b class="num">${fmtTok(u.output)}</b>
        <span class="dim">${S.cacheRead}</span><b class="num dim">${fmtTok(u.cacheRead)}</b>
      </dd>`
    : ''
  const doing = info.title ? `<div class="doing">${esc(info.title)}</div>` : ''
  const said = info.said ? `<div class="said" title="${esc(info.said)}">“${esc(info.said)}”</div>` : ''
  return `
    <h4>${esc(row.name)}</h4>
    <div class="who">${esc(who(found))}</div>
    ${doing}${said}
    <dl>
      <dt>${S.model}</dt><dd class="model">${model}</dd>
      <dt>${S.tokens}</dt><dd>${tok}</dd>${parts}
      <dt>${S.state}</dt><dd>${stateChip(st)}</dd>
      <dt>${S.start}</dt><dd>${sameDay ? '' : `${new Date(s).getMonth() + 1}/${new Date(s).getDate()} `}${hm(s)}</dd>
      <dt>${S.end}</dt><dd>${live ? S.ongoing : hm(e)}</dd>
      <dt>${S.duration}</dt><dd>${esc(S.durText(e - s))}${live ? S.stillRunning : ''}</dd>
      <dt>${S.host}</dt><dd>${esc(lane.hostLabel)}</dd>
      <dt>${S.workspace}</dt><dd title="${esc(row.path)}">${esc(row.repo ? `${row.repo} / ${row.name}` : row.name)}</dd>
    </dl>
    ${action}`
}

/** A group of blocks too close to tell apart: list them, newest last. */
function groupTip(found: Found, is: number[], pinned: boolean): string {
  const { row } = found
  const shown = is.slice(-8)
  const lines = shown
    .map((i) => {
      const [s, e, st, info] = row.segs[i]
      const what = info?.title ?? info?.said ?? ''
      return `<li>${stateChip(st)}<span class="num">${hm(s)}–${hm(e)}</span><span class="num dim">${duration(e - s)}</span>${what ? `<em>${esc(what)}</em>` : ''}</li>`
    })
    .join('')
  return `
    <h4>${esc(row.name)}</h4>
    <div class="who">${esc(who(found))} · ${esc(S.blocks(is.length))}</div>
    <ul class="glist">${lines}</ul>
    <div class="hint">${esc(S.blocksTip)}</div>
    ${pinned && row.openable ? `<div class="actions"><button class="btn outline" data-act="open-ws" data-key="${esc(row.key)}">${S.openWorkspace}</button></div>` : ''}`
}

function tipForEl(el: HTMLElement, pinned: boolean): string | null {
  const found = findRow(el.dataset.k as string)
  const is = (el.dataset.is ?? '').split(',').map(Number)
  if (!found || !is.length || is.some((i) => !found.row.segs[i])) return null
  return is.length > 1 ? groupTip(found, is, pinned) : tipFor(found, is[0], pinned)
}

function useTitle(u: TokenUse): string {
  return S.useTitle(freshTokens(u).toLocaleString(), fmtTok(u.input), fmtTok(u.cacheWrite), fmtTok(u.output), fmtTok(u.cacheRead))
}

function placeTip(clientX: number, clientY: number) {
  const r = tip.getBoundingClientRect()
  let left = clientX + 14
  let top = clientY + 16
  if (left + r.width > window.innerWidth - 8) left = clientX - r.width - 14
  if (top + r.height > window.innerHeight - 8) top = clientY - r.height - 12
  tip.style.left = `${Math.max(8, left)}px`
  tip.style.top = `${Math.max(8, top)}px`
}

function showTip(html: string, clientX: number, clientY: number, pinned = false) {
  tip.innerHTML = html
  tip.classList.add('show')
  tip.classList.toggle('pinned', pinned)
  placeTip(clientX, clientY)
}

function hideTip() {
  tip.classList.remove('show', 'pinned')
}

function refreshPinnedTip() {
  if (!selected) {
    if (tip.classList.contains('pinned')) hideTip()
    return
  }
  const el = canvas.querySelector<HTMLElement>(`.seg.selected`)
  const html = el ? tipForEl(el, true) : null
  if (!el || !html) {
    selected = null
    hideTip()
    return
  }
  const r = el.getBoundingClientRect()
  showTip(html, Math.max(r.left, viewport.getBoundingClientRect().left + labelWidth()), r.bottom - 10, true)
}

function toast(message: string) {
  document.querySelector('.toast')?.remove()
  const el = document.createElement('div')
  el.className = 'toast'
  el.textContent = message
  document.body.append(el)
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.remove(), 3500)
}

// ---------------------------------------------------------------------------------------------
// Actions

function setDay(next: number) {
  day = startOfDay(next)
  ;[rangeFrom, rangeTo] = rangeFor(day)
  viewFrom = rangeFrom
  viewTo = rangeTo
  zoom.reset()
  pxPerMin = 0
  selected = null
  hideTip()
  data = null
  pendingScroll = 'focus'
  render()
  void load('focus')
}

/** Zooms around `clientX` (the pointer), or the middle of the window; that moment stays put. */
function zoomAt(factor: number, clientX?: number) {
  if (!pxPerMin || !laidOut()) return
  const vr = viewport.getBoundingClientRect()
  const lw = labelWidth()
  const anchor = clientX != null ? Math.min(trackViewWidth(), Math.max(0, clientX - vr.left - lw)) : trackViewWidth() / 2
  const at = viewFrom + ((viewport.scrollLeft + anchor) / pxPerMin) * MIN
  if (!zoom.by(factor, zoomView())) return
  render()
  viewport.scrollLeft = Math.max(0, ((at - viewFrom) / MIN) * pxPerMin - anchor)
  followNow = viewport.scrollLeft + viewport.clientWidth >= viewport.scrollWidth - 24
}

async function openWorkspace(key: string) {
  if (demo) {
    toast(S.demoNoOpen)
    return
  }
  try {
    const res = await orca.plugin.request('workspace.reveal', { key })
    if (res.message) toast(res.message)
  } catch (e) {
    toast(S.cantOpen((e as Error).message))
  }
}

function backToNow() {
  if (isToday()) {
    pendingScroll = 'focus'
    render()
  } else setDay(now())
}

document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')
  if (!el) return
  const act = el.dataset.act
  if (act === 'prev') setDay(addDays(day, -1))
  else if (act === 'next') setDay(addDays(day, 1))
  else if (act === 'today') backToNow()
  else if (act === 'zoom-in') zoomAt(1.5)
  else if (act === 'zoom-out') zoomAt(1 / 1.5)
  else if (act === 'toggle' && el.dataset.lane) {
    const id = el.dataset.lane
    if (collapsed.has(id)) collapsed.delete(id)
    else collapsed.add(id)
    render()
  } else if (act === 'quiet' && el.dataset.host) {
    const id = el.dataset.host
    if (quietOpen.has(id)) quietOpen.delete(id)
    else quietOpen.add(id)
    render()
  } else if (act === 'open-ws' && el.dataset.key) void openWorkspace(el.dataset.key)
})

dateInput.addEventListener('change', () => {
  if (!dateInput.value) return
  const [y, m, d] = dateInput.value.split('-').map(Number)
  setDay(new Date(y, m - 1, d).getTime())
})

viewport.addEventListener('dblclick', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-open]')
  if (el?.dataset.open) void openWorkspace(el.dataset.open)
})

// Drag to pan; a press without movement selects (or clears) a block.
let drag: { x: number; y: number; left: number; top: number; moved: boolean } | null = null
viewport.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return
  if ((ev.target as HTMLElement).closest('button, input, .label')) return
  drag = { x: ev.clientX, y: ev.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false }
  try {
    viewport.setPointerCapture(ev.pointerId)
  } catch {
    // Synthetic pointers (tests, automation) have no capture target.
  }
})
viewport.addEventListener('pointermove', (ev) => {
  if (drag) {
    const dx = ev.clientX - drag.x
    const dy = ev.clientY - drag.y
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      drag.moved = true
      viewport.classList.add('dragging')
      if (!selected) hideTip()
    }
    if (drag.moved) {
      viewport.scrollLeft = drag.left - dx
      viewport.scrollTop = drag.top - dy
      return
    }
  }
  if (selected) return
  hover(ev)
})
viewport.addEventListener('pointerup', (ev) => {
  const d = drag
  drag = null
  viewport.classList.remove('dragging')
  if (!d || d.moved) return
  const segEl = (ev.target as HTMLElement).closest<HTMLElement>('.seg')
  if (segEl) {
    const key = segEl.dataset.k as string
    const is = (segEl.dataset.is ?? '').split(',').map(Number)
    selected = selected && selected.key === key && selected.is[0] === is[0] ? null : { key, is }
  } else selected = null
  render()
  if (!selected) hover(ev)
})
viewport.addEventListener('pointerleave', () => {
  if (!selected) hideTip()
})
viewport.addEventListener('scroll', () => {
  followNow = viewport.scrollLeft + viewport.clientWidth >= viewport.scrollWidth - 24
  if (selected) refreshPinnedTip()
})

function hover(ev: PointerEvent) {
  const target = ev.target as HTMLElement
  const segEl = target.closest<HTMLElement>('.seg')
  if (segEl) {
    const html = tipForEl(segEl, false)
    if (html) {
      showTip(html, ev.clientX, ev.clientY)
      return
    }
  }
  const gapEl = target.closest<HTMLElement>('.gapband')
  if (gapEl?.dataset.gap) {
    const [s, e] = gapEl.dataset.gap.split('-').map(Number)
    showTip(`<h4>${S.notRecorded}</h4><div class="who">${hm(s)} – ${hm(e)} · ${esc(S.durText(e - s))}</div><div class="hint" style="margin-top:0">${S.notRecordedTip}</div>`, ev.clientX, ev.clientY)
    return
  }
  hideTip()
}

viewport.addEventListener(
  'wheel',
  (ev) => {
    // A pinch (sent as Ctrl + wheel), ⌥ + wheel and Cmd/Ctrl + wheel zoom around the pointer;
    // plain wheel scrolls. ⌥ + wheel is the one Orca never takes for itself.
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) return
    ev.preventDefault()
    const d = ev.deltaY || ev.deltaX
    if (!d) return
    zoomAt(Math.exp(-Math.max(-60, Math.min(60, d)) * 0.01), ev.clientX)
  },
  { passive: false }
)

window.addEventListener('keydown', (ev) => {
  if ((ev.target as HTMLElement).closest('input')) return
  const k = ev.key
  if (k === 'Escape') {
    if (selected) {
      selected = null
      render()
    }
    hideTip()
  } else if (k === '+' || k === '=') zoomAt(1.5)
  else if (k === '-' || k === '_') zoomAt(1 / 1.5)
  else if (k === 'ArrowLeft') viewport.scrollLeft -= trackViewWidth() / 4
  else if (k === 'ArrowRight') viewport.scrollLeft += trackViewWidth() / 4
  else if (k === '[') setDay(addDays(day, -1))
  else if (k === ']') setDay(addDays(day, 1))
  else if (k === 't' || k === 'n') backToNow()
  else return
  ev.preventDefault()
})

// The first layout (and any resize before the person zooms) re-fits the zoom to the data.
new ResizeObserver(() => {
  if (!zoom.user) pendingScroll = 'focus'
  render()
}).observe(viewport)

// ---------------------------------------------------------------------------------------------
// Start

function parseDemo(text: string): DemoKind | null {
  try {
    const v = JSON.parse(text) as { demo?: string }
    return v && (v.demo === 'many' || v.demo === 'few' || v.demo === 'empty') ? v.demo : null
  } catch {
    return null
  }
}

let lastChange = 0
orca.plugin.on('timeline.changed', () => {
  if (demo || !isToday()) return
  const t = now()
  if (t - lastChange < 2000) return
  lastChange = t
  void load('keep')
})

setInterval(() => {
  // Day rolled over while open on "today": follow it (the window simply slides on).
  if (isToday()) void load('keep')
  else if (startOfDay(now()) === addDays(day, 1) && rangeTo - rangeFrom !== DAY) {
    day = startOfDay(now())
    void load('keep')
  }
}, 30_000)

/** Follows the "language" setting; the worker reads the same setting for its own text. */
async function readLanguage() {
  try {
    langSetting = await orca.settings.get(LANG_SETTING)
  } catch {
    // Without settings:own (an older grant), stay on Orca's language.
  }
  const next = strings(pickLocale(langSetting, orcaLocale()))
  if (next === S) return
  S = next
  applyLang()
  render()
  if (data) void load('keep')
}
try {
  orca.settings.onDidChange(() => void readLanguage())
} catch {
  // As above.
}
void readLanguage()

render()
if (orca.document) {
  orca.document.onDidChange((doc) => {
    const next = doc.content.kind === 'text' ? parseDemo(doc.content.text) : null
    const first = data === null && !loading
    if (next !== demo || first) {
      demo = next
      day = startOfDay(now())
      ;[rangeFrom, rangeTo] = rangeFor(day)
      zoom.reset()
      pxPerMin = 0
      void load('focus')
    }
  })
} else void load('focus')
