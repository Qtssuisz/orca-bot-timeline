// Pure recording logic: turns `orca worktree ps --json` snapshots into stored time segments,
// and stored segments back into timeline lanes. No Orca calls here, so it tests in plain Node.
import type { Strings } from './i18n'
import type { Activity, HostInfo, NowItem, NowSnapshot, Seg, SegInfo, Span, Timeline, TimelineLane, TimelineRow, TokenUse } from './protocol'

export const DAY_MS = 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------------------------
// Reading `orca worktree ps --json`

export interface PsAgent {
  state?: string
  stateStartedAt?: number
  /** claude, codex, … */
  agentType?: string | null
  taskTitle?: string | null
  conversationName?: string | null
  lastAssistantMessage?: string | null
}

export interface PsRow {
  worktreeId?: string
  /** The host the row lives on, as the answering runtime names it: `local`, `runtime:…`, `ssh:…`. */
  hostId?: string | null
  displayName?: string
  path?: string
  repo?: string | null
  workspaceKind?: string
  bot?: string | null
  botHome?: boolean | null
  status?: string
  agents?: PsAgent[]
}

export interface WsMeta {
  name: string
  host: string
  bot: string | null
  home: boolean
  repo: string | null
  path: string
  /** The agent kind last seen running here (claude, codex, …). */
  agent?: string | null
}

/** What a stretch was about, as the CLI says: agent kind, task title, last thing it said. */
export interface SegNote {
  a?: string
  t?: string
  l?: string
}

export interface Observed {
  key: string
  state: Activity | 'idle'
  /** When the agent says it entered this state, if it says. */
  since: number | null
  meta: WsMeta
  note?: SegNote | null
}

const WAIT_STATES = new Set(['blocked', 'waiting', 'permission'])

/** A workspace waits when any agent needs a person, works when any agent (or the row) works. */
export function classifyRow(row: PsRow): { state: Activity | 'idle'; since: number | null; lead: PsAgent | null } {
  const agents = Array.isArray(row.agents) ? row.agents : []
  const earliest = (list: PsAgent[]) => {
    const times = list.map((a) => a.stateStartedAt).filter((t): t is number => typeof t === 'number')
    return times.length ? Math.min(...times) : null
  }
  const waiting = agents.filter((a) => WAIT_STATES.has(String(a.state)))
  if (waiting.length || WAIT_STATES.has(String(row.status))) {
    return { state: 'wait', since: earliest(waiting), lead: waiting[0] ?? agents[0] ?? null }
  }
  const working = agents.filter((a) => a.state === 'working')
  if (working.length || row.status === 'working') {
    return { state: 'work', since: earliest(working), lead: working[0] ?? agents[0] ?? null }
  }
  return { state: 'idle', since: null, lead: agents[0] ?? null }
}

export function rowKey(host: string, row: PsRow): string | null {
  const id = row.worktreeId || row.path
  return id ? `${host}|${id}` : null
}

export interface PsAnswer {
  observed: Observed[]
  /** Hosts this answer speaks for (so a missing row there means idle). */
  covered: string[]
  /** Hosts the answering runtime could not reach this time, with the CLI flag that would. */
  omitted: { host: string; selector: string | null }[]
}

/** Parses the CLI's JSON answer. `hostOf` turns a row's own `hostId` into our host id, or null
 *  to skip the row. Throws with the CLI's own message when it says `ok: false`. */
