// Token use and model names, read from the agents' own session logs on this Mac.
// Claude Code writes ~/.claude/projects/<workspace path, dashed>/<session>.jsonl and Codex writes
// ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. Only timestamps, model ids and usage counts are
// read; conversation text is skipped. Remote hosts' logs are out of reach, so they stay "no data".
import { dayKey, nextDay, startOfDay, DAY_MS, USE_PREFIX, type Store } from './model'

export { USE_PREFIX }
export const KEY_CURSORS = 'usecur'
const MINUTE = 60_000
/** Bytes read per step; lines are only cut at newlines, so UTF-8 never splits. */
const CHUNK = 8 * 1024 * 1024
const RECENT_IDS = 8

/** Bump when the stored token shape changes; old token data and read positions are dropped
 *  and the logs are read again from the start. */
export const USE_SCHEMA = 2
export const KEY_USE_SCHEMA = 'usev'
const STRIDE = 6

/** One day's token use: model ids, and per workspace key a flat list of
 *  [minute of day, input, cache write, cache read, output, model index]. */
export interface UseRec {
  m: string[]
  r: Record<string, number[]>
}

export interface UsageEvent {
  t: number
  /** Input not served from cache. */
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  model: string | null
}

/** One minute bucket: [time, input, cache write, cache read, output, model]. */
export type UseBucket = [number, number, number, number, number, string | null]

export interface FileCursor {
  /** Bytes already read. */
  o: number
  /** Codex: the session's directory and current model, and its running totals. */
  cwd?: string | null
  model?: string | null
  /** Codex running totals: input (uncached), cache write, cache read, output. */
  cum?: [number, number, number, number]
  /** Claude: the last few message ids with what was already counted for them. */
  ids?: [string, number, number, number, number][]
}

// ---------------------------------------------------------------------------------------------
// Parsing

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Claude Code logs one line per content block, each carrying the message's usage so far, so a
 *  message is counted once by adding only what grew since its last line. */
export function parseClaudeLines(text: string, cur: FileCursor, minT: number): UsageEvent[] {
  const out: UsageEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue
    let d: { type?: string; timestamp?: string; message?: { id?: string; model?: string; usage?: Record<string, unknown> } }
    try {
      d = JSON.parse(line)
    } catch {
      continue
    }
    const msg = d.message
    if (d.type !== 'assistant' || !msg?.usage) continue
    const u = msg.usage
    const now: [number, number, number, number] = [
      num(u.input_tokens),
      num(u.cache_creation_input_tokens),
      num(u.cache_read_input_tokens),
      num(u.output_tokens)
    ]
    const ids = (cur.ids ??= [])
    const id = msg.id ?? ''
    const prev = id ? ids.find((x) => x[0] === id) : undefined
    const seen = prev ? (prev.slice(1) as number[]) : [0, 0, 0, 0]
    const delta = now.map((v, i) => Math.max(0, v - seen[i]))
    if (prev) for (let i = 0; i < 4; i++) prev[i + 1] = Math.max(seen[i], now[i])
    else if (id) {
      ids.push([id, ...now])
      if (ids.length > RECENT_IDS) ids.shift()
    }
    const t = Date.parse(d.timestamp ?? '')
    if (!Number.isFinite(t) || t < minT || delta.every((v) => v === 0)) continue
    const model = msg.model && msg.model !== '<synthetic>' ? msg.model : null
    out.push({ t, input: delta[0], cacheWrite: delta[1], cacheRead: delta[2], output: delta[3], model })
  }
  return out
}