export function parsePs(json: unknown, hostOf: (rowHost: string) => string | null): PsAnswer {
  const doc = json as {
    ok?: boolean
    error?: { message?: string }
    result?: {
      worktrees?: PsRow[]
      hostScope?: { hostIds?: string[]; omittedHostIds?: string[]; omittedHostSelectors?: { hostId: string; selector?: string }[] }
    }
  }
  if (!doc || typeof doc !== 'object') throw new Error('orca worktree ps 没有返回 JSON')
  if (doc.ok === false) throw new Error(doc.error?.message || 'orca worktree ps 失败')
  const rows = doc.result?.worktrees
  if (!Array.isArray(rows)) throw new Error('orca worktree ps 的输出里没有 worktrees')
  const scope = doc.result?.hostScope
  const map = (ids: string[] | undefined) => (ids ?? []).map((id) => hostOf(id)).filter((h): h is string => !!h)
  const observed: Observed[] = []
  for (const row of rows) {
    const host = hostOf(row.hostId || 'local')
    if (!host) continue
    const key = rowKey(host, row)
    if (!key) continue
    const { state, since, lead } = classifyRow(row)
    observed.push({
      key,
      state,
      since,
      meta: {
        name: row.displayName || row.path?.split('/').pop() || key,
        host,
        bot: row.bot || null,
        home: row.botHome === true,
        repo: row.repo ?? null,
        path: row.path ?? '',
        agent: lead?.agentType || null
      },
      note: noteOf(lead)
    })
  }
  const covered = scope?.hostIds ? map(scope.hostIds) : [...new Set(observed.map((o) => o.meta.host))]
  const selectors = new Map((scope?.omittedHostSelectors ?? []).map((s) => [s.hostId, s.selector ?? null]))
  const omitted = (scope?.omittedHostIds ?? [])
    .map((id) => ({ host: hostOf(id), selector: selectors.get(id) ?? null }))
    .filter((o): o is { host: string; selector: string | null } => !!o.host)
  return { observed, covered: [...new Set(covered)], omitted }
}

/** Sentences that only set a task up: "You are the dev worker, task X." and "The full task is in
 *  /path…". They say nothing about what is being done. */