/** Codex logs running totals (`token_count`); the model comes from each turn's context. */
export function parseCodexLines(text: string, cur: FileCursor, minT: number): UsageEvent[] {
  const out: UsageEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('"session_meta"') && !line.includes('"turn_context"') && !line.includes('"token_count"')) continue
    let d: { type?: string; timestamp?: string; payload?: Record<string, any> }
    try {
      d = JSON.parse(line)
    } catch {
      continue
    }
    const p = d.payload ?? {}
    if (d.type === 'session_meta') {
      if (typeof p.cwd === 'string') cur.cwd = p.cwd
      continue
    }
    if (d.type === 'turn_context') {
      if (typeof p.model === 'string') cur.model = p.model
      if (typeof p.cwd === 'string' && !cur.cwd) cur.cwd = p.cwd
      continue
    }
    if (d.type !== 'event_msg' || p.type !== 'token_count') continue
    const tot = p.info?.total_token_usage
    if (!tot) continue
    // Codex counts cached input inside input_tokens.
    const cached = num(tot.cached_input_tokens)
    const now: [number, number, number, number] = [
      Math.max(0, num(tot.input_tokens) - cached),
      num(tot.cache_write_input_tokens),
      cached,
      num(tot.output_tokens)
    ]
    const prev = cur.cum ?? [0, 0, 0, 0]
    const delta = now.map((v, i) => Math.max(0, v - prev[i]))
    cur.cum = now
    const t = Date.parse(d.timestamp ?? '')
    if (!Number.isFinite(t) || t < minT || delta.every((v) => v === 0)) continue
    out.push({ t, input: delta[0], cacheWrite: delta[1], cacheRead: delta[2], output: delta[3], model: cur.model ?? null })
  }
  return out
}

/** Claude Code's project folder name for a workspace path. */
export function claudeProjectDir(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-')
}

// ---------------------------------------------------------------------------------------------
// Storage

export class UsageBook {
  private days = new Map<string, UseRec>()
  private dirty = new Set<string>()

  constructor(private store: Store) {}

  private async day(k: string): Promise<UseRec> {
    let rec = this.days.get(k)
    if (!rec) {
      const got = (await this.store.get(USE_PREFIX + k)) as UseRec | null
      rec = got && Array.isArray(got.m) && got.r ? got : { m: [], r: {} }
      this.days.set(k, rec)
    }
    return rec
  }

  async add(key: string, ev: UsageEvent) {
    const k = dayKey(ev.t)
    const rec = await this.day(k)
    const minute = Math.floor((ev.t - startOfDay(ev.t)) / MINUTE)
    let mi = -1
    if (ev.model) {
      mi = rec.m.indexOf(ev.model)
      if (mi < 0) mi = rec.m.push(ev.model) - 1
    }
    const list = (rec.r[key] ??= [])
    const vals = [ev.input, ev.cacheWrite, ev.cacheRead, ev.output]
    // Same minute and model as a recent bucket: fold in (the common case while an agent works).
    for (let i = list.length - STRIDE; i >= 0 && i >= list.length - 10 * STRIDE; i -= STRIDE) {
      if (list[i] === minute && list[i + 5] === mi) {
        for (let j = 0; j < 4; j++) list[i + 1 + j] += vals[j]
        this.dirty.add(k)
        return
      }
    }
    list.push(minute, ...vals, mi)
    this.dirty.add(k)
  }

  async flush(): Promise<boolean> {
    const any = this.dirty.size > 0
    for (const k of this.dirty) await this.store.set(USE_PREFIX + k, this.days.get(k) as never)
    this.dirty.clear()
    // Keep only today and yesterday in memory; older days are rarely written again.
    const keep = new Set([dayKey(Date.now()), dayKey(Date.now() - DAY_MS)])
    for (const k of this.days.keys()) if (!keep.has(k)) this.days.delete(k)
    return any
  }

  /** Token use per workspace key within [from, to), one bucket per minute and model. */
  async query(from: number, to: number): Promise<Map<string, UseBucket[]>> {
    const out = new Map<string, UseBucket[]>()
    for (let t = startOfDay(from); t < to; t = nextDay(t)) {
      const k = dayKey(t)
      const rec = this.days.get(k) ?? ((await this.store.get(USE_PREFIX + k)) as UseRec | null)
      if (!rec?.r) continue
      for (const [key, flat] of Object.entries(rec.r)) {
        const list = out.get(key) ?? []
        for (let i = 0; i + STRIDE - 1 < flat.length; i += STRIDE) {
          const at = t + flat[i] * MINUTE
          if (at >= from && at < to) {
            list.push([at, flat[i + 1], flat[i + 2], flat[i + 3], flat[i + 4], flat[i + 5] >= 0 ? rec.m[flat[i + 5]] ?? null : null])
          }
        }
        if (list.length) out.set(key, list)
      }
    }
    return out
  }
}

// ---------------------------------------------------------------------------------------------
// Scanning the logs

export interface FsDeps {
  home: string | null
  list(dir: string): string[] | null
  stat(path: string): { size: number; mtimeMs: number; dir: boolean } | null
  /** Reads from `offset` up to `max` bytes, cut after the last newline: text and bytes used. */
  read(path: string, offset: number, max: number): { text: string; bytes: number } | null
}