const BOILERPLATE = /^(?:你是|您是|你现在是|you are\b|you're\b|完整派单|派单(?:原文|全文)?在|full (?:task|dispatch|brief)\b|(?:task|dispatch)(?:\s*id)?\s*[:：])/i
/** A file path: starts with /, ~/ or ./ (not inside a word or a URL). */
const PATH = /(?<![\w:/.])(?:~|\.{1,2})?\/[^\s'"`<>()（）「」『』，。；、,;]*/g

/** A path as its last part ("/w/app/src/login.ts" → "login.ts"); cut-off or bare paths go. */
function shortPath(p: string): string {
  if (p.includes('…')) return ''
  const parts = p.split('/').filter(Boolean)
  return parts.length >= 2 ? (parts.pop() as string) : ''
}

/** What an agent is doing, as one short line: task set-up sentences, file paths and Markdown
 *  marks taken out, cut to `n` characters. Undefined when nothing is left. */
export function tidy(s: unknown, n: number): string | undefined {
  if (typeof s !== 'string') return undefined
  const sentences = s
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .split(/\n+|(?<=[。！？；!?;])|(?<=\.)\s+/)
    .map((p) =>
      p
        .replace(PATH, shortPath)
        .replace(/\*\*|__|`|^\s*(?:#+|>|[-*•]|\d+[.)])\s+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((p) => p && !BOILERPLATE.test(p) && /[\p{L}\p{N}]/u.test(p))
  const text = sentences.join(' ').replace(/([。！？；：，])\s+/g, '$1').trim()
  if (!text) return undefined
  return text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text
}

export function noteOf(agent: PsAgent | null): SegNote | null {
  if (!agent) return null
  const note: SegNote = {}
  if (agent.agentType) note.a = agent.agentType
  const title = tidy(agent.taskTitle || agent.conversationName, 90)
  if (title) note.t = title
  const said = tidy(agent.lastAssistantMessage, 160)
  if (said) note.l = said
  return Object.keys(note).length ? note : null
}

/** One line on what a row is doing: the agent's last words, else the task's title; never just
 *  the row's own name again. */
export function doingOf(note: SegNote | null | undefined, names: (string | null | undefined)[]): string | null {
  const same = (t: string) => names.some((n) => n && n.trim().toLowerCase() === t.toLowerCase())
  for (const raw of [note?.l, note?.t]) {
    const t = tidy(raw, 120)
    if (t && !same(t)) return t
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Time helpers (local time zone)

export function dayKey(t: number): string {
  const d = new Date(t)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function nextDay(t: number): number {
  const d = new Date(startOfDay(t))
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Splits [s, e) at local midnights. */
export function splitByDay(s: number, e: number): Span[] {
  const out: Span[] = []
  let cur = s
  while (cur < e) {
    const cut = Math.min(nextDay(cur), e)
    out.push([cur, cut])
    cur = cut
  }
  return out
}

/** Days (as keys) that [from, to) touches. */
export function dayKeysBetween(from: number, to: number): string[] {
  const keys: string[] = []
  for (let t = startOfDay(from); t < to; t = nextDay(t)) keys.push(dayKey(t))
  return keys
}

// ---------------------------------------------------------------------------------------------
// Storage shapes

export interface Store {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

const ST: Record<Activity, 1 | 2> = { work: 1, wait: 2 }
const ST_BACK: Record<number, Activity> = { 1: 'work', 2: 'wait' }

/** One day's closed history: segments `[key, start, end, 1=work|2=wait]` and per-host coverage. */
export interface DayRec {
  segs: [string, number, number, 1 | 2, SegNote?][]
  cov: Record<string, Span[]>
}

export interface HostLive {
  covStart: number
  hb: number
  /** key -> [state, recorded start, the agent's own start if it said] for busy or waiting
   *  workspaces. Timelines draw from the recorded start; "since" labels use the agent's. */
  open: Record<string, [Activity, number, (number | null)?, SegNote?]>
}

export interface Live {
  v: 1
  hosts: Record<string, HostLive>
}

export interface MetaRec extends WsMeta {
  seen: number
}

export const KEY_LIVE = 'live'
export const KEY_META = 'meta'
export const DAY_PREFIX = 'day:'
/** Token use per day (see usage.ts). */
export const USE_PREFIX = 'use:'
/** Hard cap per day so one runaway day can never blow the storage budget. */
export const MAX_SEGS_PER_DAY = 20000

export interface RecorderOptions {
  /** A host not heard from for this long stops counting as recorded. */
  gapMs: number
  retentionDays: number
}

export interface QueryResult {
  segs: { key: string; seg: Seg }[]
  cov: Record<string, Span[]>
}

/** Keeps the live picture in memory and appends closed segments to per-day storage keys.
 *  Every public method runs one at a time, so concurrent host polls never interleave writes. */
export class Recorder {
  live: Live = { v: 1, hosts: {} }
  meta: Record<string, MetaRec> = {}
  private chain: Promise<unknown> = Promise.resolve()
  private metaDirty = false

  constructor(
    private store: Store,
    private opts: RecorderOptions
  ) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  load(): Promise<void> {
    return this.run(async () => {
      const live = (await this.store.get(KEY_LIVE)) as Live | null
      if (live && live.v === 1 && live.hosts) this.live = live
      const meta = (await this.store.get(KEY_META)) as Record<string, MetaRec> | null
      if (meta && typeof meta === 'object') this.meta = meta
    })
  }

  /** A successful poll of `host` at `now`. */
  observe(host: string, now: number, observed: Observed[]): Promise<boolean> {
    return this.run(async () => {
      let changed = false
      let h: HostLive | undefined = this.live.hosts[host]
      if (h && now - h.hb > this.opts.gapMs) {
        await this.closeHost(host, h.hb)
        h = undefined
        changed = true
      }
      const fresh = !h
      if (!h) {
        h = { covStart: now, hb: now, open: {} }
        this.live.hosts[host] = h
      }
      const prevHb = h.hb
      const byKey = new Map(observed.map((o) => [o.key, o]))
      const keys = new Set([...Object.keys(h.open), ...byKey.keys()])
      for (const key of keys) {
        const o = byKey.get(key)
        const next = o?.state ?? 'idle'
        const cur = h.open[key]
        if ((cur?.[0] ?? 'idle') === next) {
          // Same state: keep the note current (the agent's last words change as it works).
          if (cur && o?.note) mergeNote(cur, o.note)
          continue
        }
        changed = true
        // The agent's own timestamp is more precise than our poll, when it falls in the window.
        const since = o?.since
        const t = !fresh && since != null && since > prevHb && since <= now ? since : now
        if (cur) await this.closeSeg(key, cur[1], t, cur[0], cur[3])
        if (next === 'idle') delete h.open[key]
        else {
          const open: HostLive['open'][string] = [next, t, o?.since != null && o.since <= now ? o.since : null]
          if (o?.note) open[3] = { ...o.note }
          h.open[key] = open
        }
      }
      h.hb = now
      for (const o of observed) {
        const old = this.meta[o.key]
        const rec: MetaRec = { ...o.meta, seen: now }
        if (!rec.agent && old?.agent) rec.agent = old.agent
        if (!old || old.name !== rec.name || old.bot !== rec.bot || old.home !== rec.home || old.repo !== rec.repo || old.path !== rec.path || old.agent !== rec.agent || now - old.seen > 60 * 60 * 1000) {
          this.meta[o.key] = rec
          this.metaDirty = true
        }
      }
      await this.store.set(KEY_LIVE, this.live)
      if (this.metaDirty) {
        this.metaDirty = false
        await this.store.set(KEY_META, this.meta)
      }
      return changed
    })
  }

  /** Ends hosts that have been silent past the gap: their open work ends at their last poll. */
  sweep(now: number): Promise<string[]> {
    return this.run(async () => {
      const ended: string[] = []
      for (const [host, h] of Object.entries(this.live.hosts)) {
        if (now - h.hb > this.opts.gapMs) {
          await this.closeHost(host, h.hb)
          ended.push(host)
        }
      }
      if (ended.length) await this.store.set(KEY_LIVE, this.live)
      return ended
    })
  }

  isLive(host: string, now: number): boolean {
    const h = this.live.hosts[host]
    return !!h && now - h.hb <= this.opts.gapMs
  }

  private async closeHost(host: string, at: number) {
    const h = this.live.hosts[host]
    if (!h) return
    for (const [key, [state, start, , note]] of Object.entries(h.open)) await this.closeSeg(key, start, Math.max(start, at), state, note)
    if (at > h.covStart) {
      for (const [s, e] of splitByDay(h.covStart, at)) {
        const rec = await this.day(dayKey(s))
        const list = (rec.cov[host] ??= [])
        const last = list[list.length - 1]
        if (last && s - last[1] <= this.opts.gapMs) last[1] = Math.max(last[1], e)
        else list.push([s, e])
        await this.store.set(DAY_PREFIX + dayKey(s), rec)
      }
    }
    delete this.live.hosts[host]
  }

  private async closeSeg(key: string, s: number, e: number, state: Activity, note?: SegNote) {
    if (e - s < 1000) return
    for (const [a, b] of splitByDay(s, e)) {
      const k = dayKey(a)
      const rec = await this.day(k)
      if (rec.segs.length >= MAX_SEGS_PER_DAY) continue
      rec.segs.push(note ? [key, a, b, ST[state], note] : [key, a, b, ST[state]])
      await this.store.set(DAY_PREFIX + k, rec)
    }
  }

  private async day(k: string): Promise<DayRec> {
    const rec = (await this.store.get(DAY_PREFIX + k)) as DayRec | null
    return rec && Array.isArray(rec.segs) && rec.cov ? rec : { segs: [], cov: {} }
  }

  /** Everything overlapping [from, to), with what is still open drawn up to `now`. */
  query(from: number, to: number, now: number): Promise<QueryResult> {
    return this.run(async () => {
      const segs: QueryResult['segs'] = []
      const cov: Record<string, Span[]> = {}
      for (const k of dayKeysBetween(from, to)) {
        const rec = (await this.store.get(DAY_PREFIX + k)) as DayRec | null
        if (!rec) continue
        for (const [key, s, e, st, note] of rec.segs) {
          if (e > from && s < to) segs.push({ key, seg: [s, e, ST_BACK[st] ?? 'work', infoOf(note)] })
        }
        for (const [host, spans] of Object.entries(rec.cov ?? {})) {
          for (const [s, e] of spans) if (e > from && s < to) (cov[host] ??= []).push([s, e])
        }
      }
      for (const [host, h] of Object.entries(this.live.hosts)) {
        const end = now - h.hb <= this.opts.gapMs ? now : h.hb
        if (end > from && h.covStart < to) (cov[host] ??= []).push([h.covStart, end])
        for (const [key, [state, start, , note]] of Object.entries(h.open)) {
          if (end > from && start < to) segs.push({ key, seg: [start, Math.max(start, end), state, infoOf(note)] })
        }
      }
      for (const spans of Object.values(cov)) {
        spans.sort((a, b) => a[0] - b[0])
        mergeSpansInPlace(spans, this.opts.gapMs)
      }
      return { segs, cov }
    })
  }

  /** Drops days and workspaces older than the retention window. */
  prune(now: number): Promise<number> {
    return this.run(async () => {
      const cutoff = dayKey(now - this.opts.retentionDays * DAY_MS)
      let removed = 0
      for (const key of await this.store.keys()) {
        const day = key.startsWith(DAY_PREFIX) ? key.slice(DAY_PREFIX.length) : key.startsWith(USE_PREFIX) ? key.slice(USE_PREFIX.length) : null
        if (day !== null && day < cutoff) {
          await this.store.delete(key)
          removed++
        }
      }
      const oldest = now - this.opts.retentionDays * DAY_MS
      let metaChanged = false
      for (const [key, m] of Object.entries(this.meta)) {
        if (m.seen < oldest) {
          delete this.meta[key]
          metaChanged = true
        }
      }
      if (metaChanged) await this.store.set(KEY_META, this.meta)
      return removed
    })
  }
}

function mergeNote(open: HostLive['open'][string], note: SegNote) {
  // Tuples stored before notes existed are 2 long; never leave a hole (storage rejects it).
  if (open.length < 3) open[2] = null
  const cur = open[3]
  if (!cur) open[3] = { ...note }
  else {
    if (note.a) cur.a = note.a
    if (note.t) cur.t = note.t
    if (note.l) cur.l = note.l
  }
}

function infoOf(note: SegNote | undefined): SegInfo {
  // Notes stored by 0.1.0 were not tidied; tidy again on the way out.
  return note ? { agent: note.a ?? null, title: tidy(note.t, 90) ?? null, said: tidy(note.l, 160) ?? null } : {}
}

export function mergeSpansInPlace(spans: Span[], slack = 0) {
  let w = 0
  for (let i = 0; i < spans.length; i++) {
    if (w > 0 && spans[i][0] <= spans[w - 1][1] + slack) spans[w - 1][1] = Math.max(spans[w - 1][1], spans[i][1])
    else spans[w++] = [spans[i][0], spans[i][1]]
  }
  spans.length = w
}

// ---------------------------------------------------------------------------------------------
// Building what the views draw

export interface BuildInput {
  now: number
  from: number
  to: number
  query: QueryResult
  meta: Record<string, MetaRec>
  hosts: HostInfo[]
  cliError: string | null
  openable: (meta: WsMeta) => boolean
  /** Token use per workspace key in the window: [minute start, input, cache write, cache read,
   *  output, model]. */
  usage?: Map<string, [number, number, number, number, number, string | null][]>
  /** Row totals count from here (defaults to `from`). */
  sumFrom?: number
  /** Workspace keys whose token use can be read at all. */
  tokenKeys?: Set<string>
}

export function buildTimeline(input: BuildInput): Timeline {
  const { meta, query } = input
  const hostLabel = (id: string) => input.hosts.find((h) => h.id === id)?.label ?? id
  const segsByKey = new Map<string, Seg[]>()
  for (const { key, seg } of query.segs) {
    const list = segsByKey.get(key) ?? []
    list.push(seg)
    segsByKey.set(key, list)
  }
  for (const list of segsByKey.values()) list.sort((a, b) => a[0] - b[0])

  const lanes = new Map<string, TimelineLane>()
  const laneFor = (host: string, bot: string | null): TimelineLane => {
    const id = `${host}|${bot ?? ''}`
    let lane = lanes.get(id)
    if (!lane) {
      lane = { id, bot: bot ?? '', host, hostLabel: hostLabel(host), unassigned: !bot, home: null, workers: [] }
      lanes.set(id, lane)
    }
    return lane
  }
  const rowOf = (key: string, m: WsMeta): TimelineRow => {
    const segs = segsByKey.get(key) ?? []
    const known = input.tokenKeys?.has(key) ?? false
    const use = input.usage?.get(key) ?? []
    for (const seg of segs) {
      const info: SegInfo = (seg[3] ??= {})
      if (!info.agent && m.agent) info.agent = m.agent
      if (!known) {
        info.use = null
        info.models = []
        continue
      }
      // Buckets are whole minutes; one counts when its minute starts inside the stretch.
      const from = Math.floor(seg[0] / 60_000) * 60_000
      Object.assign(info, sumUse(use.filter(([t]) => t >= from && t < seg[1])))
    }
    const sumFrom = input.sumFrom ?? input.from
    const all = known ? sumUse(use.filter(([t]) => t >= sumFrom)) : { use: null, models: [] }
    return {
      key,
      name: m.name,
      repo: m.repo,
      path: m.path,
      segs,
      openable: input.openable(m),
      agent: m.agent ?? null,
      use: all.use,
      models: all.models
    }
  }

  const keys = new Set([...Object.keys(meta), ...segsByKey.keys()])
  for (const key of keys) {
    const m = meta[key]
    if (!m) continue
    const hasSegs = (segsByKey.get(key)?.length ?? 0) > 0
    if (m.home && m.bot) {
      // Bots always get their line, busy or not, while they are recent.
      if (!hasSegs && m.seen < input.from - 7 * DAY_MS) continue
      laneFor(m.host, m.bot).home = rowOf(key, m)
    } else if (hasSegs) {
      laneFor(m.host, m.bot).workers.push(rowOf(key, m))
    }
  }

  const hostOrder = (id: string) => (id === 'local' ? 0 : 1)
  const firstStart = (r: TimelineRow) => r.segs[0]?.[0] ?? Infinity
  const out = [...lanes.values()]
  for (const lane of out) lane.workers.sort((a, b) => firstStart(a) - firstStart(b) || a.name.localeCompare(b.name))
  out.sort(
    (a, b) =>
      hostOrder(a.host) - hostOrder(b.host) ||
      a.hostLabel.localeCompare(b.hostLabel) ||
      Number(a.unassigned) - Number(b.unassigned) ||
      a.bot.localeCompare(b.bot)
  )
  return {
    now: input.now,
    from: input.from,
    to: input.to,
    hosts: input.hosts,
    coverage: query.cov,
    lanes: out,
    cliError: input.cliError
  }
}

function sumUse(list: [number, number, number, number, number, string | null][]): { use: TokenUse; models: string[] } {
  const use: TokenUse = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  const by = new Map<string, number>()
  for (const [, input, cacheWrite, cacheRead, output, model] of list) {
    use.input += input
    use.cacheWrite += cacheWrite
    use.cacheRead += cacheRead
    use.output += output
    if (model) by.set(model, (by.get(model) ?? 0) + input + cacheWrite + output)
  }
  return { use, models: [...by.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m) }
}

export function buildNow(
  now: number,
  live: Live,
  meta: Record<string, MetaRec>,
  hosts: HostInfo[],
  cliError: string | null,
  gapMs: number,
  openable: (m: WsMeta) => boolean
): NowSnapshot {
  const items: NowItem[] = []
  for (const [host, h] of Object.entries(live.hosts)) {
    if (now - h.hb > gapMs) continue
    const label = hosts.find((x) => x.id === host)?.label ?? host
    for (const [key, [state, start, agentSince, note]] of Object.entries(h.open)) {
      const since = agentSince ?? start
      const m = meta[key]
      items.push({
        key,
        name: m?.name ?? key,
        bot: m?.bot ?? null,
        home: m?.home ?? false,
        host,
        hostLabel: label,
        state,
        since,
        openable: m ? openable(m) : false,
        agent: note?.a ?? m?.agent ?? null,
        doing: doingOf(note, [m?.name, m?.bot])
      })
    }
  }
  items.sort((a, b) => (a.state === b.state ? a.since - b.since : a.state === 'wait' ? -1 : 1))
  return {
    now,
    work: items.filter((i) => i.state === 'work').length,
    wait: items.filter((i) => i.state === 'wait').length,
    items,
    hosts,
    cliError
  }
}

export function statusText(snap: Pick<NowSnapshot, 'work' | 'wait'>, S: Pick<Strings, 'allIdle' | 'working' | 'waiting'>): string {
  if (!snap.work && !snap.wait) return S.allIdle
  const parts: string[] = []
  if (snap.work) parts.push(S.working(snap.work))
  if (snap.wait) parts.push(S.waiting(snap.wait))
  return parts.join(' · ')
}