export interface ScanRow {
  key: string
  path: string
  agent: string | null
}

export interface ScanResult {
  changed: boolean
  /** Workspace keys whose token use this Mac can read. */
  known: string[]
  ms: number
  bytes: number
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0))

export class UsageScanner {
  cursors: Record<string, FileCursor> = {}
  private running = false

  constructor(
    private store: Store,
    private book: UsageBook,
    private fs: FsDeps,
    private retentionDays: number
  ) {}

  async load() {
    const got = (await this.store.get(KEY_CURSORS)) as Record<string, FileCursor> | null
    if (got && typeof got === 'object') this.cursors = got
  }

  /** Reads whatever the logs gained since last time. `rows` are this Mac's workspaces. */
  async scan(now: number, rows: ScanRow[]): Promise<ScanResult | null> {
    if (this.running || !this.fs.home) return null
    this.running = true
    const started = Date.now()
    let bytes = 0
    let changed = false
    const known = new Set<string>()
    const minT = startOfDay(now - this.retentionDays * DAY_MS)
    try {
      const home = this.fs.home
      // Claude Code: one folder per workspace path.
      const claudeRoot = `${home}/.claude/projects`
      for (const row of rows) {
        if (!row.path) continue
        const dir = `${claudeRoot}/${claudeProjectDir(row.path)}`
        const names = this.fs.list(dir)
        if (!names) continue
        known.add(row.key)
        for (const name of names) {
          if (!name.endsWith('.jsonl')) continue
          const r = await this.readFile(`${dir}/${name}`, minT, (text, cur) => parseClaudeLines(text, cur, minT))
          bytes += r.bytes
          for (const ev of r.events) {
            await this.book.add(row.key, ev)
            changed = true
          }
        }
      }
      // Codex: folders by date; the session's cwd says which workspace it belongs to.
      const codexRoot = `${home}/.codex/sessions`
      if (this.fs.stat(codexRoot)?.dir) {
        for (const row of rows) if (row.agent === 'codex') known.add(row.key)
        const byPath = [...rows].filter((r) => r.path).sort((a, b) => b.path.length - a.path.length)
        const rowFor = (cwd: string | null | undefined) =>
          cwd ? byPath.find((r) => cwd === r.path || cwd.startsWith(`${r.path}/`)) ?? null : null
        for (let i = 0; i < 7; i++) {
          const d = new Date(now - i * DAY_MS)
          const dir = `${codexRoot}/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
          for (const name of this.fs.list(dir) ?? []) {
            if (!name.endsWith('.jsonl')) continue
            const path = `${dir}/${name}`
            const r = await this.readFile(path, minT, (text, cur) => parseCodexLines(text, cur, minT))
            bytes += r.bytes
            const row = rowFor(this.cursors[path]?.cwd)
            if (!row) continue
            known.add(row.key)
            for (const ev of r.events) {
              await this.book.add(row.key, ev)
              changed = true
            }
          }
        }
      }
      if (await this.book.flush()) changed = true
      if (bytes > 0) await this.store.set(KEY_CURSORS, this.cursors as never)
    } finally {
      this.running = false
    }
    return { changed, known: [...known], ms: Date.now() - started, bytes }
  }

  private async readFile(
    path: string,
    minT: number,
    parse: (text: string, cur: FileCursor) => UsageEvent[]
  ): Promise<{ events: UsageEvent[]; bytes: number }> {
    const st = this.fs.stat(path)
    if (!st || st.dir) return { events: [], bytes: 0 }
    let cur = this.cursors[path]
    if (!cur) {
      // Older than the window: nothing in it can count.
      if (st.mtimeMs < minT) {
        this.cursors[path] = { o: st.size }
        return { events: [], bytes: 0 }
      }
      cur = this.cursors[path] = { o: 0 }
    }
    if (st.size < cur.o) cur.o = st.size // rewritten; skip what we cannot line up
    const events: UsageEvent[] = []
    let bytes = 0
    while (cur.o < st.size) {
      const got = this.fs.read(path, cur.o, CHUNK)
      if (!got || got.bytes === 0) break
      cur.o += got.bytes
      bytes += got.bytes
      events.push(...parse(got.text, cur))
      // Big first reads: let the worker answer requests between chunks.
      if (got.bytes >= CHUNK / 2) await yieldNow()
    }
    return { events, bytes }
  }
}
